"""Owner-only, disabled-by-default local provisioning; no upstream writes."""
import json

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.api.v1.hr_preview import snapshot_path
from app.core.config import settings
from app.services.hr_preview_seed import MAX_UPLOAD_BYTES, SeedError, provision_seed
from app.services.page_access import can_use_owner_preview

router = APIRouter(prefix='/operations', tags=['HR preview provisioning'])


def reject_duplicate_keys(pairs):
    value = {}
    for key, item in pairs:
        if key in value:
            raise ValueError('duplicate JSON key')
        value[key] = item
    return value


@router.post('/hr-preview-seed', status_code=201)
async def seed(request: Request, response: Response, user=Depends(get_current_user)):
    if not can_use_owner_preview(user) or getattr(user, 'deleted_at', None):
        raise HTTPException(403, 'Only the platform owner can provision HR data.')
    if not settings.HR_PREVIEW_SEED_ENABLED:
        raise HTTPException(404, 'HR seed provisioning is disabled.')
    if settings.HR_PREVIEW_SYNC_ENABLED:
        raise HTTPException(409, 'Stop HR synchronization before initial provisioning.')
    if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/json':
        raise HTTPException(415, 'Use an application/json seed bundle.')
    length = request.headers.get('content-length')
    if length:
        try:
            size = int(length)
        except ValueError:
            raise HTTPException(400, 'Invalid content length.') from None
        if size < 0 or size > MAX_UPLOAD_BYTES:
            raise HTTPException(413, 'HR seed bundle exceeds the upload limit.')
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, 'HR seed bundle exceeds the upload limit.')
        body.extend(chunk)
    try:
        bundle = json.loads(body, object_pairs_hook=reject_duplicate_keys,
                            parse_constant=lambda _: (_ for _ in ()).throw(ValueError('invalid JSON number')))
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise HTTPException(422, 'Invalid HR seed JSON. No data was written.') from None
    try:
        result = await run_in_threadpool(provision_seed, snapshot_path(), bundle)
    except SeedError as exc:
        raise HTTPException(exc.status, str(exc)) from None
    except (OSError, TypeError, ValueError, KeyError, OverflowError, RecursionError):
        raise HTTPException(422, 'HR seed provisioning failed; check the bundle and server configuration.') from None
    response.headers['Cache-Control'] = 'private, no-store'
    return result
