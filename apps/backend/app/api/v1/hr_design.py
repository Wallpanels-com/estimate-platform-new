"""Owner-only HR design trial, using the existing read-only HR snapshot."""
from fastapi import APIRouter, Depends, HTTPException, Response
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.api.v1.hr_preview import snapshot_path
from app.services.hr_preview import SECTIONS, export_filename, export_section, get_section
from app.services.page_access import can_view_hr_design
from app.services.hr_design_origins import SOURCE_ORIGINS

router = APIRouter(prefix='/hr-design', tags=['HR design trial'])


def authorize(user, section):
    if not can_view_hr_design(user):
        raise HTTPException(403, 'HR department 3 is not available for your account.')
    if section not in SECTIONS:
        raise HTTPException(404, 'HR section not found.')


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
    payload = await run_in_threadpool(get_section, snapshot_path(), section)
    for source in payload['sources']:
        origin = SOURCE_ORIGINS.get(source['id'])
        if origin:
            source['origin'] = dict(origin)
    return payload
