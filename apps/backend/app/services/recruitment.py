"""Read-only intake for one campaign and a one-time copy of historical applications."""
import asyncio
import csv
from datetime import datetime, timezone
import hashlib
import io
import logging
import uuid
from collections import defaultdict

import httpx
from sqlalchemy import select, text, insert

from app.core.database import AsyncSessionLocal
from app.models.hr import Candidate, Vacancy
from app.services.hr_import import prepare_rows, row_keys
from app.services.hr_scoring import qualification_score

SHEET = '1sRPk1B9xbNJ4l5b_9kAck3yeYV-lUVCCYiWb2u1WewM'
GID = 583002132
BASE = f'https://docs.google.com/spreadsheets/d/{SHEET}'
LINK = f'{BASE}/edit#gid={GID}'
VACANCY = uuid.uuid5(uuid.NAMESPACE_URL, LINK)
CONTACTS = {'name':'полное_имя', 'email':'эл._адрес', 'phone':'номер_телефона'}
log = logging.getLogger(__name__)
health = {'checked': None, 'error': False, 'added': 0, 'skipped': 0}


def parse_leads(raw):
    rows = csv.DictReader(io.StringIO(raw.decode('utf-8-sig')))
    headers = rows.fieldnames or []
    if not {*CONTACTS.values(), 'id', 'created_time'} <= set(headers):
        raise ValueError('Lead columns changed')
    questions = [q for q in headers if q.endswith('?')]
    if not questions:
        raise ValueError('No questions')
    output = []
    skipped = 0
    for i, row in enumerate(rows, 2):
        if not any(row.values()):
            continue
        if None in row or not row.get('id') or not all(row.get(k) is not None for k in CONTACTS.values()):
            skipped += 1
            continue
        if any(len(v or '')>4000 or '\x00' in (v or '') for v in row.values()):
            skipped += 1
            continue
        valid, _ = prepare_rows([{k:(v or '') for k,v in row.items()}], CONTACTS, questions)
        if not valid:
            skipped += 1
            continue
        item = valid[0]
        item['answers'] = {q.replace('_',' '): a.replace('_',' ') for q,a in item['answers'].items()}
        item['fingerprint'] = hashlib.sha256((SHEET + ':' + row['id']).encode()).hexdigest()
        item['source'] = f'{LINK}&range=A{i}'
        try:
            stamp = datetime.fromisoformat(row['created_time'])
            if stamp.tzinfo:
                item['created_at'] = stamp.astimezone(timezone.utc)
        except (TypeError, ValueError):
            pass
        output.append(item)
    return output, skipped


async def add_rows(db, vid, rows):
    from app.api.v1.hr import existing_keys
    known = await existing_keys(db,vid)
    ready = []
    for item in rows:
        keys = row_keys(item)
        if known & keys:
            continue
        known.update(keys)
        ready.append(dict(**item, vacancy_id=vid, score=qualification_score(item['answers'])['score'],
                          updated_by='Google Sheets'))
    if ready:
        await db.execute(insert(Candidate),ready)
    return len(ready)


async def import_leads(db, rows):
    await db.execute(text('select pg_advisory_xact_lock(5200403)'))
    vacancy = await db.get(Vacancy,VACANCY,with_for_update=True)
    if not vacancy:
        vacancy = Vacancy(id=VACANCY, name='Interior Architect',
                          description='Координатор интерьерных проектов · Project Manager')
        db.add(vacancy)
        await db.flush()
    if vacancy.archived:
        return None
    return await add_rows(db,VACANCY,rows)


def historical_rows():
    from app.api.v1.hr_preview import snapshot_path
    from app.services.hr_preview import get_section
    payload = get_section(snapshot_path(),'recruitment')
    groups = defaultdict(list)
    for r in payload.get('rows', []):
        name = str(r.get('vacancy') or '').strip()
        if not name or not r.get('name') or not r.get('source_url'):
            continue
        group = (r['source_id'],r.get('source_tab'),name[:160])
        values = {k:str(r.get(k) or '')[:4000] for k in ('name','phone','email','telegram')}
        valid, _ = prepare_rows([values], {k:k for k in values}, [])
        if not valid:
            # Some historic applications have a CV or screening answers only.
            if any('<test lead:' in v.lower() for v in values.values()):
                continue
            item = dict(name=values['name'][:240],email='',phone='',
                        fingerprint=hashlib.sha256(r['source_url'].encode()).hexdigest())
        else:
            item = valid[0]
        item['answers'] = {x['label']:x['value'] for x in r.get('source_fields', [])}
        item['notes'] = '\n'.join(str(x) for x in (r.get('notes'),r.get('portfolio_url'),
                           'Статус в таблице · '+str(r['raw_status']) if r.get('raw_status') else '') if x)[:20000]
        item['source'] = r['source_url'][:240]
        item['status'] = 'sheet'
        if r.get('source_created_at'):
            try:
                item['created_at'] = datetime.fromisoformat(str(r['source_created_at'])).replace(tzinfo=timezone.utc)
            except ValueError:
                pass
        groups[group].append(item)
    return groups


async def copy_history():
    # Never re-apply a sheet over HR edits. Preserve each worksheet as a distinct
    # vacancy unless it is the known original workbook of a legacy vacancy.
    async with AsyncSessionLocal.begin() as db:
        if (await db.scalar(text('SELECT EXISTS (SELECT 1 FROM hr_recruitment_seed)'))):
            return True
    groups = await asyncio.to_thread(historical_rows)
    if not groups:
        return False
    async with AsyncSessionLocal.begin() as db:
        await db.execute(text('select pg_advisory_xact_lock(5200404)'))
        if await db.scalar(text('SELECT EXISTS (SELECT 1 FROM hr_recruitment_seed)')):
            return True
        from app.services.hr_statuses import ensure_statuses
        from app.models.hr import CandidateStatus
        await ensure_statuses(db)
        db.add(CandidateStatus(key='sheet', name_en='From spreadsheet',name_ru='Из таблицы',position=20))
        added=0
        for (sid,tab,title),rows in groups.items():
            vid = uuid.uuid5(uuid.NAMESPACE_URL, 'wp:recruitment:'+sid+':'+str(tab)+':'+title)
            canonical = {'1tCvnGAKKoWn-PmIIgP0o5JW4LMwmR562axz7EBnp44U':'Marketer',
                         '1XWxwEUCNTvdJrVssCZSkgJp6Ib9kJzHtjfBI4nhPBYM':'Project Manager'}.get(sid)
            vacancy = None
            if canonical:
                vacancy = await db.scalar(select(Vacancy).where(Vacancy.name==canonical).with_for_update())
            if vacancy is None:
                vacancy = Vacancy(id=vid,name=title)
                db.add(vacancy)
                await db.flush()
            added += await add_rows(db,vacancy.id,rows)
        await db.execute(text('INSERT INTO hr_recruitment_seed (done) VALUES (true)'))


    logging.getLogger("uvicorn.error").info("Recruitment history copied: %d applications",added)
    return True


async def fetch_feed(client):
    url = f'{BASE}/export?format=csv&gid={GID}'
    for _ in range(5):
        parsed = httpx.URL(url)
        if parsed.scheme!='https' or not (parsed.host=='docs.google.com' or parsed.host.endswith('.googleusercontent.com')):
            raise ValueError('Unexpected redirect')
        async with client.stream('GET',url,headers={'Cache-Control':'no-cache'}) as resp:
            if resp.is_redirect:
                url = str(parsed.join(resp.headers['location']))
                continue
            resp.raise_for_status()
            data=bytearray()
            async for chunk in resp.aiter_bytes():
                data.extend(chunk)
                if len(data)>10_000_000:
                    raise ValueError('Oversized lead export')
            return bytes(data)
    raise ValueError('Too many redirects')


async def sync_leads():
    previous = None
    wait = 10
    seeded = False
    retry_snapshot = 0
    async with httpx.AsyncClient(timeout=14) as client:
        while True:
            start = asyncio.get_running_loop().time()
            try:
                data=await fetch_feed(client)
                digest = hashlib.sha256(data).digest()
                if digest != previous:
                    rows, skipped = await asyncio.to_thread(parse_leads,data)
                    async with AsyncSessionLocal.begin() as db:
                        n = await import_leads(db,rows)
                    health.update(added=health['added']+(n or 0),skipped=skipped)
                    if previous is None and n is not None:
                        logging.getLogger("uvicorn.error").info('Interior Architect feed ready: %d valid, %d added, %d excluded',len(rows),n,skipped)
                    previous = digest if n is not None else None
                health.update(checked=datetime.now(timezone.utc),error=False)
                wait = 10
            except Exception as exc:
                if not health['error']:
                    log.warning('Recruiting feed unavailable: %s',type(exc).__name__)
                health.update(error=True)
                wait = min(300,wait*2)
            if not seeded and start>=retry_snapshot:
                retry_snapshot=start+120
                try:
                    seeded = await copy_history()
                except Exception as exc:
                    log.warning('Recruiting snapshot not imported: %s', type(exc).__name__)
            await asyncio.sleep(max(1, wait-(asyncio.get_running_loop().time()-start)))
