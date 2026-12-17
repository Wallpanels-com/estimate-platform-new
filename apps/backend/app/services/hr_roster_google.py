"""Independent, read-only Google grant for the fixed employee register."""
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import secrets
from urllib.parse import urlencode
from uuid import UUID

from cryptography.fernet import InvalidToken
from fastapi import HTTPException
import httpx

from app.core.config import settings
from app.models.user import User
from app.services import hr_gmail as google
from app.services.hr_preview import _timestamp
from app.services.hr_preview_refresh import atomic_json, request_check
from app.services.hr_preview_sources import EMPLOYEES_ID
from app.services.page_access import can_view_hr_preview, is_hr_operator

SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly'
ENDPOINT = 'https://sheets.googleapis.com/v4/spreadsheets/' + EMPLOYEES_ID
FIELDS = ('sheets(properties(sheetId,title),data(startRow,startColumn,rowData(values('
          'formattedValue,effectiveValue,hyperlink,effectiveFormat(numberFormat(type,pattern))))))')
PREFIX = 'roster.'
LIMIT = 12 * 1024 * 1024


def private(name):
    return Path(settings.STORAGE_PATH) / 'hr-private' / f'roster-{name}.json'


def operator(user):
    return is_hr_operator(user) and can_view_hr_preview(user, 'employees')


def status(path, sources, *, request_refresh=True):
    source = next((s for s in sources if s.get('id') == EMPLOYEES_ID), {})
    last = _timestamp(source.get('last_success_at'))
    connected = private('grant').is_file()
    available = settings.HR_PREVIEW_SYNC_ENABLED and google.configured()
    now = datetime.now(timezone.utc)
    error = source.get('error_code')
    fresh = bool(settings.HR_PREVIEW_SYNC_ENABLED and last and not error and source.get('state') == 'ready'
                 and source.get('sync_mode') == 'automatic' and timedelta(0) <= now - last < timedelta(minutes=7))
    result = dict(connected=connected, available=available, last=last.isoformat() if last else None,
                  fresh=fresh, reason=error)
    if request_refresh and available and connected and Path(path).is_file() and error not in ('reconnect', 'rate_limit'):
        try:
            checked = Path(path).parent / 'employees.checked'
            if not checked.exists() or now.timestamp() - checked.stat().st_mtime >= 60:
                request_check(path, 'employees')
        except OSError:
            result.update(fresh=False, reason='network')
    return result


async def check_readiness(path):
    """Log deployment health without identities, file contents or a sync trigger."""
    import asyncio
    import logging
    from sqlalchemy import select
    from sqlalchemy.orm import load_only
    from starlette.concurrency import run_in_threadpool
    from app.core.database import AsyncSessionLocal
    from app.services.hr_preview import get_section
    from app.services.page_access import HR_PREVIEW_SECTIONS, can_use_hr_pilot, is_hr_recruiter
    from app.services.staff_files import reader, configured as uploads_configured

    def snapshot():
        return status(path, get_section(path, 'employees')['sources'], request_refresh=False)

    logger = logging.getLogger('uvicorn.error')
    try:
        async with asyncio.timeout(8):
            async with AsyncSessionLocal() as db:
                users = (await db.scalars(select(User).options(load_only(
                    User.id, User.email, User.studio_pilot, User.hr_recruiter, User.is_active, User.deleted_at, User.page_access
                )).where(User.is_active.is_(True), User.deleted_at.is_(None)))).all()
                hr_users = [u for u in users if can_use_hr_pilot(u)]
                eligible = sum(can_view_hr_preview(u, 'employees') and can_view_hr_preview(u, 'documents')
                               for u in hr_users)
                permitted = sum([await reader(u) for u in hr_users]) if uploads_configured() else 0
                logger.info('HR staff document access accounts=%d both_pages=%d uploads=%d',
                            len(hr_users), eligible, permitted)
                actor = next((u for u in users if is_hr_operator(u)), None)
                recruiter = next((u for u in users if is_hr_recruiter(u)), None)
                if recruiter:
                    recruiter_files = await reader(recruiter)
                    logger.info('Recruiter HR readiness pilot=%s matching_sections=%s files=%s roster_owner=%s uploads=%s',
                                can_use_hr_pilot(recruiter),
                                all(can_view_hr_preview(actor, s) == can_view_hr_preview(recruiter, s)
                                    for s in HR_PREVIEW_SECTIONS),
                                recruiter_files, operator(recruiter), recruiter_files and uploads_configured())
                else:
                    logger.info('Recruiter HR readiness unavailable')
                missing = [s for s in HR_PREVIEW_SECTIONS if not can_view_hr_preview(actor, s)]
                pilot = can_use_hr_pilot(actor)
                roster = operator(actor)
                files = bool(actor and await reader(actor))
            sync = await run_in_threadpool(snapshot)
            logger.info('HR readiness pilot=%s missing=%s roster=%s files=%s uploads=%s available=%s connected=%s fresh=%s last=%s reason=%s',
                        pilot, ','.join(missing) or 'none', roster, files, files and uploads_configured(), sync['available'], sync['connected'],
                        sync['fresh'], sync['last'], sync['reason'])
    except Exception as exc:
        logger.warning('HR readiness unavailable (%s)', type(exc).__name__)


def start(user):
    if not operator(user):
        raise HTTPException(403, 'Подключение доступно только HR.')
    if not (google.configured() and settings.HR_PREVIEW_SYNC_ENABLED):
        raise HTTPException(409, 'Синхронизация Google Sheets не настроена.')
    state = PREFIX + secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    identity = getattr(user, '_portal_profile', None)
    data = {'digest': google._digest(state), 'verifier': verifier,
            'sub': str(user.id), 'ver': user.token_version}
    if identity:
        data.update(portal_sub=identity['sub'], portal_version=identity['version'],
                    portal_module=identity.get('module'))
    atomic_json(private('request'), google._cipher('roster-request').encrypt(json.dumps(data).encode()).decode())
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + urlencode({
        'client_id': settings.HR_GOOGLE_CLIENT_ID, 'redirect_uri': settings.HR_GOOGLE_REDIRECT_URI,
        'scope': f'openid email {SCOPE}', 'response_type': 'code', 'access_type': 'offline',
        'login_hint': google.SENDER, 'prompt': 'consent', 'state': state,
        'code_challenge': google._digest(verifier), 'code_challenge_method': 'S256',
    })


async def finish(db, state, code):
    if not google.configured() or not settings.HR_PREVIEW_SYNC_ENABLED or len(state) > 128 or len(code) > 4096:
        return 'expired'
    try:
        pending = json.loads(private('request').read_text())
        data = json.loads(google._cipher('roster-request').decrypt(pending.encode(), ttl=google.TTL))
        if not secrets.compare_digest(data['digest'], google._digest(state)):
            return 'expired'
        private('request').unlink()
        if not code:
            return 'cancelled'
        if data.get('portal_sub'):
            from app.services.portal_identity import verify_identity
            user = await verify_identity(db, data)
        else:
            user = await db.get(User, UUID(data['sub']))
        if not user or user.token_version != data['ver'] or not operator(user):
            return 'expired'
    except (HTTPException, OSError, InvalidToken, ValueError, KeyError, AttributeError):
        return 'expired'
    try:
        async with google._client() as client:
            response = await google._token(client, code=code, code_verifier=data['verifier'],
                                           redirect_uri=settings.HR_GOOGLE_REDIRECT_URI, grant_type='authorization_code')
            response.raise_for_status()
            tokens = response.json()
            if SCOPE not in tokens.get('scope', '').split() or not tokens.get('refresh_token'):
                return 'permission'
            headers = {'Authorization': 'Bearer ' + tokens['access_token']}
            profile = (await client.get(google.INFO, headers=headers)).raise_for_status().json()
            if profile.get('email_verified') is not True or profile.get('email', '').casefold() != google.SENDER:
                return 'wrong'
            # Check the exact file before replacing any existing credential.
            check = await client.get(ENDPOINT, headers=headers, params={'fields': 'spreadsheetId'})
            if check.status_code == 403 and 'SERVICE_DISABLED' in check.text:
                return 'disabled'
            if check.status_code != 200 or check.json().get('spreadsheetId') != EMPLOYEES_ID:
                return 'access'
            atomic_json(private('grant'), google._cipher('roster-grant').encrypt(tokens['refresh_token'].encode()).decode())
            return 'connected'
    except (OSError, httpx.HTTPError, ValueError, TypeError, AttributeError, KeyError):
        return 'failed'


async def read():
    try:
        packed = json.loads(private('grant').read_text())
        refresh = google._cipher('roster-grant').decrypt(packed.encode()).decode()
    except (InvalidToken, OSError, ValueError, AttributeError):
        raise ValueError('reconnect') from None
    try:
        async with google._client() as client:
            response = await google._token(client, refresh_token=refresh, grant_type='refresh_token')
            if response.status_code in (400, 401):
                raise ValueError('reconnect')
            response.raise_for_status()
            headers = {'Authorization': 'Bearer ' + response.json()['access_token']}
            async with client.stream('GET', ENDPOINT, headers=headers, params={'fields': FIELDS}) as res:
                if res.status_code in (401, 403, 404, 429):
                    raise ValueError('http_' + str(res.status_code))
                res.raise_for_status()
                body = bytearray()
                async for block in res.aiter_bytes():
                    if len(body) + len(block) > LIMIT:
                        raise ValueError('source_too_large')
                    body.extend(block)
                return json.loads(body)['sheets']
    except httpx.HTTPError:
        raise ValueError('network') from None
