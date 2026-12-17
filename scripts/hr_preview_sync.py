#!/usr/bin/env python3
"""Read-only, fixed-allowlist HR collector and conservative preview projections.

No Google write methods, permissions changes, CV downloads, or production DB use.
Run with the repository virtualenv. Raw records stay in ignored .local/hr-preview.
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import copy
import io
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, time as datetime_time, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps/backend'))
from app.services.hr_preview import _timestamp
from app.services.hr_preview_refresh import (ACCESS_ERRORS, CHECK_TTL, atomic_json, complete_groups,
                                             pending_groups, protect_rows, publication, publish, publish_automatic)
from app.services.hr_preview_sources import SOURCE_ALLOWLIST, SOURCE_EXPORT_TITLES, EMPLOYEES_ID, VACATIONS_ID

DEFAULT_DIR = ROOT / '.local/hr-preview'
SECTIONS = ('overview', 'recruitment', 'employees', 'leave', 'documents', 'onboarding', 'compensation', 'analytics', 'settings')
VACANCIES_ID = '1i8CTTwTJp4b_Rgf_gprMfOGDHEpYTi-5xYhP9CSAsCY'
ARCHIVE_ID = '17-iHUQprSRAwjfLAb449EOUV4LBJSpunrykdDcgi3Bo'


def now():
    return datetime.now(timezone.utc).isoformat()


def norm(value):
    return re.sub(r'\s+', ' ', str(value or '').replace('_', ' ').strip().lower())


def text(value):
    return '' if value is None else str(value).strip()


def date_value(value):
    value = text(value)
    # Preserve unknown/ambiguous dates. Source DD.MM.YYYY vs MM/DD/YYYY is explicit.
    for fmt in ('%d.%m.%Y', '%m/%d/%Y', '%Y-%m-%d', '%Y-%m-%dT%H:%M:%S%z'):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    return value


ALIASES = {
    'name': {'имя', 'фио', 'фио+линк', 'фіп', 'піб', 'name', 'full name', 'first name', 'полное имя', 'ваше імʼя', 'как вас зовут?'},
    'phone': {'телефон', 'номер', 'номер телефона', 'контакт', 'phone', 'phone number', 'number'},
    'email': {'email', 'email address', 'почта', 'эл. адрес'},
    'telegram': {'телеграм', 'телега', 'telegram', 'ник в тг'},
    'raw_status': {'статус', 'lead status', 'status', 'статус 2'},
    'source_created_at': {'дата', 'created time'},
    'source': {'источник', 'platform'},
    'location': {'локация', 'местоположение', 'location', 'город', 'city'},
    'notes': {'комментарий', 'комментарии', 'комментар', 'ноутсы', 'notes', 'ноутсы 2', 'ноутсы сэм', 'ноутсы роп', 'sales notes'},
    'portfolio_url': {'портфолио', 'портфоліо', 'ссылка на резюме / портфолио', 'cv', 'portfolio / cv', 'add a link to your cv'},
    'test_task': {'тз'},
}


def field_for(header):
    h = norm(header)
    for key, aliases in ALIASES.items():
        if h in aliases:
            return key
    if 'номер' in h and ('телефон' in h or 'whatsapp' in h):
        return 'phone'
    if ('контакт' in h or 'ваш whatsapp') and 'whatsapp' in h:
        return 'phone'
    return None


def provenance(source, tab, row):
    return {'id': f"{source['id']}:{tab['sheet_id']}:{row}", 'source_id': source['id'],
            'source_tab': tab['title'], 'source_sheet_id': tab['sheet_id'], 'source_row': row}


def safe_link(value):
    value = text(value)
    if any(c in value for c in '\r\n\t'):
        return ''
    try:
        parsed = urllib.parse.urlsplit(value)
        return value if parsed.scheme == 'https' and parsed.hostname in {'drive.google.com', 'docs.google.com'} and not parsed.username and not parsed.password else ''
    except ValueError:
        return ''


def header_map(tab):
    rows = tab.get('values', [])
    if not rows:
        return None, {}
    # A single identity header plus a second known field is required. Never infer
    # identities/statuses from placeholder columns or a person's row contents.
    for i, row in enumerate(rows[:5]):
        fields = {c: field_for(v) for c, v in enumerate(row) if field_for(v)}
        if 'name' in fields.values() and len(fields) >= 2:
            return i, fields
    return None, {}


def row_header(row):
    fields = {c: field_for(v) for c, v in enumerate(row) if field_for(v)}
    return fields if 'name' in fields.values() and len(fields) >= 2 else None


def extra_source_fields(header, row, mapped):
    """Recruitment-only factual answers, never employee/payroll raw columns."""
    from openpyxl.utils import get_column_letter
    technical = {'id','created time','ad id','ad name','adset id','adset name','campaign id',
                 'campaign name','form id','form name','is organic','platform','inbox url'}
    is_meta = 'created time' in {norm(v) for v in header} and 'campaign id' in {norm(v) for v in header}
    result = []
    for ci, value in enumerate(row):
        value = text(value)
        label = text(header[ci]) if ci < len(header) else ''
        if not value or ci in mapped or norm(label) in technical or (is_meta and ci < 12):
            continue
        if not label or re.fullmatch(r'(столбец|column)\s*\d*',label,re.I):
            label = 'Дополнительная заметка · колонка ' + get_column_letter(ci+1)
        result.append({'label':label[:160],'value':value[:2000]})
        if len(result) >= 50:
            break
    return result


def make_section(summary='', rows=None, columns=(), ids=(), state='ready', notices=(), metrics=()):
    return {'state': state, 'summary': summary, 'source_ids': list(ids), 'rows': rows or [],
            'columns': [{'key': k, 'label': label, 'type': kind} for k, label, kind in columns],
            'metrics': list(metrics), 'notices': list(notices)}


def build_snapshot(raw):
    sources = [s for s in raw.get('sources', []) if s.get('id') in SOURCE_ALLOWLIST]
    source_map = {s['id']: s for s in sources}
    employees, leave, documents, recruitment, coverage = [], [], [], [], []
    unsupported, archive_count, blank_names = [], 0, 0
    for source in sources:
        for tab in source.get('tabs', []):
            rows = tab.get('values', [])
            coverage.append({**provenance(source, tab, 1), 'name': source['title'], 'title': tab['title'],
                             'status': source.get('state', 'ready'), 'updated_at': source.get('updated_at'),
                             'checked_at': source.get('checked_at'), 'last_success_at': source.get('last_success_at'),
                             'mode': source.get('mode', 'connector_snapshot'),
                             'row_count': sum(any(text(v) for v in r) for r in rows),
                             'detail': 'Прочитано целиком' if tab.get('read') else 'Только метаданные'})
            if source['id'] == EMPLOYEES_ID:
                if tab['title'] != 'Main':
                    continue
                for ri, row in enumerate(rows[1:], 2):
                    get = lambda i: text(row[i]) if i < len(row) else ''
                    if not get(0):
                        continue
                    item = provenance(source, tab, ri)
                    item.update(dict(zip(('name','status','start_date','end_date','title','phone','department','location','employment','working_hours'), (get(i) for i in range(10)))))
                    item['start_date'], item['end_date'] = date_value(get(2)), date_value(get(3))
                    # K mixes contact and payment instructions; only one bare email.
                    item['email'] = get(10) if re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+', get(10)) else ''
                    employees.append(item)
                    link = safe_link(tab.get('links', {}).get(f'{ri}:13') or get(12))
                    if link:
                        documents.append({**provenance(source, tab, ri), 'employee_name': get(0),
                                          'name': 'Документы сотрудника', 'url': link, 'type': 'Ссылка Google Drive',
                                          'status': 'Ссылка из реестра; содержимое не проверялось'})
                continue
            if source['id'] == VACATIONS_ID:
                if tab['title'] != '2026':
                    continue
                for ri, row in enumerate(rows[1:], 2):
                    get = lambda i: text(row[i]) if i < len(row) else ''
                    if not get(1) or get(1).lower() in {'сотрудник', 'employee'}:
                        continue
                    # A real request has a date or type. Formula-only template rows excluded.
                    if not any(get(i) and not get(i).startswith('#') for i in (0,4,5,6)):
                        continue
                    item = provenance(source, tab, ri)
                    item.update({'requested_at': date_value(get(0)), 'employee_name': get(1), 'title': get(2),
                                 'department': get(3), 'start_date': date_value(get(4)), 'end_date': date_value(get(5)),
                                 'type': get(6), 'days': get(7), 'notes': get(8),
                                 'approval_status': 'Не указан в источнике'})
                    leave.append(item)
                continue
            if source['id'] == VACANCIES_ID:
                continue
            hi, fields = header_map(tab)
            if hi is None:
                if any(any(text(v) for v in r) for r in rows[1:]):
                    unsupported.append(f"{source['title']} / {tab['title']}")
                continue
            is_archive = source['id'] == ARCHIVE_ID or 'архив' in tab['title'].lower()
            current_header = rows[hi]
            for ri, row in enumerate(rows[hi+1:], hi+2):
                changed = row_header(row)
                if changed:
                    fields = changed
                    current_header = row
                    continue
                values = {}
                for ci, key in fields.items():
                    val = text(row[ci]) if ci < len(row) else ''
                    if val:
                        if key == 'notes' and values.get(key):
                            values[key] += '\n' + val
                        elif key not in values:
                            values[key] = val
                if not values.get('name') or norm(values['name']) in ALIASES['name']:
                    blank_names += bool(values)
                    continue
                if (len(values['name']) > 300 or values['name'].startswith(('=', '#', 'https://'))
                    or values['name'].lower() in {'true','false','yes','no','nan'} or values['name'].isdigit()):
                    blank_names += 1
                    continue
                if is_archive:
                    archive_count += 1
                    continue
                item = {**provenance(source, tab, ri), **values}
                item['vacancy'] = source['title'] + ' · ' + tab['title']
                # Imported/CREATED, free-form notes and source statuses are not
                # approved ATS stages. Never manufacture a funnel from them.
                item['stage'] = ''
                if ('@' in values.get('raw_status','') or 'https://' in values.get('raw_status','')
                    or re.fullmatch(r'[+\d\s()\-]{7,}',values.get('raw_status',''))):
                    item['raw_status'] = ''
                item['status'] = 'Запись источника'
                item['source_created_at'] = date_value(values.get('source_created_at'))
                item['portfolio_url'] = safe_link(values.get('portfolio_url'))
                item['source_fields'] = extra_source_fields(current_header,row,fields)
                recruitment.append(item)
    ids = list(source_map)
    rec_ids = [i for i in ids if i not in {EMPLOYEES_ID, VACATIONS_ID}]
    sections = {s: make_section(state='unavailable', notices=['Проверенного операционного реестра для раздела пока нет.']) for s in SECTIONS}
    # No count here is represented as unique people: copied tabs may repeat contacts.
    sections['employees'] = make_section('Общий реестр сотрудников. Статус сохранён как в источнике; архивы доступны в списке источников.', employees,
        [('name','Сотрудник','text'),('status','Статус','status'),('title','Должность','text'),('department','Отдел','text'),('location','Местоположение','text'),('employment','Занятость','text'),('start_date','Дата выхода','date'),('end_date','Дата окончания','date'),('working_hours','Рабочее время','text'),('phone','Телефон','text'),('email','Email','text')], [EMPLOYEES_ID],
        notices=['Только Main. Записи не объединялись по имени; контакты из архивов не добавлялись.'],
        metrics=[{'label':'Активных','value':sum(norm(e['status']) == 'active' for e in employees)},
                 {'label':'На паузе','value':sum(norm(e['status']) == 'paused' for e in employees)},
                 {'label':'Неактивных','value':sum(norm(e['status']) == 'inactive' for e in employees)},
                 {'label':'Всего в реестре','value':len(employees)}])
    sections['leave'] = make_section('Заявки из Vacations - Report / 2026. Начисление баланса и согласования ещё не подключены.', leave,
        [('employee_name','Сотрудник','text'),('requested_at','Дата запроса','date'),('start_date','С','date'),('end_date','По','date'),('type','Тип отпуска','text'),('days','Дней по источнику','text'),('approval_status','Согласование','status'),('department','Отдел','text'),('title','Должность','text'),('notes','Комментарий','text')], [VACATIONS_ID], state='partial',
        notices=['#N/A и другие ошибки формул сохранены для проверки. Тип отпуска не доказывает согласование или факт оплаты.', 'Баланс, перенос остатков и календарь рабочих дней не рассчитываются без утверждённых правил.'],
        metrics=[{'label':'Заявок в реестре','value':len(leave)}])
    sections['documents'] = make_section('Ссылки на документы из Main. Файлы по ссылкам не скачивались.', documents,
        [('employee_name','Сотрудник','text'),('name','Документы','text'),('url','Папка / документ','url'),('status','Проверка','text')], [EMPLOYEES_ID],
        metrics=[{'label':'Ссылок в реестре','value':len(documents)}])
    sections['recruitment'] = make_section('Записи из распознанных вкладок подбора. Это не число уникальных кандидатов и не подтверждённая активная воронка.', recruitment,
        [('name','Кандидат','text'),('vacancy','Источник / вкладка','text'),('raw_status','Статус источника','text'),('source_created_at','Дата источника','date'),('phone','Телефон','text'),('email','Email','text'),('telegram','Telegram','text'),('source','Канал','text'),('notes','Комментарий','text'),('portfolio_url','CV / портфолио','url')], rec_ids, state='partial',
        notices=[f'Нераспознанных вкладок с данными: {len(unsupported)}. Они сохранены в снимке; точная схема требует подтверждения.', f'Записей в явно архивных вкладках / копии: {archive_count}; в список подбора не включены.', 'Повторы между вкладками не удалялись и не объединялись. Imported/lead_status не трактуется как HR-этап.'],
        metrics=[{'label':'Записей распознанных источников','value':len(recruitment)}, {'label':'Вкладок требуют схемы','value':len(unsupported)}])
    sections['settings'] = make_section('Фиксированный список проверенных таблиц. Синхронизация выполняет только чтение.', coverage,
        [('name','Книга','text'),('title','Вкладка','text'),('mode','Способ чтения','text'),('status','Состояние','status'),('row_count','Непустых строк','number'),('checked_at','Последняя попытка','text'),('last_success_at','Успешное чтение','text'),('detail','Покрытие','text')], ids,
        notices=['Вкладки без подтверждённой схемы не преобразуются автоматически в сотрудников или кандидатов.', 'Raw-снимок хранится только на сервере и не выдаётся через API.'],
        metrics=[{'label':'Книг','value':len(sources)}, {'label':'Вкладок','value':len(coverage)}])
    section_counts = [('employees','Сотрудники в реестре',len(employees),EMPLOYEES_ID),('leave','Заявки на отсутствие',len(leave),VACATIONS_ID),('recruitment','Записи подбора (не уникальные люди)',len(recruitment),next(iter(rec_ids),EMPLOYEES_ID)),('documents','Ссылки на документы',len(documents),EMPLOYEES_ID)]
    active_departments = Counter(e.get('department') or 'Отдел не указан' for e in employees if norm(e['status']) == 'active')
    overview = [{'id':f'department:{i}','source_id':EMPLOYEES_ID,'source_tab':'Main','source_sheet_id':0,
                 'kind':'department','name':department,'count':count,'detail':'Активные сотрудники'}
                for i,(department,count) in enumerate(active_departments.most_common())]
    vacancies = Counter(row['vacancy'] for row in recruitment)
    vacancy_sources = {row['vacancy']:row for row in recruitment}
    for i,(vacancy,count) in enumerate(vacancies.most_common(10)):
        origin = vacancy_sources[vacancy]
        overview.append({'id':f'vacancy:{i}','source_id':origin['source_id'],'source_tab':origin['source_tab'],
                         'source_sheet_id':origin['source_sheet_id'],'kind':'vacancy','name':vacancy,'count':count,
                         'detail':'Записи источников, не уникальные кандидаты'})
    dated_leave = [row for row in leave if re.fullmatch(r'\d{4}-\d{2}-\d{2}',row['start_date']) and re.fullmatch(r'\d{4}-\d{2}-\d{2}',row['end_date'])]
    today = datetime.now(timezone.utc).date().isoformat()
    upcoming = sorted((row for row in dated_leave if row['end_date'] >= today),key=lambda row:row['start_date'])
    shown_leave = upcoming[:6] or sorted(dated_leave,key=lambda row:row['start_date'],reverse=True)[:6]
    for row in shown_leave:
        overview.append({key:row[key] for key in ('id','source_id','source_tab','source_sheet_id','source_row','start_date','end_date','type','approval_status')} |
                        {'kind':'absence','name':row['employee_name'],'status':'Ближайшая запись' if upcoming else 'Последняя запись'})
    sections['overview'] = make_section('Сотрудники, заявки на отсутствие и подбор по проверенным HR-реестрам.', overview,
        [('name','Раздел','text'),('count','Записей','number'),('status','Покрытие','status'),('detail','Что показано','text')], ids, state='partial',
        metrics=[{'label':'Активные сотрудники','value':sum(norm(e['status']) == 'active' for e in employees)},
                 {'label':'На паузе','value':sum(norm(e['status']) == 'paused' for e in employees)},
                 {'label':'Записи отсутствий','value':len(leave),'detail':'Согласование не указано в реестре'},
                 {'label':'Записи подбора','value':len(recruitment),'detail':'Не уникальные люди; возможны повторы между источниками'}])
    analytics = [{'id':key,'source_id':sid,'name':label,'value':count,'detail':'Количество записей источника; не расчёт эффективности'} for key,label,count,sid in section_counts]
    sections['analytics'] = make_section('Проверяемое покрытие источников. Time-to-hire, конверсии и стоимость найма пока не вычисляются.', analytics,
        [('name','Показатель','text'),('value','Записей','number'),('detail','Определение','text')], ids, state='partial',
        notices=['Для конверсий нужны единые этапы, события переходов, правила дублей и сопоставленные рекламные расходы.'])
    public_sources = [{k:v for k,v in s.items() if k != 'tabs'} | {'tabs':[{k:v for k,v in t.items() if k not in {'values','links','number_formats'}} for t in s.get('tabs',[])]} for s in sources]
    return {'schema_version':1,'captured_at':raw['captured_at'],'sources':public_sources,'sections':sections}


def request(url, *, token=None, data=None):
    import certifi
    headers = {'User-Agent':'Estimate-HR-Preview/1.0'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request(url, data=data, headers=headers, method='POST' if data is not None else 'GET')
    with urllib.request.urlopen(req, timeout=25, context=ssl.create_default_context(cafile=certifi.where())) as response:
        body = response.read(40*1024*1024+1)
        if len(body) > 40*1024*1024:
            raise ValueError('source_too_large')
        return body


def service_account_token(path):
    # Reads an already supplied credential only. Does not create keys or grant access.
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    config = json.loads(Path(path).read_text())
    enc = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=')
    stamp = int(time.time())
    claims = {'iss':config['client_email'],'scope':'https://www.googleapis.com/auth/spreadsheets.readonly https://www.googleapis.com/auth/drive.readonly','aud':'https://oauth2.googleapis.com/token','iat':stamp,'exp':stamp+3600}
    unsigned = enc(b'{"alg":"RS256","typ":"JWT"}') + b'.' + enc(json.dumps(claims).encode())
    key = serialization.load_pem_private_key(config['private_key'].encode(), password=None)
    assertion = unsigned + b'.' + enc(key.sign(unsigned, padding.PKCS1v15(), hashes.SHA256()))
    data = urllib.parse.urlencode({'grant_type':'urn:ietf:params:oauth:grant-type:jwt-bearer','assertion':assertion.decode()}).encode()
    return json.loads(request('https://oauth2.googleapis.com/token',data=data))['access_token']


def fetch_source(source, token=None):
    from openpyxl import load_workbook
    ident = source['id']
    if ident not in SOURCE_ALLOWLIST:
        raise ValueError('source_not_allowed')
    # Official export only; no browser sessions or scraped cookies.
    url = f'https://www.googleapis.com/drive/v3/files/{ident}/export?mimeType=application%2Fvnd.openxmlformats-officedocument.spreadsheetml.sheet' if token else f'https://docs.google.com/spreadsheets/d/{ident}/export?format=xlsx'
    body = request(url,token=token)
    if not body.startswith(b'PK'):
        raise ValueError('not_xlsx')
    values_book = load_workbook(io.BytesIO(body), data_only=True)
    formulas_book = load_workbook(io.BytesIO(body), data_only=False)
    result = copy.deepcopy(source)
    export_titles = SOURCE_EXPORT_TITLES.get(ident,{})
    known = {export_titles.get(t['title'],t['title']):t for t in result.get('tabs',[])}
    if set(values_book.sheetnames) != set(known):
        # Metadata drift requires connector refresh or authenticated metadata.
        raise ValueError('tab_manifest_changed')
    stamp = now()
    for ws in values_book.worksheets:
        tab = known[ws.title]
        if ws.max_row * ws.max_column > 2_000_000:
            raise ValueError('source_too_large')
        tab['values'],tab['links'],tab['number_formats'] = [],{},{}
        for cells in ws.iter_rows():
            row = []
            for cell in cells:
                val = cell.value
                if isinstance(val,(datetime,date)):
                    val = val.isoformat()[:10]
                elif isinstance(val,datetime_time):
                    val = val.isoformat()
                elif isinstance(val,timedelta):
                    val = str(val)
                elif not isinstance(val,(str,int,float,bool,type(None))):
                    val = str(val)
                row.append(val)
                if val is not None and cell.number_format not in {'General','@'}:
                    tab['number_formats'][f'{cell.row}:{cell.column}'] = cell.number_format
                linked = formulas_book[ws.title].cell(cell.row,cell.column)
                link = linked.hyperlink.target if linked.hyperlink else None
                if not link and isinstance(linked.value,str) and linked.value.startswith('=HYPERLINK('):
                    match = re.match(r'=HYPERLINK\("([^\"]+)"',linked.value,re.I)
                    link = match.group(1) if match else None
                if link:
                    tab['links'][f'{cell.row}:{cell.column}'] = link
            while row and row[-1] is None:
                row.pop()
            tab['values'].append(row)
        while tab['values'] and not tab['values'][-1]:
            tab['values'].pop()
        protect_rows(next(t for t in source['tabs'] if t['sheet_id'] == tab['sheet_id']), tab)
        tab.update(read=True,read_at=stamp)
    result.update(state='ready',checked_at=stamp,last_success_at=stamp,mode='service_account_readonly' if token else 'public_export_readonly')
    result.pop('error',None)
    return result


def roster_source(source, sheets):
    if source['id'] != EMPLOYEES_ID:
        raise ValueError('source_not_allowed')
    result = copy.deepcopy(source)
    tabs = {tab['sheet_id']: tab for tab in result['tabs']}
    if not any(t['title'] == 'Main' for t in tabs.values()):
        raise ValueError('tab_manifest_changed')
    if len(sheets) != len(tabs) or {s['properties']['sheetId'] for s in sheets} != set(tabs):
        raise ValueError('tab_manifest_changed')
    stamp = now()
    for sheet in sheets:
        tab = tabs[sheet['properties']['sheetId']]
        if sheet['properties']['title'] != tab['title']:
            raise ValueError('tab_manifest_changed')
        data = sheet.get('data') or [{}]
        if len(data) != 1 or data[0].get('startRow') or data[0].get('startColumn'):
            raise ValueError('tab_manifest_changed')
        rows, links, formats = [], {}, {}
        for i, item in enumerate(data[0].get('rowData', []), 1):
            if i > 100000 or len(item.get('values', [])) > 2000:
                raise ValueError('source_too_large')
            row = []
            for j, cell in enumerate(item.get('values', []), 1):
                key = f'{i}:{j}'
                fmt = cell.get('effectiveFormat', {}).get('numberFormat', {})
                raw = cell.get('effectiveValue', {})
                value = cell.get('formattedValue', raw.get('stringValue'))
                if 'errorValue' in raw and tab['title'] == 'Main' and j <= 11:
                    raise ValueError('invalid_register')
                if fmt.get('type') in ('DATE', 'DATE_TIME') and 'numberValue' in raw:
                    value = (date(1899, 12, 30) + timedelta(days=int(raw['numberValue']))).isoformat()
                if value is not None and fmt.get('pattern'):
                    formats[key] = fmt['pattern']
                if cell.get('hyperlink'):
                    links[key] = cell['hyperlink']
                row.append(value)
            while row and row[-1] is None:
                row.pop()
            rows.append(row)
        while rows and not rows[-1]:
            rows.pop()
        protect_rows(tab, {'values': rows})
        if tab['title'] == 'Main':
            before = tab.get('values') or [[]]
            if not rows or [norm(x) for x in rows[0][:11]] != [norm(x) for x in before[0][:11]]:
                raise ValueError('tab_manifest_changed')
            if not any(r and text(r[0]) for r in rows[1:]):
                raise ValueError('empty_export')
        tab.update(values=rows, links=links, number_formats=formats, read=True, read_at=stamp)
    result.update(state='ready', checked_at=stamp, last_success_at=stamp, mode='sheets_readonly')
    result.pop('error', None)
    return result


def select_sources(raw, groups, *, full=False, authenticated=False, clock=None, roster=False):
    """Prioritize two operational sheets. Rotate the oldest recruiting books in bounded batches."""
    current = clock or datetime.now(timezone.utc)
    priority, candidates = [], []
    for source in raw.get('sources', []):
        ident = source['id']
        group = {EMPLOYEES_ID: 'employees', VACATIONS_ID: 'leave'}.get(ident, 'recruitment')
        if group not in groups or ident not in SOURCE_ALLOWLIST:
            continue
        if not authenticated and not (roster and ident == EMPLOYEES_ID) and (
                source.get('mode') in ('connector_readonly', 'sheets_readonly') or source.get('error') in ACCESS_ERRORS):
            continue
        checked = _timestamp(source.get('checked_at'))
        if checked and timedelta(0) <= current - checked < timedelta(seconds=CHECK_TTL):
            continue
        if group == 'recruitment':
            candidates.append((checked or datetime.min.replace(tzinfo=timezone.utc), ident))
        else:
            priority.append(ident)
    candidates.sort()
    return priority + [ident for _, ident in (candidates if full else candidates[:4])]


def refresh(raw, token=None, selected=None, roster=False):
    sources = raw.get('sources',[])
    indexed = {item['id']: item for item in sources}
    targets = [indexed[i] for i in selected] if selected is not None else sources
    def one(source):
        # The connector is a separate authenticated reader. Do not mark fresh private
        # data as failed just because an anonymous export cannot access the same file.
        if not token and not (roster and source['id'] == EMPLOYEES_ID) and source.get('mode') == 'connector_readonly':
            last = _timestamp(source.get('last_success_at'))
            if last and datetime.now(timezone.utc) - last <= timedelta(days=1):
                return source
        try:
            if roster and source['id'] == EMPLOYEES_ID:
                from app.services.hr_roster_google import read
                return roster_source(source, asyncio.run(read()))
            return fetch_source(source,token)
        except (urllib.error.URLError, ValueError, OSError, KeyError) as exc:
            saved = copy.deepcopy(source)
            code = f'http_{exc.code}' if isinstance(exc,urllib.error.HTTPError) else type(exc).__name__
            if isinstance(exc, ValueError) and str(exc) in {'tab_manifest_changed','empty_export','source_too_large',
                                                          'reconnect','http_401','http_403','http_404','http_429','network'}:
                code = str(exc)
            saved.update(checked_at=now(),state='stale' if source.get('last_success_at') else 'unavailable',error=code)
            return saved
        except Exception:
            saved = copy.deepcopy(source)
            saved.update(checked_at=now(),state='stale',error='source_read_failed')
            return saved
    with ThreadPoolExecutor(max_workers=4) as pool:
        updated = {s['id']: s for s in pool.map(one,targets)}
    # Per-source successful timestamps remain authoritative, especially partial refresh.
    return {**raw,'sources':[updated.get(s['id'], s) for s in sources],'last_refresh_at':now()}


def run_group(directory, groups, full, token):
    try:
        raw = json.loads((directory / 'raw.json').read_text())
        roster = False
        if 'employees' in groups and not token:
            # Public-only CLI runs need neither database settings nor Google credentials.
            storage = Path(os.environ.get('STORAGE_PATH') or directory.parent)
            if (storage / 'hr-private' / 'roster-grant.json').is_file():
                from app.services.hr_roster_google import private
                roster = private('grant').is_file()
        selected = select_sources(raw, groups, full=full, authenticated=bool(token), roster=roster)
        if selected:
            publish_automatic(directory, raw, refresh(raw, token, selected, roster=roster), build_snapshot)
        elif not (directory / 'health.json').exists():
            publish_automatic(directory, raw, raw, build_snapshot)
    finally:
        complete_groups(directory, groups)


def watch(directory, interval, *, stop=None):
    # One supervisor and volume lock. Slow recruitment exports must never hold
    # a leave or roster check in the queue. Only publication is serialized.
    lanes = ({'leave', 'employees'}, {'recruitment'})
    jobs = {}
    next_full = {i: 0 for i in range(len(lanes))}
    token, expires = None, 0
    with ThreadPoolExecutor(max_workers=len(lanes)) as pool:
        while stop is None or not stop.is_set():
            for index, lane in enumerate(lanes):
                if index in jobs:
                    if not jobs[index].done():
                        continue
                    jobs.pop(index).result()
                full = time.monotonic() >= next_full[index]
                groups = pending_groups(directory, full, lane)
                if not groups:
                    continue
                key_path = os.environ.get('HR_PREVIEW_GOOGLE_SERVICE_ACCOUNT_FILE')
                if key_path and time.monotonic() >= expires:
                    try:
                        token = service_account_token(key_path)
                        expires = time.monotonic() + 3300
                    except Exception:
                        token, expires = None, time.monotonic() + 60
                jobs[index] = pool.submit(run_group, directory, groups, full, token)
                if full:
                    next_full[index] = time.monotonic() + interval
            time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--data-dir',type=Path,default=DEFAULT_DIR)
    parser.add_argument('--refresh',action='store_true',help='Read official Google exports once')
    parser.add_argument('--watch',action='store_true',help='Refresh every interval; Ctrl-C stops')
    parser.add_argument('--interval',type=int,default=300)
    args = parser.parse_args()
    if args.interval < 60:
        parser.error('Minimum interval is 60 seconds')
    import fcntl
    args.data_dir.mkdir(parents=True,exist_ok=True,mode=0o700)
    # A contender must not truncate the active owner's PID before acquiring flock.
    with (args.data_dir / 'sync.lock').open('a+') as lock:
        try:
            fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except BlockingIOError:
            parser.error('Another HR refresh worker is already running')
        lock.seek(0)
        lock.truncate()
        lock.write(str(os.getpid()))
        lock.flush()
        if args.watch:
            watch(args.data_dir, args.interval)
        if args.refresh:
            raw = json.loads((args.data_dir / 'raw.json').read_text())
            token = None
            key_path = os.environ.get('HR_PREVIEW_GOOGLE_SERVICE_ACCOUNT_FILE')
            if key_path:
                try:
                    token = service_account_token(key_path)
                except Exception:
                    print('Service authentication failed; retrying public reads.',file=sys.stderr)
            raw = publish_automatic(args.data_dir, raw, refresh(raw,token), build_snapshot)
        else:
            with publication(args.data_dir) as raw:
                publish(args.data_dir, raw, build_snapshot)
        print(json.dumps({'books':len(raw['sources']), 'state_counts':dict(Counter(s.get('state') for s in raw['sources'])), 'snapshot_written':True}))
    return 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(0)
