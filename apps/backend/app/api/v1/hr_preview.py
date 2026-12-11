"""Read-only HR pilot. Every section has its own access boundary."""
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Response
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.core.config import settings
from app.services.hr_preview import SECTIONS, export_filename, export_section, get_section
from app.services.page_access import can_view_hr_preview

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


@router.get('/{section}')
async def read_section(section: str, response: Response, user=Depends(get_current_user)):
    authorize(user, section)
    response.headers['Cache-Control'] = 'private, no-store'
    return await run_in_threadpool(get_section, snapshot_path(), section)
