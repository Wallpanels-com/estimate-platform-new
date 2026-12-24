"""HR-managed statuses, manual applications and private attachments."""
from pathlib import Path
from app.services.hr_statuses import validate_extra
from app.api.v1.hr import Channel
from app.services.hr_intake import CustomAnswers, update_custom, fields_for, IntakeField
from app.services.recruitment import notify_after_commit
import re
import uuid
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ConfigDict, field_validator
from sqlalchemy import select, func
from sqlalchemy.ext.asyncio import AsyncSession
from app.core.config import settings
from app.core.database import get_db
from app.api.deps import get_current_user
from app.models.hr import PRACTICE_VACANCY, Candidate, Vacancy, CandidateStatus, CandidateAttachment
from app.services.hr_statuses import DEFAULT_STATUSES, ensure_statuses, status_rows, validate_status
from app.services.telegram_contacts import normalize_username
router=APIRouter()

class StatusInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    name_en:str=Field(min_length=1,max_length=120)
    name_ru:str=Field(default='',max_length=120)
    version:int=Field(default=0,ge=0)
class DeleteStatus(BaseModel):
    version:int=Field(ge=1)
    replacement:str=Field(min_length=1,max_length=30)

def status_out(row, count=0):
    return {k:getattr(row,k) for k in ('key','name_en','name_ru','position','version')}|{'count':count}

@router.get('/statuses')
async def list_statuses(db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    rows=await status_rows(db)
    counts=dict((await db.execute(select(Candidate.status,func.count()).where(Candidate.vacancy_id != PRACTICE_VACANCY).group_by(Candidate.status))).all())
    for key, count in (await db.execute(select(func.unnest(Candidate.extra_statuses),func.count()).where(Candidate.vacancy_id != PRACTICE_VACANCY).group_by(func.unnest(Candidate.extra_statuses)))).all():
        counts[key] = counts.get(key,0) + count
    if not rows:return [dict(key=k,name_en=en,name_ru=ru,position=i,version=0,count=counts.get(k,0)) for i,(k,en,ru) in enumerate(DEFAULT_STATUSES)]
    return [status_out(r,counts.get(r.key,0)) for r in rows if not r.deleted]

@router.post('/statuses',status_code=201)
async def create_status(body:StatusInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    await ensure_statuses(db)
    name=body.name_en.strip()
    if not name:raise HTTPException(422,'Enter a status name.')
    rows=await status_rows(db)
    if any(not r.deleted and r.name_en.casefold()==name.casefold() for r in rows):raise HTTPException(409,'This status already exists.')
    r=CandidateStatus(key='s_'+uuid.uuid4().hex[:24],name_en=name,name_ru=body.name_ru.strip() or name,position=max((r.position for r in rows),default=0)+1,version=1,deleted=False)
    db.add(r);await db.flush();return status_out(r)

@router.patch('/statuses/{key}')
async def edit_status(key:str,body:StatusInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    r=await validate_status(db,key)
    # Version zero is the virtual default only in brand-new isolated workspaces.
    if body.version!=r.version and not (body.version==0 and r.version==1 and key in dict((k,en) for k,en,_ in DEFAULT_STATUSES)):raise HTTPException(409,'This status has changed. Refresh before saving.')
    name=body.name_en.strip()
    if not name:raise HTTPException(422,'Enter a status name.')
    if any(x.key!=key and not x.deleted and x.name_en.casefold()==name.casefold() for x in await status_rows(db)):raise HTTPException(409,'This status already exists.')
    r.name_en=name;r.name_ru=body.name_ru.strip() or name;r.version+=1;await db.flush();return status_out(r)

@router.delete('/statuses/{key}')
async def delete_status(key:str,body:DeleteStatus,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    r=await validate_status(db,key)
    if key=='new':raise HTTPException(409,'The incoming candidate status can be renamed but cannot be deleted.')
    if r.version!=body.version:raise HTTPException(409,'This status has changed. Refresh before saving.')
    if body.replacement==key:raise HTTPException(422,'Choose a different replacement status.')
    await validate_status(db,body.replacement)
    people=(await db.execute(select(Candidate).where((Candidate.status==key) | Candidate.extra_statuses.any(key)).with_for_update())).scalars().all()
    for c in people:
        if c.status == key:
            c.status = body.replacement
        extras = [body.replacement if k == key else k for k in c.extra_statuses]
        c.extra_statuses = list(dict.fromkeys(k for k in extras if k not in (c.status,'archived')))
        c.version += 1
        c.updated_by = user.name or user.email
    r.deleted=True;r.version+=1;await db.flush()
    return {'moved':len(people)}

class ManualCandidate(BaseModel):
    expected_fields: list[IntakeField] | None = Field(default=None, max_length=80)
    custom: CustomAnswers = Field(default_factory=dict,max_length=30)
    channel: Channel = 'manual'
    extra_statuses: list[str] = Field(default_factory=list, max_length=24)
    original: str = Field(default='',max_length=30000)
    skills: str = Field(default='',max_length=2000)
    model_config=ConfigDict(extra='forbid')
    name:str=Field(min_length=1,max_length=240)
    email:str=Field(default='',max_length=320)
    phone:str=Field(default='',max_length=100)
    telegram_username:str|None=Field(default=None,max_length=200)
    status:str=Field(default='new',max_length=30)
    notes:str=Field(default='',max_length=20000)
    experience:str=Field(default='',max_length=10000)
    english:str=Field(default='',max_length=2000)
    us_market:str=Field(default='',max_length=2000)
    drawings:str=Field(default='',max_length=2000)
    @field_validator('telegram_username')
    @classmethod
    def handle(cls,value):return normalize_username(value)
    @field_validator('email')
    @classmethod
    def valid_email(cls,value):
        value=value.strip()
        if value:
            from email_validator import validate_email
            return validate_email(value,check_deliverability=False).normalized
        return value

@router.post('/vacancies/{ident}/candidates',status_code=201)
async def add_candidate(ident:uuid.UUID,body:ManualCandidate,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    from app.api.v1.hr import vacancy,candidate_out,check_candidate_contacts
    from app.services.hr_match import match_profile
    v=await vacancy(db,ident,True)
    if v.archived:raise HTTPException(409,'Restore the vacancy before adding candidates.')
    if body.expected_fields is not None and [f.model_dump(exclude_defaults=True) for f in body.expected_fields] != fields_for(v):
        raise HTTPException(409, "Форма вакансии изменилась. Откройте актуальную форму перед добавлением.")
    if not body.name.strip():raise HTTPException(422,'Enter a candidate name.')
    if not (body.email or body.phone.strip() or body.telegram_username):raise HTTPException(422,'Enter at least one contact.')
    await validate_status(db,body.status)
    await check_candidate_contacts(db, ident, email=body.email, phone=body.phone, telegram=body.telegram_username)
    # A manual application has no external source ID. Do not reserve the
    # applicant's original e-mail forever after HR corrects a typo.
    fingerprint = uuid.uuid4().hex
    answers={k:v.strip() for k,v in [('Years of experience',body.experience),('English level',body.english),('US market',body.us_market),('Technical drawings',body.drawings),('Skills',body.skills),('Исходная анкета',body.original)] if v.strip()}
    update_custom(v,answers,body.custom)
    c=Candidate(vacancy_id=ident,intake_fields=fields_for(v),name=body.name.strip(),email=body.email,phone=body.phone.strip(),telegram_username=body.telegram_username,answers=answers,source='Manual',channel=body.channel,extra_statuses=await validate_extra(db,body.status,body.extra_statuses),status=body.status,notes=body.notes,priority=False,hidden=False,location='',location_verified=False,score=match_profile(answers,v.rubric,vacancy_name=v.name)['score'],updated_by=user.name or user.email,version=1,fingerprint=fingerprint)
    db.add(c);await db.flush();await db.refresh(c)
    notify_after_commit(db)
    return candidate_out(c,v)

@router.get('/candidates/{ident}/files')
async def files(ident:uuid.UUID,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    if not await db.get(Candidate,ident):raise HTTPException(404,'Candidate not found.')
    rows=(await db.execute(select(CandidateAttachment).where(CandidateAttachment.candidate_id==ident).order_by(CandidateAttachment.created_at,CandidateAttachment.id))).scalars().all()
    return [{k:getattr(r,k) for k in ('id','name','size','created_by','created_at','resume')} for r in rows]

@router.post('/candidates/{ident}/files',status_code=201)
async def upload_file(ident:uuid.UUID,file:UploadFile=File(...),db:AsyncSession=Depends(get_db),user=Depends(get_current_user),resume:bool=False):
    if not await db.get(Candidate,ident):raise HTTPException(404,'Candidate not found.')
    if resume and Path(file.filename or '').suffix.lower() not in ('.pdf','.docx','.txt'):
        raise HTTPException(422,'Для анализа выберите PDF, DOCX или TXT.')
    folder=Path(settings.STORAGE_PATH)/'hr-files'/str(ident);folder.mkdir(parents=True,exist_ok=True)
    fid=uuid.uuid4();target=folder/str(fid);size=0
    try:
        with target.open('xb') as stream:
            while chunk:=await file.read(64*1024):
                size+=len(chunk)
                if size>20*1024*1024:raise HTTPException(413,'Maximum file size is 20 MB.')
                stream.write(chunk)
        if not size:raise HTTPException(422,'Choose a non-empty file.')
        name=re.sub(r'[\x00-\x1f\x7f]','', (file.filename or 'File').replace('\\','/').split('/')[-1])[:240] or 'File'
        r=CandidateAttachment(id=fid,resume=resume,candidate_id=ident,name=name,size=size,created_by=user.name or user.email)
        db.add(r);await db.flush();await db.refresh(r)
        result={k:getattr(r,k) for k in ('id','name','size','created_by','created_at','resume')}
    except FileExistsError:
        raise
    except BaseException:
        target.unlink(missing_ok=True)
        raise
    else:
        # Commit may have succeeded even if its acknowledgement was lost.
        await db.commit()
        if resume:
            from app.services.hr_resume import index_resume
            profile = await index_resume(db,ident)
            if profile:
                from app.api.v1.hr import candidate_out
                result['profile'] = candidate_out(*profile)
        return result
    finally:
        await file.close()

@router.get('/candidate-files/{ident}/preview')
async def preview_file(ident: uuid.UUID, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    from app.services.cv_preview import preview
    file = await db.get(CandidateAttachment, ident)
    if not file:
        raise HTTPException(404, "File not found.")
    return await preview(file)


@router.get('/candidate-files/{ident}')
async def download_file(ident:uuid.UUID,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    r=await db.get(CandidateAttachment,ident)
    if not r:raise HTTPException(404,'File not found.')
    path=Path(settings.STORAGE_PATH)/'hr-files'/str(r.candidate_id)/str(r.id)
    if not path.is_file():raise HTTPException(503,'File unavailable. Contact Dmitry.')
    return FileResponse(path,filename=r.name,media_type='application/octet-stream',headers={'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'})


@router.patch('/candidates/{ident}/resume/{file_id}')
async def select_resume(ident:uuid.UUID,file_id:uuid.UUID,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    # Selecting a CV and refreshing the score don't depend on the AI service.
    from app.api.v1.hr import candidate_out
    from app.services.hr_resume import index_resume
    from app.services.hr_ai import AIUnavailable
    try:
        profile = await index_resume(db,ident,selected=file_id)
    except AIUnavailable as exc:
        raise HTTPException(exc.status,exc.message) from None
    if not profile:
        raise HTTPException(404,'Candidate not found.')
    return candidate_out(*profile)
