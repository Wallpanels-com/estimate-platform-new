"""Extract bounded text from a file explicitly designated as the candidate's CV."""
import asyncio
from pathlib import Path
import re
from sqlalchemy import select, update
from app.core.config import settings
from app.models.hr import Candidate, CandidateAttachment, Vacancy
from app.services.hr_match import match_profile
from app.services.hr_evidence import extract_fields, work_periods, INDEX_VERSION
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
            if proc.returncode==3:
                raise hr_ai.AIUnavailable('Резюме превышает лимит 40 страниц PDF или 60 000 символов. Загрузите сокращённый файл.',422)
            content = clean(raw.decode(),c.name)
            if proc.returncode or len(content)<30:
                raise ValueError
        except hr_ai.AIUnavailable:
            raise
        except Exception:
            raise hr_ai.AIUnavailable('Не удалось прочитать резюме. Загрузите PDF с текстом на каждой странице, DOCX или TXT в UTF-8.',422) from None
        fields = extract_fields(raw.decode())
        if extracted is not None:
            extracted.update(fields)
        if facts is not None:
            periods = work_periods(raw.decode(),limit=8000,include_terms=True)
            if periods:
                fields['Years of experience'] = periods
            facts.update(version=INDEX_VERSION,id=str(file.id),date=file.created_at.date().isoformat(),fields=fields)
        cv = {}
        hr_ai.append_extract(cv,raw.decode(),c.name,'CV')
        data['answers'].update(cv)
        for key,value in fields.items():
            if value and value not in data['answers'].values() and len(value)<=1200:
                snippets=list(hr_ai.professional_text(value,c.name,structured=True))
                if snippets:
                    data['answers'][f'CV · {key}']=' '.join(snippets)[:1200]
        if extracted is not None and not any(q.startswith('CV · ') for q in data['answers']):
            raise hr_ai.AIUnavailable('В резюме не удалось выделить профессиональные сведения. Проверьте текст файла.',422)
    return data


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
            score = match_profile(c.answers,job.rubric,facts,c.created_at,vacancy_name=job.name,
                                  overrides=c.score_overrides)['score']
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
        pending = [cid for cid,fid,facts in rows if (facts or {}).get('id') != str(fid)
                   or facts.get('version') != INDEX_VERSION]
    for cid in pending:
        async with AsyncSessionLocal() as db:
            await index_resume(db,cid)
