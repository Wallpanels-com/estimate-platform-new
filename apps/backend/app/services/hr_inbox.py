"""Retain only replies to a known outbound message from its original recipient."""
import asyncio
import base64
import logging
import re
from datetime import datetime, timezone
from email.utils import getaddresses
from html.parser import HTMLParser
from urllib.parse import quote

import httpx
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert

from app.core.database import AsyncSessionLocal
from app.models.recruitment import Incoming, Mailbox, Outgoing
from app.services import hr_gmail as gmail

BASE = 'https://gmail.googleapis.com/gmail/v1/users/me/'
LIMIT = 20 * 1024 * 1024


class TextOnly(HTMLParser):
    def __init__(self):
        super().__init__()
        self.parts = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ('script','style','head'):
            self.skip += 1
        if tag in ('br','p','div','tr','li'):
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if tag in ('script','style','head'):
            self.skip = max(0,self.skip-1)

    def handle_data(self, data):
        if not self.skip:
            self.parts.append(data)


def decode(value):
    return base64.urlsafe_b64decode(value+'='*(-len(value)%4))


def parse_parts(payload):
    plain, html, files = [], [], []
    stack = [payload]
    while stack:
        part = stack.pop()
        body = part.get('body') or {}
        name = part.get('filename')
        if name:
            if body.get('attachmentId'):
                files.append({'name':re.sub(r'[\x00-\x1f/\\]','_',name)[:180],
                              'key':body['attachmentId'],'size':int(body.get('size',0))})
            continue
        stack.extend(reversed(part.get('parts',[])))
        data = body.get('data','')
        if part.get('mimeType') in ('text/plain','text/html') and data:
            dest = plain if part['mimeType']=='text/plain' else html
            dest.append(decode(data[:400000]).decode('utf8','replace'))
    if not plain and html:
        parser = TextOnly()
        parser.feed('\n'.join(html))
        plain = [''.join(parser.parts)]
    return '\n'.join(plain).replace('\x00','').strip()[:80000], files[:40]


def headers(message):
    return {h['name'].lower():h['value'] for h in message['payload'].get('headers',[])}


def addresses(header):
    return [a.casefold() for _,a in getaddresses([header])]


def match(message, outbound, thread=()):
    if set(message.get('labelIds',())) & {'SENT','DRAFT','SPAM','TRASH'}:
        return None
    h = headers(message)
    refs = set(re.findall(r'<[^<>\s]+>', h.get('in-reply-to','')+' '+h.get('references','')))
    if not refs:
        return None
    who = addresses(h.get('from',''))
    possible = [x for x in outbound if who==[x.recipient.casefold()] and
                x.created_at.timestamp() <= int(message['internalDate'])/1000]
    hits = {x.candidate_id for x in possible if x.message_id in refs and
            (not x.thread_id or x.thread_id==message['threadId'])}
    # Pre-upgrade outgoing mail had no stored Gmail IDs. Require the actual
    # referenced SENT envelope, same address, exact subject and a close timestamp.
    for sent in thread:
        if 'SENT' not in sent.get('labelIds',[]) or sent['threadId']!=message['threadId']:
            continue
        meta = headers(sent)
        if (meta.get('message-id') not in refs or addresses(meta.get('from',''))!=[gmail.SENDER]
                or addresses(meta.get('to',''))!=who):
            continue
        hits.update(x.candidate_id for x in possible if not x.message_id and
                    x.subject==meta.get('subject') and
                    abs(x.created_at.timestamp()-int(sent['internalDate'])/1000)<90)
    return next(iter(hits)) if len(hits)==1 else None


async def token(client,box):
    refresh = gmail.refresh_token(box)
    if not refresh or not box.can_read:
        raise gmail.Reconnect
    result = await gmail._token(client,refresh_token=refresh,grant_type='refresh_token')
    result.raise_for_status()
    client.headers['Authorization']='Bearer '+result.json()['access_token']


async def get(client,path,**params):
    response = await client.get(BASE+path,params=params)
    response.raise_for_status()
    return response.json()


async def attachment(box, message, file):
    if not 0 <= file['size'] <= LIMIT:
        raise ValueError
    async with gmail._client() as client:
        await token(client,box)
        result = await get(client,'messages/'+quote(message.id,safe='')+'/attachments/'+quote(file['key'],safe=''))
        data = decode(result['data'])
        if len(data)!=file['size'] or len(data)>LIMIT:
            raise ValueError
        return data


async def fetch(client, db, sent, after):
    people = sorted({x.recipient.casefold() for x in sent if re.fullmatch(r'[\w.+-]+@[\w.-]+',x.recipient)})
    since = after or max(0,int(min(x.created_at for x in sent).timestamp())-120)
    for i in range(0,len(people),20):
        query = f'after:{since} -in:sent ' + '{'+' '.join('from:'+addr for addr in people[i:i+20])+'}'
        params = {'q':query,'maxResults':100}
        while True:
            page = await get(client,'messages',**params)
            for item in page.get('messages',[]):
                mid = item['id']
                if await db.get(Incoming,mid):
                    continue
                path = 'messages/'+mid
                meta = await get(client,path,format='metadata')
                target = match(meta,sent)
                if not target and any(not x.message_id and [x.recipient.casefold()]==addresses(
                        headers(meta).get('from','')) for x in sent):
                    thread = await get(client,'threads/'+meta['threadId'],format='metadata')
                    target = match(meta,sent,thread.get('messages',[]))
                if not target:
                    continue
                msg = await get(client,path,format='full')
                h = headers(msg)
                body,files = parse_parts(msg['payload'])
                await db.execute(insert(Incoming).values(id=mid,candidate_id=target,
                    sender=addresses(h['from'])[0],subject=h.get('subject','')[:1000].replace('\x00',''),
                    body=body,files=files,created_at=datetime.fromtimestamp(int(msg['internalDate'])/1000,timezone.utc)
                ).on_conflict_do_nothing())
            if not page.get('nextPageToken'):
                break
            params['pageToken']=page['nextPageToken']


async def watch():
    last = 0
    while True:
        try:
            now = int(datetime.now(timezone.utc).timestamp())
            async with AsyncSessionLocal.begin() as db:
                box = await db.get(Mailbox,gmail.SENDER)
                if box and box.can_read and await db.scalar(text('SELECT pg_try_advisory_xact_lock(5200419)')):
                    sent = list(await db.scalars(select(Outgoing).where(Outgoing.state=='sent')))
                    if sent:
                        async with gmail._client() as client:
                            await token(client,box)
                            await fetch(client,db,sent,last)
                else:
                    now = 120
            last = now-120
        except Exception as exc:
            logging.getLogger('uvicorn.error').warning('HR replies unavailable: %s',type(exc).__name__)
        await asyncio.sleep(60)
