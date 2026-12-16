"""A single, verified Workspace sender. Read-only reply sync requires a separate consent."""
import base64
import hashlib
import json
import secrets
from email.policy import SMTP
from urllib.parse import urlencode
from uuid import UUID

import httpx
from cryptography.fernet import Fernet, InvalidToken
from fastapi import HTTPException
from sqlalchemy.dialects.postgresql import insert

from app.core.config import settings
from app.models.recruitment import Mailbox
from app.models.user import User
from app.services.page_access import is_access_manager

SENDER = 'hr@wallpanels.com'
READ = 'https://www.googleapis.com/auth/gmail.readonly'
SEND = 'https://www.googleapis.com/auth/gmail.send'
TOKEN = 'https://oauth2.googleapis.com/token'
INFO = 'https://openidconnect.googleapis.com/v1/userinfo'
OUTBOX = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'
PREFIX = 'google:v1:'
TTL = 600


def configured():
    return bool(settings.HR_GOOGLE_CLIENT_ID and settings.HR_GOOGLE_CLIENT_SECRET
                and settings.HR_GOOGLE_REDIRECT_URI.startswith('https://'))


def _cipher(purpose):
    digest = hashlib.sha256(f'estimate:gmail:{purpose}:v1:{settings.SECRET_KEY}'.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _digest(value):
    return base64.urlsafe_b64encode(hashlib.sha256(value.encode()).digest()).decode().rstrip('=')


def _pack(refresh):
    return PREFIX + _cipher('refresh').encrypt(refresh.encode()).decode()


def refresh_token(box):
    if not box or not box.credential.startswith(PREFIX):
        return None
    try:
        return _cipher('refresh').decrypt(box.credential[len(PREFIX):].encode()).decode()
    except InvalidToken:
        return None


async def start(db, user, inbox=False):
    if not configured():
        raise HTTPException(409, 'Клиент Google ещё не настроен.')
    state = secrets.token_urlsafe(32)
    verifier = secrets.token_urlsafe(48)
    payload = json.dumps({'digest': _digest(state), 'verifier': verifier,
                          'inbox':inbox, 'owner': str(user.id), 'version': user.token_version})
    pending = _cipher('request').encrypt(payload.encode()).decode()
    # Replacing a request never overwrites a working mailbox. Only the latest link is valid.
    await db.execute(insert(Mailbox).values(sender=SENDER, credential='', google_pending=pending)
                     .on_conflict_do_update(index_elements=[Mailbox.sender], set_={'google_pending': pending}))
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + urlencode({
        'client_id': settings.HR_GOOGLE_CLIENT_ID, 'redirect_uri': settings.HR_GOOGLE_REDIRECT_URI,
        'response_type': 'code', 'scope': f'openid email {SEND}' + (' '+READ if inbox else ''), 'access_type': 'offline',
        'login_hint': SENDER, 'prompt': 'consent', 'state': state,
        'code_challenge': _digest(verifier), 'code_challenge_method': 'S256',
    })


def _client():
    return httpx.AsyncClient(timeout=12, trust_env=False, follow_redirects=False)


async def _token(client, **data):
    return await client.post(TOKEN, data={**data, 'client_id': settings.HR_GOOGLE_CLIENT_ID,
                                         'client_secret': settings.HR_GOOGLE_CLIENT_SECRET})


async def finish(db, state, code):
    if not configured() or not state or len(state) > 128 or len(code) > 4096:
        return 'expired'
    box = await db.get(Mailbox, SENDER, with_for_update=True)
    if not box or not box.google_pending:
        return 'expired'
    try:
        data = json.loads(_cipher('request').decrypt(box.google_pending.encode(), ttl=TTL))
    except InvalidToken:
        return 'expired'
    if not secrets.compare_digest(_digest(state), data['digest']):
        return 'expired'
    box.google_pending = None
    if not code:
        return 'cancelled'
    owner = await db.get(User, UUID(data['owner']))
    if (not owner or owner.deleted_at or not is_access_manager(owner)
            or owner.token_version != data['version']):
        return 'expired'
    try:
        async with _client() as client:
            response = await _token(client, code=code, code_verifier=data['verifier'],
                                    redirect_uri=settings.HR_GOOGLE_REDIRECT_URI, grant_type='authorization_code')
            if response.status_code != 200:
                return 'failed'
            tokens = response.json()
            if SEND not in tokens.get('scope', '').split():
                return 'permission'
            if not tokens.get('refresh_token') or not tokens.get('access_token'):
                return 'failed'
            identity = await client.get(INFO, headers={'Authorization': 'Bearer ' + tokens['access_token']})
            if identity.status_code != 200:
                return 'failed'
            profile = identity.json()
            if profile.get('email_verified') is not True or profile.get('email', '').casefold() != SENDER:
                return 'wrong'
            if data.get('inbox') and READ not in tokens.get('scope','').split():
                return 'permission'
            box.can_read = bool(data.get('inbox'))
            box.credential = _pack(tokens['refresh_token'])
            return 'connected'
    except (httpx.HTTPError, ValueError, TypeError, AttributeError):
        return 'failed'


class Reconnect(Exception):
    pass


class Rejected(Exception):
    pass


async def deliver(refresh, message):
    async with _client() as client:
        try:
            response = await _token(client, refresh_token=refresh, grant_type='refresh_token')
            if response.status_code == 400 and response.json().get('error') == 'invalid_grant':
                raise Reconnect
            if response.status_code != 200 or not (access := response.json().get('access_token')):
                raise Rejected
        except (httpx.HTTPError, ValueError, AttributeError) as exc:
            # The message has not crossed the Gmail API boundary yet.
            raise Rejected from exc
        raw = base64.urlsafe_b64encode(message.as_bytes(policy=SMTP)).decode()
        response = await client.post(OUTBOX, json={'raw': raw}, headers={'Authorization': 'Bearer ' + access})
        if response.status_code == 401:
            raise Reconnect
        if 400 <= response.status_code < 500 and response.status_code != 408:
            raise Rejected
        if response.status_code != 200 or not response.json().get('id'):
            raise ValueError('Delivery unconfirmed')
        return response.json().get('threadId')
