"""Append the private PM tab from the authenticated snapshot without altering HR edits."""
import asyncio
import hashlib
import json
import logging
import re
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert

from app.core.database import AsyncSessionLocal
from app.models.hr import Candidate, Vacancy
from app.services.telegram_contacts import normalize_username

BOOK = '1rxoOL44FEcMvhM3RCitYRTyZVoMQErSGdtcUGdXRXck'
TAB = 1370646579
URL = f'https://docs.google.com/spreadsheets/d/{BOOK}/edit#gid={TAB}'
JOB = uuid.uuid5(uuid.NAMESPACE_URL, 'wp:recruitment:'+BOOK+':2026:ПМ · 2026')
CHANNELS = {'джини':'djinni','джинни':'djinni','djinni':'djinni','djinni.co':'djinni',
            'work.ua':'work','ворк':'work','work':'work','телеграм':'telegram',
            'таргет':'target','target':'target','meta':'target'}


def parse_pm(rows):
    if not rows or [str(v).strip().lower() for v in rows[0][:6]] not in (
        ['дата','источник','столбец 2','столбец 3','столбец 4','статус'],
        ['дата','источник','фио','контакт','телега','статус']):
        raise ValueError('Unexpected PM template')
    items = []
    for i, row in enumerate(rows[1:], 2):
        date, origin, name, first, second, state, note = [str(v or '').strip() for v in (list(row)+['']*7)[:7]]
        if not (name or first or second):
            continue
        contacts = first + ' ' + second
        mail = re.search(r'[\w.+-]+@[\w.-]+\.[a-zA-Z]{2,}', contacts)
        phone = re.search(r'(?<!\w)\+?\d[\d ()-]{5,20}\d(?!\w)', contacts)
        handle = re.search(r'(?<![\w.])(?:@|t\.me/)([\w]{3,32})\b', contacts)
        try:
            telegram = normalize_username(handle[1] if handle else second)
        except ValueError:
            telegram = None
        data = {'Дата':date,'Источник':origin,'Контакт':first,'Telegram / email':second,
                'Статус в таблице':state,'Комментарий':note}
        identity = '|'.join((date, name, first, second)).casefold()
        item = dict(name=(name or f'Без имени · ПМ {i}')[:240], email=mail[0][:320] if mail else '',
                    phone=phone[0] if phone else '', telegram_username=telegram,
                    fingerprint=hashlib.sha256(identity.encode()).hexdigest(), answers=data, notes=note[:20000],
                    channel=CHANNELS.get(origin.casefold(),'other'), status='sheet',
                    source=URL+f'&range=A{i}', updated_by='Google Sheets',vacancy_id=JOB)
        for fmt in ('%d.%m.%Y','%Y-%m-%d','%d.%m.%y'):
            try:
                item['created_at'] = datetime.strptime(date,fmt).replace(tzinfo=timezone.utc)
                break
            except ValueError:
                continue
        items.append(item)
    return items


def snapshot_rows(path):
    with path.open(encoding='utf8') as f:
        data = json.load(f)
    for src in data['sources']:
        if src['id'] == BOOK:
            for tab in src['tabs']:
                if tab['sheet_id'] == TAB and tab['title'] == '2026':
                    return parse_pm(tab['values'])
    raise ValueError('PM tab missing')


async def append_pm(db, items):
    if not items:
        return 0
    from app.models.hr import CandidateStatus
    from app.services.hr_statuses import ensure_statuses
    await db.execute(text('SELECT pg_advisory_xact_lock(5200404)'))
    job = await db.get(Vacancy, JOB, with_for_update=True)
    if job and job.archived:
        return 0
    if not job:
        db.add(Vacancy(id=JOB,name='ПМ · 2026'))
        await db.flush()
    completed = await complete_placeholders(db, items)
    items = await additions(db,items)
    if items or completed:
        from app.services.recruitment import notify_after_commit
        notify_after_commit(db)
    if not items:
        return 0
    await ensure_statuses(db)
    stage = await db.get(CandidateStatus,'sheet')
    if not stage:
        db.add(CandidateStatus(key='sheet',name_en='From spreadsheet',name_ru='Из таблицы',position=20))
    elif stage.deleted:
        items = [dict(row,status='new') for row in items]
    result = await db.scalars(insert(Candidate).on_conflict_do_nothing(
        index_elements=['vacancy_id','fingerprint']).returning(Candidate.id),items)
    return len(result.all())


async def watch_pm():
    from app.api.v1.hr_preview import snapshot_path
    path = Path(snapshot_path()).with_name('raw.json')
    last = None
    while True:
        try:
            modified = path.stat().st_mtime_ns
            if last != modified:
                rows = await asyncio.to_thread(snapshot_rows,path)
                async with AsyncSessionLocal.begin() as db:
                    added = await append_pm(db,rows)
                if added:
                    logging.getLogger('uvicorn.error').info('PM 2026: %d rows, %d imported',len(rows),added)
                last = modified
        except Exception as exc:
            logging.getLogger('uvicorn.error').warning('PM snapshot unavailable: %s',type(exc).__name__)
        await asyncio.sleep(120)


def workbook_rows(data):
    from io import BytesIO
    from zipfile import ZipFile
    from openpyxl import load_workbook
    with ZipFile(BytesIO(data)) as archive:
        if len(archive.infolist())>1000 or sum(v.file_size for v in archive.infolist())>32000000:
            raise ValueError('Workbook too large')
    workbook=load_workbook(BytesIO(data),read_only=True,data_only=True,keep_links=False)
    try:
        sheet=workbook['2026']
        if not sheet.max_row or sheet.max_row>10000:
            raise ValueError('Check worksheet size')
        rows = []
        for row in sheet.iter_rows(values_only=True,max_col=7):
            row=list(row)
            if isinstance(row[0],datetime):
                row[0]=row[0].strftime('%d.%m.%Y')
            if any(len(str(v))>20000 for v in row):
                raise ValueError('Cell too large')
            rows.append(row)
        return parse_pm(rows)
    finally:
        workbook.close()


def row_key(name, fields):
    day = str(fields.get('Дата') or '').strip()
    for fmt in ('%d.%m.%Y','%Y-%m-%d','%d.%m.%y','%m/%d/%Y'):
        try:
            day=datetime.strptime(day,fmt).date().isoformat()
            break
        except ValueError:
            pass
    def normalized(text):
        return re.sub(r'[\s()\-+]','',str(text or '')).casefold()
    return (day,normalized(name) if not name.startswith('Без имени · ПМ ') else '',
            normalized(fields.get('Контакт')),normalized(fields.get('Telegram / email')))


def compare(items,records):
    # Editable cells are not stable IDs. Reconcile exact records before checking
    # the row position, so an insertion never hides a shifted application.
    seen = set()
    keys = set()
    by_url = {}
    for fingerprint,name,fields,url in records:
        seen.add(fingerprint)
        key = row_key(name,fields)
        keys.add(key)
        by_url[url] = (key,fingerprint)
    pending = []
    changed = []
    matched = set()
    for item in items:
        key = row_key(item['name'],item['answers'])
        if item['fingerprint'] in seen or key in keys:
            matched.add(key)
            continue
        pending.append(item)
        seen.add(item['fingerprint'])
        keys.add(key)
    additions = []
    for item in pending:
        url = item['source']
        key = row_key(item['name'],item['answers'])
        if url in by_url and by_url[url][0] not in matched:
            prior = by_url[url][0]
            contact = any(a and len(a)>=4 and a==b for a,b in zip(key[2:],prior[2:]))
            same_name = key[1] and key[1]==prior[1]
            if (same_name and not any(prior[2:]+key[2:]) and (not key[0] or not prior[0])) or (
                    key[0] and key[0]==prior[0] and (same_name or contact)) or (contact and same_name):
                changed.append(int(url.rsplit('=A',1)[1]))
                continue
        additions.append(item)
    return additions,changed


async def additions(db,items,*,preview=False):
    from app.services.hr_import import row_keys
    on_sheet = Candidate.source.startswith(URL + '&range=')
    records=await db.execute(select(Candidate.fingerprint,Candidate.name,Candidate.answers,Candidate.source)
        .where(Candidate.vacancy_id==JOB,on_sheet))
    fresh,changed=compare(items,records)
    if fresh:
        # Outside the PM tab, compare against applications added manually
        # or via Excel. Keep distinct historical rows within the tab intact.
        others = await db.execute(select(Candidate.email, Candidate.phone, Candidate.telegram_username)
                                   .where(Candidate.vacancy_id == JOB, ~on_sheet))
        known = {key for contact in others.mappings() for key in row_keys(contact)}
        fresh = [row for row in fresh if not known.intersection(row_keys(row))]
    return (fresh,changed) if preview else fresh

async def complete_placeholders(db,items):
    # Private snapshot may have captured a row mid-entry. A name alone is
    # insufficient: require the same cell URL, untouched row and no contacts.
    existing = await db.scalars(select(Candidate).where(
        Candidate.vacancy_id==JOB, Candidate.source.startswith(URL+'&range='),
        Candidate.updated_by=='Google Sheets', Candidate.version==1,
        Candidate.channel=='other', Candidate.notes=='',
        Candidate.phone=='', Candidate.email=='', Candidate.telegram_username.is_(None)
    ).with_for_update())
    by_url={item['source']:item for item in items}
    completed = 0
    for c in existing:
        incoming=by_url.get(c.source)
        if (not incoming or not incoming.get('created_at') or incoming['name']!=c.name
                or not c.name.strip() or c.name.startswith('Без имени · ПМ ')
                or any(c.answers.values()) or incoming['phone'] or incoming['email']
                or incoming['telegram_username'] or c.status!='sheet' or c.hidden or c.priority):
            continue
        c.answers={**c.answers,**incoming['answers']}
        c.channel=incoming['channel']
        c.created_at=incoming['created_at']
        c.notes=incoming['notes']
        c.version+=1
        completed += 1
    await db.flush()
    return completed
