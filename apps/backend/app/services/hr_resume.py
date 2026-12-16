"""Extract bounded text from a file explicitly designated as the candidate's CV."""
import asyncio
from pathlib import Path
import re
from sqlalchemy import select
from app.core.config import settings
from app.models.hr import CandidateAttachment
from app.services import hr_ai


def clean(raw, name):
    lines = []
    for line in raw.splitlines():
        if re.search(r'дата (народж|рожд)|birth|громадян|гражданств|nationality|адрес|телефон|passport|паспорт|marital|сімейн|семейн|gender|возраст|вік\b',line,re.I):
            continue
        for word in name.split():
            if len(word)>1:
                line = re.sub(r'(?<!\w)'+re.escape(word)+r'(?!\w)','',line,flags=re.I)
        lines.append(hr_ai.redact(line))
    return re.sub(r'\s+',' ',' '.join(lines)).strip()[:6200]


async def source(db, c, v, *, read=False, selected=None, extracted=None):
    data = hr_ai.source_data(c,v)
    file = await db.scalar(select(CandidateAttachment).where(
        CandidateAttachment.candidate_id==c.id,(CandidateAttachment.id==selected if selected else CandidateAttachment.resume.is_(True))
    ).order_by(CandidateAttachment.created_at.desc(),CandidateAttachment.id.desc()).limit(1))
    if selected and not file:
        raise hr_ai.AIUnavailable('Файл не найден в этой карточке.',404)
    if not file:
        return data
    data['resume_id'] = str(file.id)
    if read:
        path = Path(settings.STORAGE_PATH)/'hr-files'/str(c.id)/str(file.id)
        try:
            from asyncio.subprocess import PIPE, DEVNULL
            import sys
            proc = await asyncio.create_subprocess_exec(sys.executable, str(Path(__file__).with_name('resume_extract.py').resolve()),
                str(path), Path(file.name).suffix.lower(), stdout=PIPE, stderr=DEVNULL,
                env={'PYTHONIOENCODING':'utf-8'})
            try:
                raw, _ = await asyncio.wait_for(proc.communicate(),timeout=8)
            finally:
                if proc.returncode is None:
                    proc.kill()
                    await proc.wait()
            content = clean(raw.decode(),c.name)
            if proc.returncode or len(content)<30:
                raise ValueError
        except Exception:
            raise hr_ai.AIUnavailable('Не удалось прочитать резюме. Загрузите PDF с текстом, DOCX или TXT.',422) from None
        if extracted is not None:
            extracted.update(extract_fields(raw.decode()))
        for i, paragraph in enumerate(re.findall(r'.{1,420}(?:\s|$)|.{420}',content)):
            data['answers'][f'CV · {i+1}'] = paragraph.strip()
    return data


def work_periods(text):
    # Work.ua employment dates often repeat under Education. Keep only the
    # employment section and do not add overlapping roles or assume today's date.
    section = re.split(r'(?i)\b(?:досвід роботи|опыт работы|work experience|employment history)\b', text, maxsplit=1)
    if len(section)!=2:
        return ''
    work = re.split(r'(?im)^\s*(?:освіта|образование|education|навички|навыки|skills)\b',section[1],maxsplit=1)[0]
    month = r'(?:0[1-9]|1[0-2])\.(?:19|20)\d{2}'
    pattern = rf'(?i)\b(?:з|с|from)\s+({month})\s+(?:по|до|to)\s+({month}|нині|дотепер|теперішній час|настоящее время|present|now)\b'
    periods = []
    for m in re.finditer(pattern,work):
        prefix = work[max(0,m.start()-100):m.start()].rstrip()
        role = prefix.splitlines()[-1].strip() if prefix else ''
        if not re.fullmatch(r"[\w'’ /–-]{2,84}",role) or re.search(r'\d|https?',role,re.I):
            role = ''
        value = (role+' · ' if role else '') + m[1] + '–' + m[2]
        if value not in periods and len('; '.join(periods+[value]))<=500:
            periods.append(value)
    return '; '.join(periods)


def extract_fields(text):
    """Return only explicitly labelled values or literal fragments. Never use generated prose."""
    fields = {}
    for key, label in [('Years of experience',r'years of experience|experience|опыт(?: работы)?|досвід(?: роботи)?'),
                       ('US market', r'us market|рынок сша|ринок сша'),
                       ('Technical drawings',r'technical drawings|чертежи|креслення'),
                       ('Skills',r'skills|инструменты|інструменти|навыки|навички')]:
        m = re.search(r'(?im)^[ \t]*(?:'+label+r')[ \t]*[:–—-][ \t]*([^\r\n;|]{1,300})',text)
        if m and not re.search(r'@|https?://|\+?\d[\d ()-]{8,}\d',m[1]):
            fields[key] = m[1].strip()
    level = re.search(r'(?i)\b(?:english|англ[а-яії.]*)(?:[ \t]+(?:level|язык|мова))?[ \t:–—(.-]*([abcавс][12]\+?|upper[ -]intermediate|intermediate|fluent|advanced|просунутий|продвинутый|вільно|свободно)(?!\w)',text)
    if level:
        fields['English level'] = level[1]
    years = re.search(r'(?i)\b(?:\d{1,2}\+?\s*(?:years?|роки|років|рік|лет|года?)\s+(?:of experience|досвіду|опыта)|(?:досвід|опыт|experience)[^\d\n]{0,20}\d{1,2}\+?\s*(?:years?|роки|років|рік|лет|года?))\b', text)
    if years:
        fields.setdefault('Years of experience', years[0])
    periods = work_periods(text)
    if periods:
        fields.setdefault('Years of experience',periods)
    tools = re.findall(r'(?i)\b(?:Revit|AutoCAD|ArchiCAD|SketchUp|Bluebeam|Navisworks?|Google Sheets|Salesforce|Excel|CRM|BIM|Figma|Photoshop|Blender|Python|JavaScript|TypeScript|React|SQL)\b', text)
    if tools:
        fields.setdefault('Skills', ', '.join(dict.fromkeys(tools))[:500])
    return fields
