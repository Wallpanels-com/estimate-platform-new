"""Read-only HR pilot. Every section has its own access boundary."""
import json
from pathlib import Path
from urllib.parse import quote
from uuid import UUID
from typing import Literal

from cryptography.exceptions import InvalidTag

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from app.services import hr_roster_google as roster, hr_avatars, miami_documents, staff_files
from app.models.staff_ops import StaffFile
from sqlalchemy.orm import undefer

from app.api.deps import get_current_user
from app.core.config import settings
from app.services.hr_preview import SECTIONS, export_filename, export_section, section_options
from app.services.staff_ops import active_rows, project_section, saved_edits
from app.services.page_access import can_view_hr_preview, is_access_manager, require_manager
from app.services.hr_documents import attach_documents, save_index
from app.models.user import User
from app.core.database import get_db
from sqlalchemy import select

router = APIRouter(prefix='/hr-preview', tags=['HR preview'])


def snapshot_path():
    return getattr(settings, 'HR_PREVIEW_SNAPSHOT_PATH', '') or str(Path(settings.STORAGE_PATH) / 'hr-preview' / 'snapshot.json')


def authorize(user, section):
    if section not in SECTIONS:
        raise HTTPException(404, 'HR section not found.')
    if not can_view_hr_preview(user, section):
        raise HTTPException(403, 'You do not have access to this HR section.')


async def roster_changes(request, section):
    db = getattr(request.state, 'estimate_session', None)
    if db is not None and section in ('employees', 'overview', 'analytics'):
        return await saved_edits(db, 'main')
    return ()


@router.get('/export/{section}')
async def export(request: Request, section: str, user=Depends(get_current_user), columns: str | None = None, options: bool = False):
    authorize(user, section)
    payload = await run_in_threadpool(project_section, snapshot_path(), section, await roster_changes(request, section))
    if section == 'employees':
        payload['rows'] = active_rows(payload['rows'])
    payload = restrict_overview(payload, grants(user))
    if options:
        return section_options(payload)
    try:
        content = await run_in_threadpool(export_section, payload, columns)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None
    return Response(content, media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    headers={'Content-Disposition': export_filename(section), 'Cache-Control': 'private, no-store',
                             'X-Content-Type-Options': 'nosniff'})


def grants(user):
    return {s for s in ('employees', 'leave', 'recruitment') if can_view_hr_preview(user, s)}


def restrict_overview(payload, access):
    # The overview spreadsheet includes raw absence rows and recruitment
    # sources. Apply the same section boundaries to JSON and the XLSX export.
    if payload['section'] != 'overview' or access is None:
        return payload
    from app.services.hr_preview_sources import EMPLOYEES_ID, VACATIONS_ID
    def source_visible(sid):
        if sid == EMPLOYEES_ID:
            return 'employees' in access
        return ('leave' if sid == VACATIONS_ID else 'recruitment') in access

    rows = [r for r in payload['rows'] if r.get('kind') == 'department'
            or source_visible(r.get('source_id'))]
    if 'employees' not in access:
        rows = [{key: r.get(key) for key in ('kind', 'name', 'count', 'detail', 'id')}
                if r.get('kind') == 'department' else r for r in rows]
    return {**payload, 'rows': rows,
            'sources': [s for s in payload['sources'] if source_visible(s['id'])],
            'metrics': [m for m in payload['metrics']
                        if ('отсутств' not in m['label'].lower() or 'leave' in access)
                        and ('подбор' not in m['label'].lower() or 'recruitment' in access)]}


@router.post('/documents/index')
async def import_index(request: Request, user=Depends(get_current_user), db=Depends(get_db)):
    require_manager(user)
    authorize(user, 'documents')
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 1024 * 1024:
            raise HTTPException(413, 'Слишком большой список документов.')
        body.extend(chunk)
    try:
        data = json.loads(body)
    except ValueError:
        raise HTTPException(422, 'Неверный формат списка.') from None
    if not isinstance(data, dict) or not isinstance(data.get('reader'), str):
        raise HTTPException(422, 'Укажите логин HR.')
    reader = await db.scalar(select(User).where(User.email == data['reader'].strip().lower(),
                                                User.is_active.is_(True), User.deleted_at.is_(None)))
    if not reader:
        raise HTTPException(404, 'Аккаунт HR не найден.')
    result = await run_in_threadpool(save_index, snapshot_path(), data.get('folders'), reader.id)
    return {**result, 'has_access': can_view_hr_preview(reader, 'documents')}


def section_response(path, section, include_photos, access=None, edits=(), viewer_id=None, owner=False, documents=None, show_sync=False):
    # get_section already selects and sanitizes JSON primitives. Encode here,
    # outside the event loop, avoiding a second traversal of large registers.
    payload = project_section(path, section, edits)
    if section == 'documents' and viewer_id:
        payload = attach_documents(payload, viewer_id, owner)
        if documents is not None:
            payload = staff_files.project_documents(payload, path, *documents)
    if section == 'employees' and show_sync:
        payload['roster_sync'] = roster.status(path, payload['sources'])
    if section == 'employees' and include_photos and payload.get('rows'):
        portraits = hr_avatars.cached_portraits(payload['rows'])
        missing = hr_avatars.cached_missing(payload['rows'])
        if portraits:
            payload['portraits'] = portraits
        if missing:
            payload['missing_portraits'] = missing
    return JSONResponse(restrict_overview(payload, access), headers={'Cache-Control': 'private, no-store'})


@router.post('/employees/connect')
async def connect_employees(user=Depends(get_current_user)):
    authorize(user, 'employees')
    url = await run_in_threadpool(roster.start, user)
    return JSONResponse({'url': url}, headers={'Cache-Control': 'private, no-store'})


@router.get('/{section}')
async def read_section(request: Request, section: str, user=Depends(get_current_user),
                       office: Literal['main', 'miami'] = 'main'):
    authorize(user, section)
    documents = None
    db = getattr(request.state, 'estimate_session', None)
    if section == 'documents' and db is not None and await staff_files.reader(user):
        documents = await staff_files.directory(db, office)
    if office == 'miami':
        if section != 'documents' or documents is None:
            raise HTTPException(403, 'Нет доступа к документам Майами.')
        payload = await run_in_threadpool(miami_documents.project, Path(snapshot_path()).parent, *documents)
        return JSONResponse(payload, headers={'Cache-Control': 'private, no-store'})
    return await run_in_threadpool(section_response, snapshot_path(), section,
                                   section == 'employees', grants(user), await roster_changes(request, section),
                                   user.id, is_access_manager(user) or documents is not None, documents,
                                   section == 'employees' and roster.operator(user))


@router.get('/documents/files/{ident}')
async def staff_document(ident: UUID, preview: bool = False, user=Depends(get_current_user), db=Depends(get_db)):
    if not await staff_files.reader(user):
        raise HTTPException(403, 'Нет доступа к документам.')
    file = await db.scalar(select(StaffFile).options(undefer(StaffFile.ciphertext)).where(StaffFile.id == ident))
    if file is None:
        raise HTTPException(404, 'Файл не найден.')
    try:
        data = await run_in_threadpool(staff_files.decrypt, file)
    except InvalidTag:
        raise HTTPException(503, 'Файл временно недоступен.') from None
    mime = 'application/octet-stream'
    if preview:
        data, mime = await run_in_threadpool(staff_files.preview_content, data, file.name)
    return Response(data, media_type=mime, headers={
        'Content-Disposition': "attachment; filename*=UTF-8''" + quote(file.name, safe=''),
        'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
    })
