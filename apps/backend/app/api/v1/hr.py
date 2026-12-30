"""Authenticated HR workspace with staged, idempotent Excel imports."""
import uuid
import hashlib
import json
import re
from types import SimpleNamespace
from zoneinfo import ZoneInfo
from datetime import date, datetime, time, timezone, timedelta
from typing import Literal
from fastapi import Response, APIRouter, Depends, HTTPException, UploadFile, File, Query
from pydantic import BaseModel, Field, ConfigDict, field_validator
from sqlalchemy import select, func, or_, delete, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from app.api.deps import get_current_user
from app.api.v1 import vacancy_folders
from app.core.database import get_db
from app.models.hr import PRACTICE_VACANCY, Vacancy, Candidate, ImportBatch, HiddenVacancy, vacancy_order
from app.models.governance import AuditEvent
from app.models.recruitment import MailTemplate
from app.services.recruitment import notify_after_commit
from app.services.hr_messages import save_shared, vacancy_letter
from app.services.hr_import import parse_workbook, suggest_mapping, prepare_rows, contact_flags, suggested_questions, technical_column, row_keys, phone_keys, MAX_BYTES

from app.services.hr_intake import CustomAnswers, fields_for, update_custom, IntakeUpdate
from app.services.smm_evidence import is_smm
from app.services.hr_match import Rubric, DEFAULT, ScoreChanges, match_profile, match_candidate
from app.services.hr_statuses import validate_status, validate_extra

router=APIRouter(prefix='/hr', tags=['HR'])
router.include_router(vacancy_folders.router)
Status=str
KYIV = ZoneInfo('Europe/Kyiv')

class Worksheet(BaseModel):
    url: str = Field(max_length=1024)
    mapping: dict[str,str] = Field(default_factory=dict,max_length=5)


class VacancyInput(BaseModel):
    rubric: Rubric | None = None
    message: str | None = Field(default=None, max_length=15000)
    template_revision: int = Field(default=0, ge=0)
    sheet: Worksheet | None = None
    name: str = Field(min_length=1,max_length=160)
    description: str = Field(default='',max_length=4000)
    archived: bool = False
    expected_updated_at: datetime | None = None

Channel = Literal['manual','target','work','djinni','other','telegram']


class Details(BaseModel):
    custom: CustomAnswers = Field(default_factory=dict,max_length=30)
    model_config = ConfigDict(extra='forbid')
    experience: str = Field(max_length=10000)
    english: str = Field(max_length=2000)
    us_market: str = Field(max_length=2000)
    drawings: str = Field(max_length=2000)
    skills: str = Field(max_length=2000)


class CandidateInput(BaseModel):
    score_overrides: ScoreChanges | None = None
    channel: Channel | None = None
    details: Details | None = None
    model_config=ConfigDict(extra='forbid')
    version: int = Field(ge=1)
    status: str = Field(min_length=1,max_length=30)
    priority: bool
    name: str | None = Field(None, max_length=240)
    email: str | None = Field(None,max_length=320)
    phone: str | None = Field(None,max_length=100)
    location: str = Field(default='',max_length=240)
    location_verified: bool = False
    notes: str = Field(default='',max_length=20000)

    telegram_username: str | None = Field(default=None,max_length=200)

    @field_validator('telegram_username')
    @classmethod
    def telegram_handle(cls,value):
        from app.services.telegram_contacts import normalize_username
        return normalize_username(value)

class CandidateQuickInput(BaseModel):
    extra_statuses: list[str] | None = Field(None, max_length=24)
    model_config = ConfigDict(extra='forbid')
    version: int = Field(ge=1)
    priority: bool | None = None
    hidden: bool | None = None
    status: str | None = Field(default=None, min_length=1, max_length=30)

class SheetImportInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    sheet: str = Field(min_length=1, max_length=160)
    mapping: dict[str, str]
    answer_columns: list[str] | None = Field(default=None, max_length=100)

class ImportInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    # Keep existing single-sheet integrations compatible.
    sheet: str | None = Field(default=None, max_length=160)
    mapping: dict[str, str] | None = None
    answer_columns: list[str] | None = Field(default=None, max_length=100)
    sheets: list[SheetImportInput] | None = Field(default=None, min_length=1, max_length=100)

async def vacancy(db, ident, lock=False):
    q=select(Vacancy).where(Vacancy.id==ident)
    if lock:q=q.with_for_update()
    v=(await db.execute(q)).scalar_one_or_none()
    if not v:raise HTTPException(404,'Vacancy not found.')
    return v

def vacancy_out(v, count=0, template=None):
    sheet = {'url':v.sheet_url,'mapping':v.sheet_mapping or {}} if getattr(v,'sheet_url',None) else None
    return {k:getattr(v,k) for k in ('id','name','description','archived','created_at','updated_at')} | {'intake_fields':fields_for(v),'work_job_id':getattr(v,'work_job_id',None),'rubric':v.rubric or DEFAULT,'count':count,'sheet':sheet,'template':vacancy_letter(v.id,template)}


async def check_sheet(sheet, validate=False):
    import asyncio
    from app.services.recruitment import preview_sheet
    import httpx
    import csv
    try:
        return await asyncio.wait_for(preview_sheet(sheet.url, sheet.mapping if validate else None), timeout=20)
    except (ValueError, httpx.HTTPError, csv.Error, TimeoutError):
        raise HTTPException(422, 'Не удалось прочитать лист. Проверьте ссылку, доступ на чтение и названия столбцов.') from None


@router.post('/recruitment/preview')
async def preview_source(sheet:Worksheet,user=Depends(get_current_user)):
    return await check_sheet(sheet)


async def attach_sheet(db,v,body):
    if 'sheet' not in body.model_fields_set:
        return
    if body.sheet is None:
        v.sheet_url=v.sheet_mapping=None
        return
    preview=await check_sheet(body.sheet,True)
    url=preview['url']
    await db.execute(text('SELECT pg_advisory_xact_lock(5200406)'))
    taken=await db.scalar(select(Vacancy.id).where(Vacancy.sheet_url==url))
    if taken and taken!=v.id:
        raise HTTPException(409, 'Этот лист уже подключён к другой вакансии.')
    v.sheet_url=url
    v.sheet_mapping=body.sheet.mapping


CANDIDATE_FIELDS = (
    'id', 'vacancy_id', 'name', 'email', 'phone', 'telegram_username', 'answers', 'source',
    'status', 'channel', 'extra_statuses', 'priority', 'hidden', 'location', 'location_verified',
    'notes', 'updated_by', 'version', 'created_at', 'updated_at',
)


def candidate_out(c, job):
    return {k: getattr(c, k) for k in CANDIDATE_FIELDS} | {
        'score_overrides': getattr(c, 'score_overrides', None) or {},
        'intake_fields': fields_for(job, c),
        'contact_flags': contact_flags(c.phone, c.email),
        **match_candidate(c, job, include_columns=True),
    }


def candidate_page(records, vacancy_data, summary, known_page):
    # Include every input to candidate_out, even CV indexing and rubric changes
    # which do not increment the candidate's optimistic edit version.
    digest = hashlib.sha256()
    for value in (summary, vacancy_data, *records):
        digest.update(json.dumps(value, default=str, ensure_ascii=False).encode())
    token = digest.hexdigest()
    if known_page == token:
        return {'unchanged': True}
    job = SimpleNamespace(**vacancy_data)
    return {**summary, 'page_token': token,
            'items': [candidate_out(SimpleNamespace(**row), job) for row in records]}


def stored_phone_digits():
    digits = func.regexp_replace(Candidate.phone, r'\D', '', 'g')
    return func.regexp_replace(digits, '^00', '')


@router.patch('/vacancies/{ident}/intake-fields')
async def change_intake(ident:uuid.UUID, body:IntakeUpdate, db=Depends(get_db), user=Depends(get_current_user)):
    v = await vacancy(db, ident, True)
    if v.archived or fields_for(v) != body.stored(body.expected):
        raise HTTPException(409, "Вакансия изменилась. Откройте форму заново.")
    # Older app instances may still have created profiles during a rolling deployment.
    from sqlalchemy import update
    await db.execute(update(Candidate).where(Candidate.vacancy_id == v.id, Candidate.intake_fields.is_(None))
                     .values(intake_fields=fields_for(v), updated_at=Candidate.updated_at))
    v.intake_fields = body.stored(body.fields)
    await db.flush()
    notify_after_commit(db)
    return v.intake_fields


@router.get('/vacancies')
async def vacancies(db:AsyncSession=Depends(get_db), user=Depends(get_current_user)):
    counts = select(Candidate.vacancy_id, func.count().label('total')).group_by(Candidate.vacancy_id).subquery()
    rows = await db.execute(select(Vacancy, counts.c.total, MailTemplate)
                            .outerjoin(counts, counts.c.vacancy_id == Vacancy.id)
                            .outerjoin(MailTemplate, MailTemplate.vacancy_id == Vacancy.id)
                            .where(Vacancy.id != PRACTICE_VACANCY)
                            .order_by(*vacancy_order()))
    hidden = set(await db.scalars(select(HiddenVacancy.vacancy_id).where(
        HiddenVacancy.user_id == user.id))) if getattr(user, 'id', None) else set()
    return [vacancy_out(v, n or 0, template) | {'muted': v.id in hidden} for v, n, template in rows]


class ListPreference(BaseModel):
    muted: bool


@router.patch('/vacancies/{ident}/visibility')
async def list_visibility(ident:uuid.UUID, body:ListPreference, db=Depends(get_db), user=Depends(get_current_user)):
    from sqlalchemy.dialects.postgresql import insert
    await vacancy(db, ident)
    if body.muted:
        await db.execute(insert(HiddenVacancy).values(user_id=user.id, vacancy_id=ident).on_conflict_do_nothing())
    else:
        await db.execute(delete(HiddenVacancy).where(HiddenVacancy.user_id==user.id, HiddenVacancy.vacancy_id==ident))
    return {'muted':body.muted}

@router.post('/vacancies',status_code=201)
async def create_vacancy(body:VacancyInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    if not body.name.strip():raise HTTPException(422,'Enter a vacancy name.')
    v=Vacancy(rubric=body.rubric.model_dump() if body.rubric else None,name=body.name.strip(),description=body.description,archived=False,listed_at=datetime.now(timezone.utc))
    await attach_sheet(db,v,body)
    db.add(v)
    await db.flush()
    if body.message and body.message.strip():
        await save_shared(db, v.id, 0, body.message)
    await db.refresh(v)
    return vacancy_out(v, template=await db.get(MailTemplate, v.id))

@router.patch('/vacancies/{ident}')
async def edit_vacancy(ident:uuid.UUID,body:VacancyInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    v=await vacancy(db,ident,True)
    if body.expected_updated_at!=v.updated_at:raise HTTPException(409,'This vacancy has changed. Reload before saving.')
    if not body.name.strip():raise HTTPException(422,'Enter a vacancy name.')
    await attach_sheet(db,v,body)
    scope_changed = is_smm(v.name) != is_smm(body.name)
    v.name = body.name.strip()
    if scope_changed or (body.rubric and body.rubric.model_dump() != (v.rubric or DEFAULT)):
        if body.rubric:
            v.rubric = body.rubric.model_dump()
        # The indexed value drives sorting and filters. Refresh it atomically
        # without changing candidate edit times, status or optimistic versions.
        from sqlalchemy import text
        rows = await db.execute(select(Candidate.id, Candidate.answers, Candidate.cv_facts, Candidate.score_overrides,
            Candidate.created_at, Candidate.score).where(Candidate.vacancy_id==ident).with_for_update())
        changes = []
        for row in rows:
            score = match_candidate(row,v)['score']
            if score != row.score:
                changes.append(dict(ident=row.id,score=score))
        if changes:
            await db.execute(text("UPDATE hr_candidates SET score=:score WHERE id=:ident"), changes)
    if 'description' in body.model_fields_set:
        v.description = body.description
    if 'archived' in body.model_fields_set:
        v.archived = body.archived
    if body.message is not None:
        await save_shared(db, v.id, body.template_revision, body.message)
    await db.flush()
    await db.refresh(v)
    return vacancy_out(v, template=await db.get(MailTemplate, v.id))


class VisibilityChange(BaseModel):
    expected_updated_at: datetime


@router.delete('/vacancies/{ident}')
async def remove_vacancy(ident: uuid.UUID, body: VisibilityChange, db=Depends(get_db), user=Depends(get_current_user)):
    v = await vacancy(db, ident, True)
    if v.updated_at != body.expected_updated_at:
        raise HTTPException(409, 'Вакансия изменилась. Откройте её заново.')
    # Reversible deletion stops the feed and retains applications, links and correspondence.
    v.archived = True
    await db.flush()
    return {'removed': True}


@router.post('/vacancies/{ident}/restore')
async def restore_vacancy(ident: uuid.UUID, body: VisibilityChange, db=Depends(get_db), user=Depends(get_current_user)):
    v = await vacancy(db, ident, True)
    if v.updated_at != body.expected_updated_at or not v.archived:
        raise HTTPException(409, 'Список вакансий изменился. Обновите страницу.')
    v.archived = False
    await db.flush()
    return {'restored': True}

@router.get('/recruitment/sources')
async def recruiting_sources(response:Response, db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    from app.services.recruitment_export import worksheet_url
    response.headers['Cache-Control']='private, no-store'
    jobs = (await db.execute(select(Vacancy.id,Vacancy.name,Vacancy.sheet_url)
                             .where(Vacancy.archived.is_(False)).order_by(func.lower(Vacancy.name),Vacancy.id))).all()
    # Group in Postgres so we never fetch the applicant rows to render the source list.
    historic = await db.execute(select(Candidate.vacancy_id,func.split_part(Candidate.source,'&range=',1))
                                .where(Candidate.source.startswith('https://docs.google.com/spreadsheets/d/')).distinct())
    links = {}
    for vid, raw in historic:
        url = worksheet_url(raw)
        if url:
            links.setdefault(vid,set()).add(url)
    result = []
    for vid,name,live in jobs:
        urls=links.get(vid,set())
        if worksheet_url(live):
            urls.add(live)
        for url in sorted(urls,key=lambda v:(v!=live,v)):
            result.append({'vacancy_id':vid,'name':name,'url':url,'connected':url==live})
    return result


@router.get('/vacancies/{ident}/candidates')
async def candidates(ident:uuid.UUID,channel:list[Channel]|None=Query(None,max_length=6),q:str=Query('',max_length=200),status:list[str]|None=Query(None,max_length=100),priority:bool=False,hidden:bool=False,sort:Literal['match','latest','oldest','name']='match',contact:str=Query('',pattern='^(|email|phone|telegram)$'),notes:bool=False,score_min:int|None=Query(None,ge=0,le=100),score_max:int|None=Query(None,ge=0,le=100),created_from:datetime|None=None,created_to:datetime|None=None,page:int=Query(1,ge=1),page_size:int=Query(50,ge=20,le=100),export:Literal['all','selected']|None=None,columns:str|None=None,options:bool=False,ids:list[uuid.UUID]|None=Query(None,max_length=100),known_page:str|None=None,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    if page_size not in (20,50,100):raise HTTPException(422,'Choose 20, 50 or 100 candidates per page.')
    job=await vacancy(db,ident)
    where=[Candidate.vacancy_id==ident, Candidate.hidden.is_(hidden)]
    if channel:where.append(Candidate.channel.in_(channel))
    if status:
        if any(not k or len(k)>30 for k in status):
            raise HTTPException(422,'Invalid status.')
        where.append(or_(Candidate.status.in_(status),Candidate.extra_statuses.overlap(status)))
    if not status or 'archived' not in status:
        where.append(Candidate.status!='archived')
    if priority:where.append(Candidate.priority.is_(True))
    if contact:where.append(getattr(Candidate, 'telegram_username' if contact=='telegram' else contact).isnot(None));where.append(getattr(Candidate, 'telegram_username' if contact=='telegram' else contact)!='')
    if notes:where.append(Candidate.notes!='')
    if score_min is not None:where.append(Candidate.score>=score_min)
    if score_max is not None:where.append(Candidate.score<=score_max)
    if score_min is not None and score_max is not None and score_min>score_max:raise HTTPException(422,'Minimum score must not exceed maximum score.')
    # The UI selects calendar days. Older tabs send the same dates as midnight UTC.
    if created_from and created_to and created_from.date() > created_to.date():
        raise HTTPException(422, 'Дата начала не может быть позже даты окончания.')
    if created_from:
        where.append(Candidate.created_at >= datetime.combine(created_from.date(), time.min, KYIV))
    if created_to and created_to.date() < date.max:
        where.append(Candidate.created_at < datetime.combine(created_to.date(), time.min, KYIV) + timedelta(days=1))
    if q.strip():
        term='%'+q.strip().replace('\\','\\\\').replace('%','\\%').replace('_','\\_')+'%'
        # A Telegram username may be the only contact on a manual profile.
        username = '%' + term[2:] if term.startswith('%@') and len(term) > 3 else term
        matches = [Candidate.name.ilike(term), Candidate.email.ilike(term),
                   Candidate.phone.ilike(term), Candidate.telegram_username.ilike(username)]
        if re.fullmatch(r'[+0-9() .-]+', q.strip()) and (numbers := phone_keys(q)):
            matches.append(stored_phone_digits().in_(numbers))
        where.append(or_(*matches))
    order = {'match':(Candidate.priority.desc(),Candidate.score.desc().nulls_last(),Candidate.created_at.desc()),
             'latest':(Candidate.created_at.desc(),),'oldest':(Candidate.created_at.asc(),),'name':(func.lower(Candidate.name),)}
    if options:
        from app.services.recruitment_export import candidate_options
        return candidate_options(fields_for(job))
    if export:
        from app.services.recruitment_export import candidate_workbook
        from app.services.hr_statuses import status_rows
        if export=='selected':
            if not ids:
                raise HTTPException(422,'Выберите кандидатов.')
            where.append(Candidate.id.in_(ids))
        matches=(await db.scalars(select(Candidate).where(*where).order_by(*order[sort],Candidate.id))).all()
        if not matches or (export=='selected' and len(matches)!=len(set(ids))):
            raise HTTPException(409,'Список изменился. Проверьте выбор.')
        labels={s.key:s.name_ru for s in await status_rows(db)}
        try:
            content=await run_in_threadpool(candidate_workbook,job.name,matches,labels,job.rubric,fields_for(job),columns)
        except ValueError as exc:
            raise HTTPException(422, 'Проверьте выбранные поля выгрузки.') from exc
        return Response(content, media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        headers={'Content-Disposition':'attachment; filename="Candidates.xlsx"','Cache-Control':'private, no-store'})
    total=(await db.execute(select(func.count()).select_from(Candidate).where(*where))).scalar_one()
    page=min(page,max(1,(total+page_size-1)//page_size))
    rows=(await db.execute(select(Candidate).where(*where).order_by(*order[sort],Candidate.id).offset((page-1)*page_size).limit(page_size))).scalars().all()
    counts=(await db.execute(select(Candidate.status,func.count()).where(Candidate.vacancy_id==ident).group_by(Candidate.status))).all()
    # Snapshot loaded columns on the session thread. Keep CV parsing off the event loop.
    records = [{key: getattr(c, key) for key in (*CANDIDATE_FIELDS, 'intake_fields', 'cv_facts', 'score_overrides')}
               for c in rows]
    vacancy_data = dict(name=job.name, rubric=job.rubric, intake_fields=job.intake_fields)
    summary = dict(total=total, counts=dict(sorted(counts)), page=page, page_size=page_size)
    return await run_in_threadpool(candidate_page, records, vacancy_data, summary, known_page)

async def check_candidate_contacts(db, vacancy_id, *, email, phone, telegram, current=None):
    # The caller holds the vacancy lock, as do Excel and Sheets imports.
    # Compare all newly supplied channels. Historical overlaps must not
    # prevent saving an unrelated change to a profile.
    contacts = row_keys(dict(email=email, phone=phone, telegram_username=telegram))
    if current:
        contacts -= row_keys(dict(email=current.email, phone=current.phone,
                                  telegram_username=current.telegram_username))
    # Test existence in PostgreSQL without transferring everyone's contacts.
    matches = []
    numbers = {key[6:] for key in contacts if key.startswith('phone:')}
    if numbers:
        matches.append(stored_phone_digits().in_(numbers))
    for key in contacts:
        field, value = key.split(':', 1)
        if field == 'email':
            matches.append(func.lower(func.trim(Candidate.email)) == value)
        elif field == 'telegram':
            matches.append(func.lower(Candidate.telegram_username) == value)
    if phone and not (email or telegram) and (not current or phone != current.phone) and not row_keys({'phone':phone}):
        # Legacy phone-only profiles may have a short local number.
        matches.append(Candidate.phone == phone)
    if not matches:
        return
    peers = select(Candidate.id).where(Candidate.vacancy_id == vacancy_id, or_(*matches))
    if current:
        peers = peers.where(Candidate.id != current.id)
    if await db.scalar(peers.limit(1)):
        raise HTTPException(409, 'В этой вакансии уже есть кандидат с таким контактом.')


@router.patch('/candidates/{ident}')
async def edit_candidate(ident:uuid.UUID,body:CandidateInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    if body.model_fields_set & {'email', 'phone', 'telegram_username', 'score_overrides', 'details'}:
        await db.execute(select(Vacancy.id).join(Candidate).where(Candidate.id == ident)
                         .with_for_update(of=Vacancy))
    await validate_status(db,body.status)
    c=(await db.execute(select(Candidate).where(Candidate.id==ident).with_for_update())).scalar_one_or_none()
    if not c:raise HTTPException(404,'Candidate not found.')
    if body.version!=c.version:raise HTTPException(409,'This candidate has changed. Close and reopen the card before saving. Your changes have not been saved.')
    location = body.location if 'location' in body.model_fields_set else c.location
    if body.location_verified and not location.strip():
        raise HTTPException(422,'Enter the confirmed location first.')
    if location != c.location and 'location_verified' not in body.model_fields_set:
        c.location_verified = False
    name = body.name.strip() if body.name is not None else c.name
    email = body.email.strip() if body.email is not None else c.email
    phone = body.phone.strip() if body.phone is not None else c.phone
    telegram = body.telegram_username if 'telegram_username' in body.model_fields_set else c.telegram_username
    if not name:
        raise HTTPException(422,'Введите имя кандидата.')
    if email and email != c.email:
        from email_validator import validate_email, EmailNotValidError
        try:
            email = validate_email(email,check_deliverability=False).normalized
        except EmailNotValidError:
            raise HTTPException(422,'Проверьте email.') from None
    await check_candidate_contacts(db, c.vacancy_id, email=email, phone=phone,
                                   telegram=telegram, current=c)
    c.name, c.email, c.phone = name, email, phone
    if body.channel:
        c.channel = body.channel
    if body.details:
        if c.source != 'Manual' and not c.source.startswith(('https://www.work.ua/employer/my/applicants/', 'https://djinni.co/home/inbox/')):
            raise HTTPException(422, 'Поля анкеты доступны для ручного ввода.')
        answers = dict(c.answers)
        original = dict(answers)
        for label, value in zip(('Years of experience','English level','US market','Technical drawings','Skills'),
                                (body.details.experience,body.details.english,body.details.us_market,
                                 body.details.drawings,body.details.skills)):
            if value.strip() or label in answers:
                answers[label] = value.strip()
        update_custom(await db.get(Vacancy,c.vacancy_id), answers, body.details.custom, c)
        if answers != original:
            answers.setdefault('Исходная анкета', '\n'.join(f'{k}: {v}' for k,v in original.items()))
            c.answers = answers
    previous_facts = c.score_overrides
    if body.details or body.score_overrides is not None:
        job = await db.get(Vacancy, c.vacancy_id)
        if body.score_overrides is not None:
            try:
                c.score_overrides = body.score_overrides.merge(c.score_overrides, job.rubric or DEFAULT) or None
            except ValueError as exc:
                raise HTTPException(409, str(exc)) from exc
        c.score = match_candidate(c, job)['score']
    for key,value in body.model_dump(exclude_unset=True,exclude={'version','telegram_username','name','email','phone','channel','details','score_overrides'}).items():setattr(c,key,value)
    if c.status in c.extra_statuses:
        c.extra_statuses = [k for k in c.extra_statuses if k != c.status]
    if 'telegram_username' in body.model_fields_set:c.telegram_username=body.telegram_username
    c.version+=1;c.updated_by=user.name or user.email
    await db.flush();await db.refresh(c)
    if previous_facts != c.score_overrides:
        from app.api.v1.hr_ai import refresh_after_commit
        refresh_after_commit(db, c.id, c.updated_by)
    notify_after_commit(db)
    return candidate_out(c,await db.get(Vacancy,c.vacancy_id))

@router.patch('/candidates/{ident}/quick')
async def quick_candidate(ident:uuid.UUID,body:CandidateQuickInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    changes={k:v for k,v in body.model_dump(exclude={'version'}).items() if v is not None}
    if body.status is not None:
        await validate_status(db, body.status)
    if body.extra_statuses is not None:
        from app.services.hr_statuses import ensure_statuses
        await ensure_statuses(db)
    if len(changes)!=1 and set(changes)!={'status','extra_statuses'}:raise HTTPException(422,'Choose exactly one quick action.')
    c=(await db.execute(select(Candidate).where(Candidate.id==ident).with_for_update())).scalar_one_or_none()
    if not c:raise HTTPException(404,'Candidate not found.')
    if body.version!=c.version:raise HTTPException(409,'This candidate has changed. The list has been refreshed; try again.')
    if body.extra_statuses is not None:
        changes['extra_statuses'] = await validate_extra(db, body.status or c.status, body.extra_statuses)
    if body.status:
        c.extra_statuses = [k for k in c.extra_statuses if k != body.status]
    for key,value in changes.items():setattr(c,key,value)
    c.version+=1;c.updated_by=user.name or user.email
    await db.flush();await db.refresh(c)
    notify_after_commit(db)
    return candidate_out(c,await db.get(Vacancy,c.vacancy_id))

@router.get('/candidates/{ident}/history')
async def history(ident:uuid.UUID,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    if not await db.get(Candidate,ident):raise HTTPException(404,'Candidate not found.')
    rows=(await db.execute(select(AuditEvent).where(AuditEvent.entity=='hr_candidates',AuditEvent.entity_id==str(ident)).order_by(AuditEvent.created_at.desc()).limit(50))).scalars().all()
    return [{'id':r.id,'actor_name':r.actor_name,'created_at':r.created_at,'action':r.action,'fields':list(r.changes),
             'status':r.changes.get('status') if r.action=='update' else None} for r in rows]

@router.post('/vacancies/{ident}/imports',status_code=201)
async def stage_import(ident:uuid.UUID,file:UploadFile=File(...),db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    v=await vacancy(db,ident)
    if v.archived:raise HTTPException(409,'Restore the vacancy before importing.')
    if not (file.filename or '').lower().endswith('.xlsx'):raise HTTPException(422,'Upload an .xlsx workbook.')
    data=await file.read(MAX_BYTES+1)
    try:payload=await run_in_threadpool(parse_workbook,data)
    except Exception as e:
        if isinstance(e,ValueError):raise HTTPException(422,str(e)) from e
        raise HTTPException(422,'Cannot read this workbook. Save it as .xlsx and try again.') from e
    # Discard expired staging payloads only; committed candidate records remain intact.
    await db.execute(delete(ImportBatch).where(ImportBatch.result.is_(None),ImportBatch.created_at < datetime.now(timezone.utc)-timedelta(days=1)))
    batch=ImportBatch(vacancy_id=ident,filename=(file.filename or 'Candidates.xlsx')[:240],payload=payload)
    db.add(batch);await db.flush()
    sheets=[]
    for s in payload['sheets']:
        mapping=suggest_mapping(s['columns'], s['rows'])
        sheets.append({'name':s['name'], 'columns':s['columns'], 'count':len(s['rows']),
                       'sample':s['rows'][:3], 'mapping':mapping,
                       'answer_columns':suggested_questions(s['columns'], mapping, s['rows']),
                       'technical_columns':[c for c in s['columns'] if technical_column(c)],
                       'header_row':s.get('header_row',1)})
    return {'id':batch.id,'sheets':sheets}

async def load_batch(db,ident,body,lock=False):
    query=select(ImportBatch).where(ImportBatch.id==ident)
    if lock:query=query.with_for_update()
    batch=(await db.execute(query)).scalar_one_or_none()
    if not batch:raise HTTPException(404,'Import not found. Upload the file again.')
    if batch.result:return batch,None,None
    if (datetime.now(timezone.utc)-batch.created_at).total_seconds()>86400:raise HTTPException(410,'Import preview expired. Upload the file again.')
    selections=body.sheets
    if selections is not None and (body.sheet is not None or body.mapping is not None or body.answer_columns is not None):
        raise HTTPException(422,'Choose either one worksheet or a worksheet selection.')
    if selections is None:
        if not body.sheet or body.mapping is None:
            raise HTTPException(422,'Choose at least one worksheet.')
        selections=[SheetImportInput(sheet=body.sheet,mapping=body.mapping,answer_columns=body.answer_columns)]
    if len({s.sheet for s in selections})!=len(selections):
        raise HTTPException(422,'Select each worksheet only once.')
    rows=[];info={'invalid':0,'test_rows':0,'sheets':[]}
    for selected in selections:
        sheet=next((s for s in batch.payload['sheets'] if s['name']==selected.sheet),None)
        if not sheet:raise HTTPException(422,'Choose a worksheet.')
        mapping=selected.mapping
        if not {'name','email','phone'}.issubset(mapping) or set(mapping)-{'name','email','phone','last_name','telegram'} or not mapping['name'] or not any(mapping.get(k) for k in ('email','phone','telegram')) or any(x and x not in sheet['columns'] for x in mapping.values()):
            raise HTTPException(422,'Map name and at least one contact column.')
        assigned=[v for v in mapping.values() if v]
        if len(set(assigned))!=len(assigned):raise HTTPException(422,'Use a different column for each contact field.')
        answers=selected.answer_columns
        if answers is None:answers=suggested_questions(sheet['columns'],mapping,sheet['rows'])
        if len(set(answers))!=len(answers) or any(c not in sheet['columns'] for c in answers):
            raise HTTPException(422,'Choose valid application columns.')
        prepared,counts=prepare_rows(sheet['rows'],mapping,answers)
        rows.extend(prepared)
        info['invalid']+=counts['invalid'];info['test_rows']+=counts['test_rows']
        info['sheets'].append({'name':selected.sheet,'valid':len(prepared),**counts})
    return batch,rows,info

async def existing_keys(db,vacancy_id):
    rows=(await db.execute(select(Candidate.fingerprint,Candidate.email,Candidate.phone,Candidate.telegram_username).where(Candidate.vacancy_id==vacancy_id))).mappings()
    return {key for row in rows for key in row_keys(row)}

@router.post('/imports/{ident}/preview')
async def preview_import(ident:uuid.UUID,body:ImportInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    batch,rows,info=await load_batch(db,ident,body)
    if batch.result:return batch.result
    seen=await existing_keys(db,batch.vacancy_id);fresh=[];duplicates=0
    for row in rows:
        if row_keys(row) & seen:duplicates+=1
        else:fresh.append(row);seen.update(row_keys(row))
    return info|{'added':len(fresh),'duplicates':duplicates,'sample':[{'name':r['name'],'email':r['email'],'phone':r['phone'],'answers':r['answers']} for r in fresh[:5]]}

@router.post('/imports/{ident}/confirm')
async def confirm_import(ident:uuid.UUID,body:ImportInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    batch,rows,info=await load_batch(db,ident,body,True)
    if batch.result:return batch.result
    v=await vacancy(db,batch.vacancy_id,True)  # serialize imports into the same vacancy
    if v.archived:raise HTTPException(409,'Restore the vacancy before importing.')
    seen=await existing_keys(db,batch.vacancy_id);added=duplicates=0
    for row in rows:
        if row_keys(row) & seen:duplicates+=1;continue
        db.add(Candidate(vacancy_id=batch.vacancy_id,intake_fields=fields_for(v),source=batch.filename,channel='target',updated_by=user.name or user.email,score=match_profile(row["answers"],v.rubric,as_of=row.get("created_at"),vacancy_name=v.name)["score"],**row))
        seen.update(row_keys(row));added+=1
    batch.result=info|{'added':added,'duplicates':duplicates}
    batch.payload={}  # candidate answers are now durable; do not keep a second copy
    await db.flush()
    if added:
        notify_after_commit(db)
    return batch.result

from app.api.v1.hr_ai import router as ai_router
router.include_router(ai_router)

from app.api.v1.staff import router as staff_router
router.include_router(staff_router)

from app.api.v1.hr_tools import router as tools_router
router.include_router(tools_router)

from app.api.v1.hr_localization import router as localization_router
router.include_router(localization_router)

from app.api.v1.work_import import router as work_router
router.include_router(work_router)
