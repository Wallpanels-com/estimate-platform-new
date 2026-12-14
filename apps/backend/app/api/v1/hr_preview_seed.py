"""Owner-only initial provisioning and subsequent private Drive reads."""
import json

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StrictBool
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.api.v1.hr_preview import snapshot_path
from app.core.config import settings
from app.services.hr_preview_seed import MAX_UPLOAD_BYTES, SeedError, provision_seed
from app.services.hr_preview_refresh import CONNECTOR_LIMIT, SECTION_GROUPS, refresh_private, request_check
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
    return await upload(request, response, MAX_UPLOAD_BYTES, provision_seed)


def authorize_private_sync(user):
    if not can_use_owner_preview(user) or getattr(user, 'deleted_at', None):
        raise HTTPException(403, 'Only the platform owner can refresh private HR sources.')
    if not settings.HR_PREVIEW_SYNC_ENABLED or settings.HR_PREVIEW_TEAM_ENABLED:
        raise HTTPException(404, 'Private HR updates are disabled.')


class SourceCheck(BaseModel):
    model_config = ConfigDict(extra='forbid')
    section: str = Field(max_length=32)
    check_only: StrictBool = Field(default=False, alias='checkOnly')


@router.post('/hr-preview-check')
async def check(command: SourceCheck, response: Response, user=Depends(get_current_user)):
    authorize_private_sync(user)
    if command.section not in SECTION_GROUPS:
        raise HTTPException(422, 'Unknown HR section.')
    response.headers['Cache-Control'] = 'private, no-store'
    try:
        return await run_in_threadpool(request_check, snapshot_path(), command.section, command.check_only)
    except (SeedError, OSError):
        raise HTTPException(503, 'HR sync is unavailable.') from None


@router.post('/hr-preview-connector')
async def connector(request: Request, response: Response, user=Depends(get_current_user)):
    authorize_private_sync(user)
    return await upload(request, response, CONNECTOR_LIMIT, refresh_private)


async def upload(request, response, max_bytes, persist):
    if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/json':
        raise HTTPException(415, 'Use an application/json seed bundle.')
    length = request.headers.get('content-length')
    if length:
        try:
            size = int(length)
        except ValueError:
            raise HTTPException(400, 'Invalid content length.') from None
        if size < 0 or size > max_bytes:
            raise HTTPException(413, 'HR seed bundle exceeds the upload limit.')
    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > max_bytes:
            raise HTTPException(413, 'HR seed bundle exceeds the upload limit.')
        body.extend(chunk)
    try:
        bundle = json.loads(body, object_pairs_hook=reject_duplicate_keys,
                            parse_constant=lambda _: (_ for _ in ()).throw(ValueError('invalid JSON number')))
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise HTTPException(422, 'Invalid HR seed JSON. No data was written.') from None
    try:
        result = await run_in_threadpool(persist, snapshot_path(), bundle)
    except SeedError as exc:
        raise HTTPException(exc.status, str(exc)) from None
    except (OSError, TypeError, ValueError, KeyError, OverflowError, RecursionError):
        raise HTTPException(422, 'HR seed provisioning failed; check the bundle and server configuration.') from None
    response.headers['Cache-Control'] = 'private, no-store'
    return result
