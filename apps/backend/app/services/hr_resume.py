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


async def source(db, c, v, *, read=False):
    data = hr_ai.source_data(c,v)
    file = await db.scalar(select(CandidateAttachment).where(
        CandidateAttachment.candidate_id==c.id,CandidateAttachment.resume.is_(True)
    ).order_by(CandidateAttachment.created_at.desc(),CandidateAttachment.id.desc()).limit(1))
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
        for i, paragraph in enumerate(re.findall(r'.{1,420}(?:\s|$)|.{420}',content)):
            data['answers'][f'CV · {i+1}'] = paragraph.strip()
    return data
