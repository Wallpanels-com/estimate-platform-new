"""Extract bounded text from a file explicitly designated as the candidate's CV."""
import asyncio
from pathlib import Path
import re
from sqlalchemy import select, update
from app.core.config import settings
from app.models.hr import Candidate, CandidateAttachment, Vacancy
from app.services.hr_match import DATES, match_profile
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


async def source(db, c, v, *, read=False, selected=None, extracted=None, facts=None):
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
        fields = extract_fields(raw.decode())
        if extracted is not None:
            extracted.update(fields)
        if facts is not None:
            periods = work_periods(raw.decode(),limit=8000)
            if periods:
                fields['Years of experience'] = periods
            facts.update(id=str(file.id),date=file.created_at.date().isoformat(),fields=fields)
        for i, paragraph in enumerate(re.findall(r'.{1,420}(?:\s|$)|.{420}',content)):
            data['answers'][f'CV · {i+1}'] = paragraph.strip()
    return data


def work_periods(text,limit=500):
    # Work.ua employment dates often repeat under Education. Keep only the
    # employment section and do not add overlapping roles or assume today's date.
    section = re.split(r'(?i)\b(?:досвід роботи|опыт работы|work experience|employment history|professional experience|employment experience|професійний досвід|профессиональный опыт)\b', text, maxsplit=1)
    if len(section)!=2:
        return ''
    work = re.split(r'(?im)^\s*(?:освіта|образование|education|навички|навыки|skills)\b',section[1],maxsplit=1)[0]
    periods = []
    for m in DATES.finditer(work):
        prefix = re.sub(r'(?i)(?:^|\s)(?:з|с|from)$','',work[max(0,m.start()-100):m.start()].rstrip()).rstrip(' ·,:|–—-\t\n\r')
        role = prefix.splitlines()[-1].strip() if prefix else ''
        if not re.fullmatch(r"[\w'’ /–-]{2,84}",role) or re.search(r'\d|https?',role,re.I):
            role = ''
        value = (role+' · ' if role else '') + m[1] + '–' + m[2]
        if value not in periods and len('; '.join(periods+[value]))<=limit:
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


_index_slots = asyncio.Semaphore(2)


async def index_resume(db, ident, selected=None):
    """Local extraction only. A failed read must never undo an uploaded file."""
    import logging
    try:
        async with _index_slots:
            c = await db.get(Candidate,ident)
            if not c:
                return
            job = await db.get(Vacancy,c.vacancy_id)
            facts = {}
            current = (await source(db,c,job)).get('resume_id')
            await source(db,c,job,read=True,facts=facts,selected=selected)
            if not facts:
                return
            # A concurrent upload, selection or edit may have won while parsing.
            await db.refresh(c,with_for_update=True)
            await db.refresh(job)
            if (await source(db,c,job)).get('resume_id') != current:
                raise hr_ai.AIUnavailable('Резюме изменилось. Обновите карточку.',409)
            if selected:
                await db.execute(update(CandidateAttachment).where(
                    CandidateAttachment.candidate_id==ident).values(resume=CandidateAttachment.id==selected))
            score = match_profile(c.answers,job.rubric,facts,c.created_at)['score']
            await db.execute(update(Candidate).where(Candidate.id==ident).values(
                cv_facts=facts,score=score,updated_at=Candidate.updated_at))
            await db.refresh(c)
            await db.commit()
            return c,job
    except Exception as e:
        await db.rollback()
        if selected:
            raise
        logging.getLogger(__name__).warning('CV indexing skipped: %s',type(e).__name__)


async def backfill_resumes():
    from app.core.database import AsyncSessionLocal
    file = CandidateAttachment
    async with AsyncSessionLocal() as db:
        rows = await db.execute(select(file.candidate_id,file.id,Candidate.cv_facts)
            .join(Candidate,Candidate.id==file.candidate_id).where(file.resume.is_(True))
            .distinct(file.candidate_id).order_by(file.candidate_id,file.created_at.desc(),file.id.desc()))
        pending = [cid for cid,fid,facts in rows if (facts or {}).get('id') != str(fid)]
    for cid in pending:
        async with AsyncSessionLocal() as db:
            await index_resume(db,cid)
