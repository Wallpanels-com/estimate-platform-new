"""Read-only HR pilot. Every section has its own access boundary."""
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Response
from starlette.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from app.services import hr_avatars

from app.api.deps import get_current_user
from app.core.config import settings
from app.services.hr_preview import SECTIONS, export_filename, export_section, get_section
from app.services.page_access import can_view_hr_preview, can_view_hr_design

router = APIRouter(prefix='/hr-preview', tags=['HR preview'])


def snapshot_path():
    return getattr(settings, 'HR_PREVIEW_SNAPSHOT_PATH', '') or str(Path(settings.STORAGE_PATH) / 'hr-preview' / 'snapshot.json')


def authorize(user, section):
    if section not in SECTIONS:
        raise HTTPException(404, 'HR section not found.')
    if not can_view_hr_preview(user, section):
        raise HTTPException(403, 'You do not have access to this HR section.')


@router.get('/export/{section}')
async def export(section: str, user=Depends(get_current_user)):
    authorize(user, section)
    payload = await run_in_threadpool(get_section, snapshot_path(), section)
    try:
        content = await run_in_threadpool(export_section, payload)
    except ValueError as exc:
        raise HTTPException(409, str(exc)) from None
    return Response(content, media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    headers={'Content-Disposition': export_filename(section), 'Cache-Control': 'private, no-store',
                             'X-Content-Type-Options': 'nosniff'})


def section_response(path, section, include_photos):
    # get_section already selects and sanitizes JSON primitives. Encode here,
    # outside the event loop, avoiding a second traversal of large registers.
    payload = get_section(path, section)
    if section == 'employees' and include_photos and payload.get('rows'):
        portraits = hr_avatars.cached_portraits(payload['rows'])
        missing = hr_avatars.cached_missing(payload['rows'])
        if portraits:
            payload['portraits'] = portraits
        if missing:
            payload['missing_portraits'] = missing
    return JSONResponse(payload, headers={'Cache-Control': 'private, no-store'})


@router.get('/{section}')
async def read_section(section: str, user=Depends(get_current_user)):
    authorize(user, section)
    return await run_in_threadpool(section_response, snapshot_path(), section,
                                   section == 'employees' and can_view_hr_design(user))
