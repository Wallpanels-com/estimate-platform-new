"""HR-only staff editing. No changes to Google, access grants or candidate decisions."""
import re
from datetime import date
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4

from starlette.datastructures import UploadFile
from app.services import staff_files
from fastapi import Request, APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.api.v1.hr_preview import snapshot_path
from app.core.database import get_db
from app.models.hr import Candidate
from app.models.staff_ops import RosterEdit
from app.services.hr_preview import get_section, export_section, section_options
from app.services.miami_roster import read_miami
from app.services.page_access import can_view_hr_preview
from app.services.staff_ops import active_rows, fields, project_staff, saved_edits


async def staff_access(response: Response, user=Depends(get_current_user)):
    if not can_view_hr_preview(user, 'employees'):
        raise HTTPException(403, 'Нет доступа к сотрудникам.')
    response.headers['Cache-Control'] = 'private, no-store'
    return user


router = APIRouter(prefix='/staff-office', tags=['Staff directory'], dependencies=[Depends(staff_access)])
Office = Literal['main', 'miami']


def read_office(office):
    if office == 'main':
        return get_section(snapshot_path(), 'employees')
    try:
        data = read_miami(Path(snapshot_path()).parent)
    except ValueError:
        raise HTTPException(503, 'Не удалось загрузить сотрудников Майами. Повторите позже.') from None
    return {**data, 'schema_version': 1, 'section': 'employees', 'sources': [], 'notices': [],
            'mode': 'snapshot', 'state': 'ready', 'checked_at': data['as_of']}


@router.get('/miami')
async def miami(db: AsyncSession = Depends(get_db)):
    directory = await run_in_threadpool(read_office, 'miami')
    return project_staff(directory, await saved_edits(db, 'miami'), 'miami')


@router.get('/miami/export')
async def export_miami(db: AsyncSession = Depends(get_db), columns: str | None = None, options: bool = False):
    directory = await miami(db)
    directory['rows'] = active_rows(directory['rows'])
    if options:
        return section_options(directory)
    try:
        content = await run_in_threadpool(export_section, directory, columns)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None
    return Response(content,
                    media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    headers={'Cache-Control': 'private, no-store', 'Content-Disposition': 'attachment; filename="Miami.xlsx"'})


class StaffData(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True, str_max_length=240)
    name: str = Field(min_length=1)
    title: str = ''
    department: str = ''
    status: Literal['Active', 'Paused', 'Inactive', ''] = 'Active'
    location: str = ''
    employment: str = ''
    phone: str = ''
    email: str = Field(max_length=320, default='')
    start_date: str = ''
    end_date: str = ''
    working_hours: str = ''

    @model_validator(mode='after')
    def validate_fields(self):
        if any('\x00' in s for s in self.model_dump().values()):
            raise ValueError('Недопустимый символ в карточке.')
        if self.email and not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', self.email):
            raise ValueError('Проверьте электронную почту.')
        for field in (self.start_date, self.end_date):
            if field and date.fromisoformat(field).isoformat() != field:
                raise ValueError('Проверьте даты.')
        if self.start_date and self.end_date and self.end_date < self.start_date:
            raise ValueError('Дата окончания раньше начала работы.')
        return self


class NewStaff(BaseModel):
    model_config = ConfigDict(extra='forbid')
    data: StaffData
    candidate_id: UUID | None = None


class StaffChange(BaseModel):
    model_config = ConfigDict(extra='forbid')
    version: int = Field(ge=0)
    stamp: str = Field(pattern=r'^[0-9a-f]{64}$')
    data: StaffData | None = None
    archived: StrictBool | None = None


async def lock_roster(db):
    # Serialise cross-vacancy duplicate checks and first edits of snapshot rows.
    await db.execute(text('SELECT pg_advisory_xact_lock(73110925)'))


def check_duplicate(data, rows, exclude=None):
    for row in rows:
        if row['staff_key'] == exclude:
            continue
        other = fields(row)
        same_email = data['email'] and data['email'].casefold() == other['email'].casefold()
        same_name = data['name'].casefold() == other['name'].casefold()
        same_contact = data['phone'].casefold() == other['phone'].casefold()
        if same_email or (same_name and same_contact and data['department'].casefold() == other['department'].casefold()):
            raise HTTPException(409, 'Сотрудник уже есть в реестре. Проверьте также архив.')


@router.post('/{office}', status_code=201)
async def create(office: Office, body: NewStaff, user=Depends(staff_access), db: AsyncSession = Depends(get_db)):
    if body.candidate_id and not can_view_hr_preview(user, 'recruitment'):
        raise HTTPException(403, 'Нет доступа к рекрутингу.')
    source = await run_in_threadpool(read_office, office)
    await lock_roster(db)
    if body.candidate_id:
        candidate = await db.get(Candidate, body.candidate_id, with_for_update=True)
        if not candidate or candidate.status != 'hired':
            raise HTTPException(409, 'Сначала переведите кандидата в статус «Нанят».')
        if await db.scalar(select(RosterEdit.key).where(RosterEdit.candidate_id == candidate.id)):
            raise HTTPException(409, 'Кандидат уже переведён в сотрудники.')
    records = await saved_edits(db, office)
    values = body.data.model_dump()
    check_duplicate(values, project_staff(source, records, office)['rows'])
    key = uuid4().hex
    db.add(RosterEdit(key=key, office=office, candidate_id=body.candidate_id, baseline={},
                      changes=values, archived=False, version=1, updated_by=user.id))
    await db.flush()
    return {'key': key}


async def locked_employee(office, key, body, db):
    source = await run_in_threadpool(read_office, office)
    await lock_roster(db)
    records = await saved_edits(db, office)
    rows = project_staff(source, records, office)['rows']
    matches = [r for r in rows if r['staff_key'] == key]
    if len(matches) != 1:
        raise HTTPException(409, 'Не удалось однозначно найти запись. Обновите список сотрудников.')
    row = matches[0]
    if row['staff_version'] != body.version or row['staff_stamp'] != body.stamp:
        raise HTTPException(409, 'Карточка уже изменена. Откройте её заново.')
    item = next((e for e in records if e.key == key), None)
    return item, row, rows


@router.patch('/{office}/{key}')
async def edit(office: Office, key: str, body: StaffChange, user=Depends(staff_access), db: AsyncSession = Depends(get_db)):
    if (body.archived is None) == (body.data is None):
        raise HTTPException(422, 'Выберите одно действие.')
    item, row, rows = await locked_employee(office, key, body, db)
    before = fields(row)
    if not item:
        item = RosterEdit(key=key, office=office, changes={}, archived=False, version=0)
        db.add(item)
    if body.data is not None:
        data = body.data.model_dump()
        if any(before[k] != data[k] for k in ('name', 'phone', 'department', 'email')):
            check_duplicate(data, rows, key)
        item.changes = {**item.changes, **{k: v for k, v in data.items() if before[k] != v}}
    else:
        item.archived = body.archived
    item.baseline = before
    item.version += 1
    item.updated_by = user.id
    await db.flush()
    return {'key': key}


@router.get('/hires/{candidate_id}')
async def hire_status(candidate_id: UUID, user=Depends(staff_access), db: AsyncSession = Depends(get_db)):
    if not can_view_hr_preview(user, 'recruitment'):
        raise HTTPException(403, 'Нет доступа к рекрутингу.')
    office = await db.scalar(select(RosterEdit.office).where(RosterEdit.candidate_id == candidate_id))
    return {'office': office}


@router.post('/{office}/documents')
async def save_with_documents(office: Office, request: Request, user=Depends(staff_access),
                              db: AsyncSession = Depends(get_db)):
    if not await staff_files.reader(user):
        raise HTTPException(403, 'Нет доступа к документам.')
    length = request.headers.get('content-length', '')
    if not length.isdecimal() or request.headers.get('transfer-encoding'):
        raise HTTPException(411, 'Не указан размер загрузки.')
    if int(length) > staff_files.BATCH_LIMIT:
        raise HTTPException(413, 'Загрузите файлы частями до 100 МБ.')
    async with request.form(max_fields=2) as form:
        uploads = form.getlist('files')
        if not uploads or any(not isinstance(f, UploadFile) or not f.size for f in uploads):
            raise HTTPException(422, 'Выберите непустые файлы.')
        if any(f.size > staff_files.FILE_LIMIT for f in uploads):
            raise HTTPException(413, 'Один файл может занимать до 25 МБ.')
        names = [staff_files.filename(f.filename) for f in uploads]
        key = form.get('key')
        try:
            body = (StaffChange if key else NewStaff).model_validate_json(form.get('data'))
        except (ValueError, TypeError):
            raise HTTPException(422, 'Проверьте поля сотрудника.') from None
        if key:
            if not isinstance(key, str) or body.archived is not None:
                raise HTTPException(422, 'Проверьте данные сотрудника.')
            if body.data is not None:
                saved = await edit(office, key, body, user, db)
            else:
                # Attachment only. Do not round-trip or validate legacy sheet
                # fields as edits, and do not invalidate a concurrent editor.
                item, row, _ = await locked_employee(office, key, body, db)
                if not item:
                    db.add(RosterEdit(key=key, office=office, changes={}, archived=False,
                                      baseline=fields(row), version=0, updated_by=user.id))
                    await db.flush()
                saved = {'key': key}
        else:
            saved = await create(office, body, user, db)
        # Same transaction as the roster edit. A failed upload cancels the entire change.
        for f, name in zip(uploads, names):
            db.add(await run_in_threadpool(staff_files.encrypt, saved['key'], name, await f.read(), user.id))
            await db.flush()
        return saved
