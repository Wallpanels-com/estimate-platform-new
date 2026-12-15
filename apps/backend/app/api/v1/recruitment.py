"""Mail only to the selected candidate, always from the verified company account."""
import base64
import hashlib
import smtplib
import ssl
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import make_msgid
from uuid import UUID
from typing import Literal
import re

from cryptography.fernet import Fernet, InvalidToken
import httpx
from fastapi import APIRouter, Depends, HTTPException, Response, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from app.services import hr_gmail as gmail
from pydantic import BaseModel, ConfigDict, Field, SecretStr, EmailStr
from sqlalchemy import select, text
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.hr import Candidate, Vacancy
from app.models.recruitment import Mailbox, MailTemplate, Outgoing, CandidateMessage
from app.services.page_access import require_manager, is_access_manager
from app.services.hr_mail_format import MailBody
from app.services.hr_messages import check_shared, vacancy_letter, save_shared
from app.services.recruitment import LINK, VACANCY, health, wait_for_feed, feeds

router = APIRouter(prefix='/hr/recruitment', tags=['Recruitment'])
SENDER = gmail.SENDER


def cipher():
    key = hashlib.sha256(('estimate:mail:v1:' + settings.SECRET_KEY).encode()).digest()
    return Fernet(base64.urlsafe_b64encode(key))


async def password(db):
    if settings.HR_SMTP_PASSWORD:
        return settings.HR_SMTP_PASSWORD
    stored = await db.get(Mailbox, SENDER)
    if stored and not stored.credential.startswith(gmail.PREFIX):
        try:
            return cipher().decrypt(stored.credential.encode()).decode()
        except InvalidToken:
            return None


def transport(secret, message=None):
    with smtplib.SMTP_SSL(settings.HR_SMTP_HOST, 465, timeout=12, context=ssl.create_default_context()) as smtp:
        smtp.login(SENDER, secret)
        if message:
            smtp.send_message(message,from_addr=SENDER,to_addrs=[str(message['To'])])


class Account(BaseModel):
    secret: SecretStr


class Letter(MailBody):
    subject: str = Field(min_length=1,max_length=240,pattern=r'^[^\r\n\x00]+$')


class TemplateChange(Letter):
    revision: int = Field(ge=0)


class Send(Letter):
    recipient: EmailStr
    version: int


@router.get('/feed')
async def feed(response:Response, after:str='', user=Depends(get_current_user), db=Depends(get_db)):
    response.headers['Cache-Control']='no-store'
    if after and settings.HR_PREVIEW_SYNC_ENABLED:
        # Don't hold an authenticated database connection while waiting for Google.
        await db.commit()
        await wait_for_feed(after)
    return {**health,'feeds':{key:dict(value) for key,value in feeds.items()},'url':LINK,'vacancy_id':VACANCY,'enabled':settings.HR_PREVIEW_SYNC_ENABLED}


def mailbox_state(box):
    linked = bool(gmail.refresh_token(box))
    return {'oauth_ready': gmail.configured(), 'google_connected': linked,
            'connection_id': hashlib.sha256(box.credential.encode()).hexdigest()[:20] if linked else None}


@router.get('/google')
async def google_status(response: Response, user=Depends(get_current_user), db=Depends(get_db)):
    require_manager(user)
    response.headers['Cache-Control'] = 'no-store'
    return mailbox_state(await db.get(Mailbox, SENDER))


@router.post('/google')
async def google_start(response: Response, user=Depends(get_current_user), db=Depends(get_db)):
    require_manager(user)
    response.headers['Cache-Control'] = 'no-store'
    url = await gmail.start(db, user)
    await db.commit()
    return {'url': url, 'ttl': gmail.TTL}


_GOOGLE_RESULTS = {
    'connected': 'Почта hr@wallpanels.com подключена. Вернитесь в Estimate.',
    'expired': 'Ссылка устарела. Начните подключение заново в Estimate.',
    'wrong': 'Выберите hr@wallpanels.com. Другой адрес подключить нельзя.',
    'cancelled': 'Подключение отменено. Почта не изменена.',
    'permission': 'Нужно разрешить отправку писем. Повторите подключение в Estimate.',
    'failed': 'Подключить почту не удалось. Повторите подключение в Estimate.',
}
_PRIVATE = {'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}


@router.get('/google/callback', include_in_schema=False)
async def google_callback(request: Request, db=Depends(get_db)):
    # One-time, server-held PKCE grant. The HR browser can differ from the owner's.
    params = request.query_params
    request.scope['query_string'] = b''
    result = await gmail.finish(db, params.get('state', ''), '' if 'error' in params else params.get('code', ''))
    await db.commit()
    return RedirectResponse('/api/v1/hr/recruitment/google/result/' + result, 303, headers=_PRIVATE)


@router.get('/google/result/{result}', include_in_schema=False)
async def google_result(result: str):
    message = _GOOGLE_RESULTS.get(result, _GOOGLE_RESULTS['failed'])
    return HTMLResponse(f"""<!doctype html><html lang="ru"><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <title>Estimate · Gmail</title><style>body{{font:17px/1.5 system-ui;color:#233c32;
        max-width:460px;margin:18vh auto;padding:24px}}h1{{font-size:24px}}</style>
        <h1>Estimate · Gmail</h1><p>{message}</p></html>""", headers={
            **_PRIVATE, 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"})


@router.post('/account')
async def connect(data: Account, user=Depends(get_current_user), db=Depends(get_db)):
    require_manager(user)
    if settings.HR_SMTP_PASSWORD or gmail.refresh_token(await db.get(Mailbox, SENDER)):
        raise HTTPException(409,'Почта настроена на сервере.')
    secret = data.secret.get_secret_value().strip()
    if settings.HR_SMTP_HOST == 'smtp.gmail.com':
        secret = secret.replace(' ','')
        if len(secret)!=16:
            raise HTTPException(422,'Введите 16 символов пароля приложения Google.')
    if not 8 <= len(secret) <= 256:
        raise HTTPException(422,'Введите пароль приложения.')
    try:
        await run_in_threadpool(transport,secret)
    except smtplib.SMTPAuthenticationError:
        raise HTTPException(422,'Google отклонил пароль приложения. Проверьте аккаунт hr@wallpanels.com.') from None
    except (OSError,UnicodeError,ValueError):
        raise HTTPException(422,'Почтовый сервер не подтвердил подключение. Проверьте пароль приложения и доступ SMTP.') from None
    await db.merge(Mailbox(sender=SENDER,credential=cipher().encrypt(secret.encode()).decode()))
    return {'connected':True}


@router.get('/mail/{ident}')
async def messages(ident:UUID,response:Response,user=Depends(get_current_user),db=Depends(get_db)):
    response.headers['Cache-Control']='private, no-store'
    c=await db.get(Candidate,ident)
    if not c:
        raise HTTPException(404,'Кандидат не найден.')
    template=await db.get(MailTemplate,c.vacancy_id)
    draft=await db.get(CandidateMessage, ident)
    personal=draft and draft.template_revision == (template.revision if template else 0)
    items=await db.scalars(select(Outgoing).where(Outgoing.candidate_id==ident).order_by(Outgoing.created_at.desc()))
    status = mailbox_state(await db.get(Mailbox, SENDER))
    return {'sender':SENDER,'connected':status['google_connected'] or bool(await password(db)),
            'google_connected':status['google_connected'], 'oauth_ready':status['oauth_ready'], 'host':settings.HR_SMTP_HOST,
            'can_reconnect':is_access_manager(user) and not settings.HR_SMTP_PASSWORD,
            'template':vacancy_letter(c.vacancy_id,template),
            'personal':draft.body if personal else None,
            'personal_format':draft.formatting if personal else None,
            'template_format':template.formatting if template else None,
            'draft_revision':draft.revision if draft else 0,
            'items':[{k:getattr(row,k) for k in ('id','actor','subject','body','formatting','created_at','state','recipient')} for row in items]}


@router.post('/template/{vid}')
async def save_template(vid:UUID, data:TemplateChange, user=Depends(get_current_user),db=Depends(get_db)):
    if not await db.get(Vacancy,vid,with_for_update=True):
        raise HTTPException(404,'Вакансия не найдена.')
    return await save_shared(db, vid, data.revision, data.body, data.subject, data.stored_format())


class MessageChange(MailBody):
    revision: int = Field(ge=0)
    template_revision: int = Field(ge=0)
    scope: Literal['candidate', 'vacancy']


@router.get('/message/{ident}')
async def read_message(ident: UUID, response: Response, user=Depends(get_current_user), db=Depends(get_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    row = (await db.execute(select(Candidate.vacancy_id, MailTemplate, CandidateMessage)
                            .outerjoin(MailTemplate, MailTemplate.vacancy_id == Candidate.vacancy_id)
                            .outerjoin(CandidateMessage, CandidateMessage.candidate_id == Candidate.id)
                            .where(Candidate.id == ident))).one_or_none()
    if not row:
        raise HTTPException(404, 'Кандидат не найден.')
    vid, template, draft = row
    shared = vacancy_letter(vid, template)
    version = shared['revision'] if shared else 0
    personal = bool(draft and draft.template_revision == version)
    return {'template_revision': version, 'revision': draft.revision if draft else 0,
            'personal': personal, 'body': draft.body if personal else (shared['body'] if shared else '')}


@router.patch('/message/{ident}')
async def write_message(ident: UUID, data: MessageChange, user=Depends(get_current_user), db=Depends(get_db)):
    vid = await db.scalar(select(Candidate.vacancy_id).where(Candidate.id == ident))
    if not vid or not await db.get(Vacancy, vid, with_for_update=True):
        raise HTTPException(404, 'Кандидат не найден.')
    draft = await db.get(CandidateMessage, ident)
    if (draft.revision if draft else 0) != data.revision:
        raise HTTPException(409, 'Сообщение изменилось. Откройте карточку заново.')
    check_shared(data.body)
    if data.scope == 'vacancy':
        await save_shared(db, vid, data.template_revision, data.body, formatting=data.stored_format())
    else:
        shared = await db.get(MailTemplate, vid)
        if data.template_revision != (shared.revision if shared else 0):
            raise HTTPException(409, 'Шаблон изменился. Откройте карточку заново.')
        await db.merge(CandidateMessage(candidate_id=ident, body=data.body, formatting=data.stored_format(),
                                        template_revision=data.template_revision, revision=data.revision + 1))
        await db.flush()
    return await read_message(ident, Response(), user, db)


@router.post('/mail/{ident}')
async def send(ident:UUID, data:Send, user=Depends(get_current_user),db=Depends(get_db)):
    c=await db.get(Candidate,ident,with_for_update=True)
    if not c:
        raise HTTPException(404,'Кандидат не найден.')
    if c.email.strip().casefold()!=data.recipient.casefold() or c.version!=data.version:
        raise HTTPException(409,'Карточка изменилась. Проверьте получателя.')
    # Never send another candidate's invite or a private reviewer link.
    links = re.findall(r'/interview#([^\s]+)',data.body + ' ' + data.subject)
    if links:
        from app.models.interview import Interview
        from app.api.v1.interviews import token
        record = await db.get(Interview, ident)
        if not record or links != [token(record,'invite')]:
            raise HTTPException(409,'Проверьте ссылку на интервью в карточке кандидата.')
    mailbox = await db.get(Mailbox, SENDER)
    refresh = gmail.refresh_token(mailbox)
    secret = None if refresh else await password(db)
    if not refresh and not secret:
        raise HTTPException(409,'Сначала подключите почту.')
    digest=hashlib.sha256('\0'.join([str(ident),data.recipient.casefold(),' '.join(data.body.split())]).encode()).hexdigest()
    item=await db.scalar(select(Outgoing).where(Outgoing.digest==digest))
    if item and item.state!='failed':
        raise HTTPException(409,'Это письмо уже отправлено или ожидает подтверждения. Проверьте историю.')
    # Serialize a small per-sender burst limit across workers.
    await db.execute(text('SELECT pg_advisory_xact_lock(5200405)'))
    if await db.scalar(text("SELECT count(*) FROM hr_outgoing WHERE created_at > now() - interval '1 minute'"))>=15:
        raise HTTPException(429,'Повторите через минуту.')
    if not item:
        item=Outgoing(digest=digest,candidate_id=ident,recipient=data.recipient)
        db.add(item)
    item.actor=user.name or user.email
    item.created_at=datetime.now(timezone.utc)
    item.state='sending'
    item.subject=data.subject
    item.body=data.body
    item.formatting=data.stored_format()
    msg=EmailMessage()
    msg['From']=SENDER
    msg['To']=data.recipient
    msg['Subject']=data.subject
    msg['Message-ID']=make_msgid(domain='wallpanels.com')
    data.attach_to(msg)
    # Persist the unique reservation before sending via either transport.
    await db.commit()
    try:
        if refresh:
            await gmail.deliver(refresh, msg)
        else:
            await run_in_threadpool(transport,secret,msg)
        item.state='sent'
    except gmail.Reconnect:
        from sqlalchemy import update
        await db.execute(update(Mailbox).where(Mailbox.sender == SENDER, Mailbox.credential == mailbox.credential)
                         .values(credential=''))
        item.state = 'failed'
        await db.commit()
        raise HTTPException(409, 'Google отклонил доступ. Администратору нужно переподключить Gmail.') from None
    except (gmail.Rejected,smtplib.SMTPAuthenticationError,smtplib.SMTPRecipientsRefused,
            smtplib.SMTPSenderRefused,smtplib.SMTPDataError,ConnectionRefusedError):
        item.state='failed'
    except (httpx.HTTPError,OSError,ValueError,AttributeError):
        item.state='unknown'
    await db.commit()
    if item.state!='sent':
        raise HTTPException(502,'Письмо не принято сервером.' if item.state=='failed' else 'Проверьте «Отправленные» в почте перед повторной отправкой.')
    return {'id':item.id,'state':'sent'}


async def check_mail_transport():
    """Diagnose outbound SMTP on deployment without logging in or sending email."""
    import logging
    import asyncio
    logger = logging.getLogger('uvicorn.error')
    def probe():
        with smtplib.SMTP_SSL(settings.HR_SMTP_HOST,465,timeout=8,context=ssl.create_default_context()) as smtp:
            return smtp.noop()[0] == 250
    try:
        ready = await asyncio.to_thread(probe)
    except OSError:
        ready = False
    logger.info('Recruitment SMTP TLS reachable: %s', ready)
