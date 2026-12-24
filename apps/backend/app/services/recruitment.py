"""Read-only intake for one campaign and a one-time copy of historical applications."""
import asyncio
import csv
import re
import json
from urllib.parse import urlsplit, parse_qs
from datetime import datetime, timezone
import hashlib
import io
import logging
import uuid
from collections import defaultdict

import httpx
from sqlalchemy import event, select, text, insert

from app.core.database import AsyncSessionLocal
from app.models.hr import Candidate, Vacancy
from app.services.hr_import import prepare_rows, row_keys, suggest_mapping, technical_column, normalized, ALIASES
from app.services.hr_match import match_profile, DEFAULT, INTERIOR_ROLES

SHEET = '1sRPk1B9xbNJ4l5b_9kAck3yeYV-lUVCCYiWb2u1WewM'
GID = 583002132
BASE = f'https://docs.google.com/spreadsheets/d/{SHEET}'
LINK = f'{BASE}/edit#gid={GID}'
VACANCY = uuid.uuid5(uuid.NAMESPACE_URL, LINK)
CONTACTS = {'name':'полное_имя', 'email':'эл._адрес', 'phone':'номер_телефона'}
log = logging.getLogger(__name__)
health = {'checked': None, 'error': False, 'added': 0, 'skipped': 0, 'revision': uuid.uuid4().hex, 'cursor': uuid.uuid4().hex}
_changed = asyncio.Event()
POLL_SECONDS = 3


def notify_boards():
    global _changed
    health['cursor'] = uuid.uuid4().hex
    _changed.set()
    _changed = asyncio.Event()


def notify_after_commit(db):
    """Wake other recruiters only after the new snapshot is readable."""
    session = db.sync_session
    transaction = session.get_transaction()
    installed = 'board_notification' in session.info
    session.info['board_notification'] = transaction
    if installed:
        return

    @event.listens_for(session, 'after_commit')
    def committed(session):
        # A SAVEPOINT can commit even though the outer transaction rolls back.
        if not session.in_nested_transaction() and session.get_transaction() is session.info['board_notification']:
            session.info['board_notification'] = None
            health['revision'] = uuid.uuid4().hex
            notify_boards()


async def wait_for_feed(after):
    if after != health['cursor']:
        return
    try:
        await asyncio.wait_for(_changed.wait(), timeout=18)
    except asyncio.TimeoutError:
        pass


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
        item['channel'] = 'target'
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
    job = await db.get(Vacancy,vid)
    known = await existing_keys(db,vid)
    ready = []
    for item in rows:
        keys = row_keys(item)
        if known & keys:
            continue
        known.update(keys)
        ready.append(dict(**item, vacancy_id=vid, score=match_profile(item['answers'],job.rubric,as_of=item.get('created_at'),vacancy_name=job.name)['score'],
                          updated_by='Google Sheets'))
    if ready:
        await db.execute(insert(Candidate),ready)
    return len(ready)


async def import_leads(db, rows):
    await db.execute(text('select pg_advisory_xact_lock(5200403)'))
    vacancy = await db.get(Vacancy,VACANCY,with_for_update=True)
    if not vacancy:
        vacancy = Vacancy(id=VACANCY, rubric=DEFAULT | {'roles':INTERIOR_ROLES}, name='Interior Architect', sheet_url=LINK,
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
        if not await db.get(CandidateStatus,'sheet'):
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


async def download_google(client, url):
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


def sheet_parts(link):
    # Accept share/edit URLs but only ever request our own canonical Google URLs.
    parts = urlsplit(link.strip())
    match = re.fullmatch(r'/spreadsheets/(?:u/\d+/)?d/([\w-]{20,120})(?:/(?:edit|view|preview|htmlview))?/?',parts.path,re.ASCII)
    if not match or parts.scheme != 'https' or parts.netloc != 'docs.google.com':
        raise ValueError('Google Sheet URL required')
    gid = (parse_qs(parts.fragment).get('gid') or parse_qs(parts.query).get('gid') or [''])[0]
    if gid and not re.fullmatch(r'[0-9]{1,10}',gid):
        raise ValueError('Invalid gid')
    return 'https://docs.google.com/spreadsheets/d/' + match.group(1), str(int(gid)) if gid else ''


async def fetch_feed(client, link=LINK):
    base, gid = sheet_parts(link)
    if not gid:
        raise ValueError('Missing worksheet')
    return await download_google(client, f'{base}/export?format=csv&gid={gid}')


def read_csv(data):
    reader = csv.reader(io.StringIO(data.decode('utf-8-sig')))
    rows = []
    for row in reader:
        if len(row)>100 or len(rows)>=20000 or any('\0' in v or len(v)>4000 for v in row):
            raise ValueError('Oversized worksheet')
        rows.append(row)
    if not rows or not rows[0] or rows[0][0].lower().startswith('<'):
        raise ValueError('No worksheet')
    def score(i):
        m=suggest_mapping(rows[i])
        return sum(bool(m[k]) for k in ('name','email','phone','telegram'))
    start=max(range(min(10,len(rows))),key=score)
    labels=[v.strip() for v in rows[start]]
    columns=[k for k in labels if k]
    if not columns or len(set(columns))!=len(columns):
        raise ValueError('Missing or duplicate headings')
    return columns, [(i,{key:v.strip() for key,v in zip(labels,row) if key})
                     for i,row in enumerate(rows[start+1:],start+2) if any(row)]


def validate_mapping(columns,mapping):
    used=[v for v in mapping.values() if v]
    if (not mapping.get('name') or not any(mapping.get(k) for k in ('email','phone','telegram'))
            or not set(mapping)<=set(ALIASES) or len(set(used))!=len(used)
            or any(col not in columns or technical_column(col) for col in used)):
        raise ValueError('Invalid mapping')


async def preview_sheet(link, mapping=None):
    base, gid = sheet_parts(link)
    async with httpx.AsyncClient(timeout=10) as client:
        html = (await download_google(client,base+'/htmlview')).decode('utf-8')
        tabs=[]
        for name,num in re.findall(r'items\.push\(\{name: ("(?:[^"\\]|\\.)*"), pageUrl: "[^"]*", gid: "(\d+)"',html):
            try:
                label=json.loads(re.sub(r'\\x([0-9a-fA-F]{2})',r'\\u00\1',name))
            except ValueError:
                label='gid '+num
            tabs.append({'title':label,'url':f'{base}/edit#gid={num}'})
        if not tabs:
            if not gid:
                raise ValueError('Open a specific tab')
            tabs=[{'title':'gid '+gid,'url':f'{base}/edit#gid={gid}'}]
        url=f'{base}/edit#gid={gid}' if gid else tabs[0]['url']
        if not any(t['url']==url for t in tabs):
            raise ValueError('No such tab')
        data = await fetch_feed(client,url)
    try:
        columns, rows=await asyncio.to_thread(read_csv,data)
    except (ValueError,csv.Error):
        if mapping is not None or len(tabs)<2:
            raise
        # Allow switching away from an empty cover or summary tab.
        columns, rows=[], []
    if mapping is not None:
        validate_mapping(columns,mapping)
    return {'url':url,'tabs':tabs,'count':len(rows),
            'columns':[k for k in columns if not technical_column(k)],
            'mapping':mapping or suggest_mapping(columns,[r for _,r in rows[:20]])}


def parse_custom(data, url, mapping):
    columns,rows=read_csv(data)
    validate_mapping(columns,mapping)
    questions=[k for k in columns if not technical_column(k) and k not in mapping.values()]
    result=[]
    for i,row in rows:
        valid,_=prepare_rows([row],mapping,questions)
        if not valid:
            continue
        item=valid[0]
        item['channel']='target'
        item['source']=f'{url}&range=A{i}'
        item['answers']={k.replace('_',' '):v.replace('_',' ') for k,v in item['answers'].items()}
        for k,v in row.items():
            if normalized(k) in ('id','lead id') and v:
                item['fingerprint']=hashlib.sha256((url+':'+v).encode()).hexdigest()
            if normalized(k) in ('created time','created at'):
                try:
                    dt=datetime.fromisoformat(v)
                    if dt.tzinfo:
                        item['created_at']=dt.astimezone(timezone.utc)
                except ValueError:
                    pass
        result.append(item)
    return result,len(rows)-len(result)


feeds = {}


async def poll_sheet(client, ident, url, mapping, limit):
    state=feeds.setdefault(str(ident),{'added':0,'checked':None,'error':False,'skipped':0})
    previous=None
    delay=POLL_SECONDS
    while True:
        start=asyncio.get_running_loop().time()
        before=(state['added'],state['error'],bool(state['checked']))
        try:
            async with limit:
                data=await fetch_feed(client,url)
                digest=hashlib.sha256(data).digest()
                if digest != previous:
                    if url==LINK and not mapping:
                        rows,skipped=await asyncio.to_thread(parse_leads,data)
                    else:
                        rows,skipped=await asyncio.to_thread(parse_custom,data,url,mapping)
                    async with AsyncSessionLocal.begin() as db:
                        vacancy=await db.get(Vacancy,ident,with_for_update=True)
                        if not vacancy or vacancy.archived or vacancy.sheet_url!=url or vacancy.sheet_mapping!=mapping:
                            return
                        n=await add_rows(db,ident,rows)
                    state.update(added=state['added']+n,skipped=skipped)
                    health['added']+=n
                    if previous is None:
                        logging.getLogger('uvicorn.error').info('%s feed ready: %d valid, %d added, %d excluded',
                            'Interior Architect' if url==LINK else 'Vacancy',len(rows),n,skipped)
                    previous=digest
                del data
            state.update(checked=datetime.now(timezone.utc),error=False)
            delay=POLL_SECONDS
        except Exception as exc:
            if not state['error']:
                log.warning('Recruiting feed unavailable: %s',type(exc).__name__)
            state['error']=True
            delay=min(300,delay*2)
        if ident==VACANCY:
            health.update({k:state[k] for k in ('checked','error','skipped')})
        if before!=(state['added'],state['error'],bool(state['checked'])):
            notify_boards()
        await asyncio.sleep(max(1,delay-(asyncio.get_running_loop().time()-start)))


async def seed_history():
    while True:
        try:
            if await copy_history():
                return
        except Exception as exc:
            log.warning('Recruiting snapshot not imported: %s',type(exc).__name__)
        await asyncio.sleep(120)


async def sync_leads():
    limit=asyncio.Semaphore(4)
    workers={}
    async with httpx.AsyncClient(timeout=14) as client:
        from app.services.hr_pm import watch_pm
        pm=asyncio.create_task(watch_pm())
        seed=asyncio.create_task(seed_history())
        initial=True
        try:
            while True:
                try:
                    async with AsyncSessionLocal.begin() as db:
                        if initial and not await db.get(Vacancy,VACANCY):
                            await import_leads(db,[])
                        configs={v.id:(v.sheet_url,v.sheet_mapping) for v in await db.scalars(
                            select(Vacancy).where(Vacancy.sheet_url.is_not(None),Vacancy.archived.is_(False)))}
                    initial=False
                    for key,(config,task) in list(workers.items()):
                        if config!=configs.get(key) or task.done():
                            task.cancel()
                            await asyncio.gather(task,return_exceptions=True)
                            del workers[key]
                            feeds.pop(str(key),None)
                            notify_boards()
                    for key,config in configs.items():
                        if key not in workers:
                            workers[key]=(config,asyncio.create_task(poll_sheet(client,key,*config,limit)))
                except Exception as exc:
                    log.warning('Vacancy sources unavailable: %s',type(exc).__name__)
                await asyncio.sleep(POLL_SECONDS)
        finally:
            tasks=[seed,pm]+[task for _,task in workers.values()]
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks,return_exceptions=True)
