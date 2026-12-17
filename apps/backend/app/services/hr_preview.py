"""Section-scoped, read-only projections of private HR source snapshots.

This module never contacts or modifies a source service. A separate read-only
collector may atomically replace the server-side snapshot. Source data is
untrusted: neither arbitrary fields nor arbitrary URLs cross this boundary.
"""
from __future__ import annotations

import hashlib
import io
import json
import math
import os
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Lock
from urllib.parse import quote, urlsplit

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from app.services.hr_preview_sources import SOURCE_ALLOWLIST

SECTIONS = ('overview', 'recruitment', 'employees', 'leave', 'documents',
            'onboarding', 'compensation', 'analytics', 'settings')
TITLES = dict(zip(SECTIONS, ('Обзор', 'Подбор', 'Сотрудники', 'Отпуска', 'Документы',
                           'Адаптация', 'Начисления', 'Аналитика', 'Источники')))
STATES = {'ready', 'partial', 'unavailable', 'error'}
MAX_BYTES = 32 * 1024 * 1024
MAX_ROWS = 25000
_CONTROL_CHARS = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')
_READ_LOCK = Lock()
_snapshot = None
BASE_FIELDS = {'id', 'source_id', 'source_tab', 'source_sheet_id', 'source_row', 'source_url'}
FIELDS = {
    'overview': {'name', 'status', 'detail', 'count', 'updated_at', 'kind', 'start_date',
                 'end_date', 'type', 'approval_status'},
    'recruitment': {'name', 'vacancy', 'stage', 'raw_status', 'status', 'source_created_at',
                    'phone', 'email', 'telegram', 'notes', 'source', 'location', 'test_task',
                    'portfolio_url', 'recruiter', 'hiring_manager', 'employment', 'requirements', 'source_fields'},
    'employees': {'name', 'title', 'role', 'department', 'status', 'location', 'employment',
                  'start_date', 'end_date', 'working_hours', 'manager', 'phone', 'email', 'telegram'},
    'leave': {'employee_name', 'name', 'department', 'title', 'start_date', 'end_date', 'type',
              'approval_status', 'status', 'days', 'hours', 'paid', 'notes', 'requested_at',
              'balance', 'allowance', 'used', 'unit', 'year', 'raw_value'},
    'documents': {'employee_name', 'name', 'url', 'type', 'status', 'notes'},
    'onboarding': {'employee_name', 'name', 'status', 'owner', 'due_date', 'completed_at', 'notes'},
    'compensation': {'employee_name', 'name', 'period', 'status', 'currency', 'amount', 'unit', 'notes'},
    'analytics': {'name', 'label', 'metric', 'value', 'count', 'status', 'period', 'detail'},
    'settings': {'name', 'title', 'status', 'updated_at', 'checked_at', 'last_success_at',
                 'mode', 'tabs', 'detail', 'row_count'},
}


class SnapshotInvalid(ValueError):
    pass


def _text(value, limit=20000):
    if value is None:
        return None
    if isinstance(value, (str, int, float, bool)):
        if isinstance(value, float) and not math.isfinite(value):
            return None
        return _CONTROL_CHARS.sub('', str(value))[:limit]
    return None


def _scalar(value):
    if isinstance(value, bool) or value is None:
        return value
    if isinstance(value, (int, float)):
        try:
            return value if math.isfinite(value) else None
        except OverflowError:
            return None
    return _text(value)


def _timestamp(value):
    if not isinstance(value, str):
        return None
    try:
        dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
        if dt.tzinfo is None:
            return None
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _source_fields(value):
    if not isinstance(value, list):
        return []
    result = []
    for item in value[:50]:
        if not isinstance(item, dict):
            continue
        label = _text(item.get('label'), 160)
        answer = _text(item.get('value'), 2000)
        if label and answer:
            result.append({'label': label, 'value': answer})
    return result


def _document_url(value):
    """Only existing Google document links are exposed by this pilot."""
    if not isinstance(value, str) or len(value) > 4000 or any(c in value for c in '\r\n\t'):
        return None
    try:
        url = urlsplit(value)
        if url.scheme == 'https' and url.hostname in {'drive.google.com', 'docs.google.com'} and not url.username and not url.password and url.port in (None, 443):
            return value
    except ValueError:
        pass
    return None


def _source_url(ident, sheet_id=None, row=None):
    url = f'https://docs.google.com/spreadsheets/d/{ident}/edit'
    if isinstance(sheet_id, int) and not isinstance(sheet_id, bool) and sheet_id >= 0:
        url += f'#gid={sheet_id}'
        if isinstance(row, int) and not isinstance(row, bool) and 0 < row <= 1000000:
            url += f'&range=A{row}'
    return url


def _empty(section, state, notice):
    return {'schema_version': 1, 'section': section, 'title': TITLES[section], 'state': state,
            'mode': 'snapshot', 'captured_at': None, 'as_of': None, 'checked_at': None, 'source_updated_at': None,
            'stale': False, 'sources': [], 'summary': '', 'columns': [], 'rows': [],
            'metrics': [], 'notices': [notice]}


def _read(path):
    # One parsed snapshot per process, never a user response. Open under the
    # lock to prevent concurrent readers caching an older generation last.
    # Checking the actual descriptor also avoids a stat/open race on replace.
    global _snapshot
    path = Path(path)
    with _READ_LOCK:
        try:
            with path.open('rb') as stream:
                stat = os.fstat(stream.fileno())
                if stat.st_size > MAX_BYTES:
                    raise SnapshotInvalid('Snapshot exceeds the supported size.')
                key = (path, stat.st_dev, stat.st_ino, stat.st_ctime_ns, stat.st_mtime_ns, stat.st_size)
                if _snapshot is None or _snapshot[0] != key:
                    _snapshot = None  # Drop the old parse before allocating the next.
                    _snapshot = (key, _parse(stream.read(MAX_BYTES + 1)))
                return _snapshot[1]
        except (OSError, SnapshotInvalid):
            _snapshot = None
            raise


def _parse(raw):
    if len(raw) > MAX_BYTES:
        raise SnapshotInvalid('Snapshot exceeds the supported size.')
    try:
        data = json.loads(raw)
    except (ValueError, UnicodeDecodeError, RecursionError) as exc:
        raise SnapshotInvalid('Invalid snapshot.') from exc
    if not isinstance(data, dict) or data.get('schema_version') != 1 or not isinstance(data.get('sections'), dict) or not isinstance(data.get('sources'), list):
        raise SnapshotInvalid('Unsupported snapshot schema.')
    if not _timestamp(data.get('captured_at')):
        raise SnapshotInvalid('Snapshot capture time is missing.')
    return data


SOURCE_PROBLEMS = {
    'access': 'Google требует входа',
    'changed_tabs': 'Изменились вкладки',
    'empty_export': 'Google вернул пустые данные',
    'too_large': 'Файл слишком большой',
    'rate_limit': 'Google ограничил частоту чтения',
    'network': 'Нет связи с Google',
    'reconnect': 'Требуется повторный вход в Google',
    'read_failed': 'Ошибка чтения таблицы',
    'delayed': 'Нет обновлений за сутки',
}


def _source_health(item, clock, captured):
    """Never expose provider responses, exception strings or access credentials."""
    state = item.get('state')
    if not isinstance(state, str) or state not in STATES | {'stale'}:
        state = 'ready'
    error = item.get('error')
    code = {
        'http_401': 'access', 'http_403': 'access', 'http_404': 'access',
        'network': 'network', 'reconnect': 'reconnect', 'http_429': 'rate_limit',
        'tab_manifest_changed': 'changed_tabs', 'empty_export': 'empty_export',
        'source_too_large': 'too_large', 'URLError': 'network', 'TimeoutError': 'network',
    }.get(error) if isinstance(error, str) else None
    if not code and (error or state in {'stale', 'error', 'unavailable'}):
        code = 'read_failed'
    # Only scheduled reads can miss a daily refresh. A successful manual import
    # has a real as-of date, and no promise that the server will poll it.
    imported = item.get('mode') == 'connector_readonly' and _timestamp(item.get('last_success_at'))
    if not code and not imported and clock - (_timestamp(item.get('last_success_at')) or captured) > timedelta(days=1):
        code = 'delayed'
    if code and state in {'ready', 'partial'}:
        state = 'stale'
    manual = item.get('mode') == 'connector_readonly' or code == 'access'
    return {'state': state, 'sync_mode': 'manual' if manual else 'automatic',
            'error_code': code, 'error': SOURCE_PROBLEMS.get(code)}


def section_stamp(snapshot, section, *, clock=None):
    """Changes to check times alone do not invalidate the large recruitment view."""
    now = clock or datetime.now(timezone.utc)
    captured = _timestamp(snapshot['captured_at'])
    projection = snapshot['sections'][section]
    sources = [s for s in snapshot['sources'] if s['id'] in projection['source_ids']]
    metadata = []
    success = []
    for source in sources:
        health = _source_health(source, now, captured)
        stamp = _timestamp(source.get('last_success_at'))
        if stamp:
            success.append(stamp)
        metadata.append((source['id'], health, source.get('updated_at'),
                         source.get('last_success_at') if health['sync_mode'] == 'manual' else None,
                         [(t['sheet_id'], t['title']) for t in source['tabs']]))
    if section == 'settings':
        projection = {**projection, 'rows': [{k: v for k, v in row.items() if k not in {'checked_at', 'last_success_at'}}
                                             for row in projection['rows']]}
    encoded = json.dumps([metadata, projection], separators=(',', ':'), ensure_ascii=False).encode()
    return {'version': hashlib.sha256(encoded).hexdigest()[:24],
            'checked_at': max(success).isoformat() if success else None,
            'readings': {s['id']: s.get('last_success_at') for s in sources if _timestamp(s.get('last_success_at'))}}


def _sources(data, ids, clock, captured):
    result = []
    for item in data['sources']:
        if not isinstance(item, dict):
            continue
        ident = item.get('id')
        if not isinstance(ident, str) or ident not in SOURCE_ALLOWLIST or ident not in ids:
            continue
        tabs = []
        for tab in item.get('tabs', [])[:100] if isinstance(item.get('tabs'), list) else []:
            if isinstance(tab, str):
                tabs.append({'title': tab[:160], 'sheet_id': None})
            elif isinstance(tab, dict) and isinstance(tab.get('title'), str):
                sid = tab.get('sheet_id', tab.get('sheetId'))
                tabs.append({'title': tab['title'][:160], 'sheet_id': sid if isinstance(sid, int) and sid >= 0 else None})
        result.append({'id': ident, 'title': SOURCE_ALLOWLIST[ident], 'url': _source_url(ident),
                       'tabs': tabs, 'updated_at': _text(item.get('updated_at'), 100),
                       'checked_at': _text(item.get('checked_at'), 100),
                       'last_success_at': _text(item.get('last_success_at'), 100),
                       **_source_health(item, clock, captured)})
    return result


def get_section(path, section, *, now=None):
    if section not in SECTIONS:
        raise KeyError(section)
    try:
        data = _read(path)
    except FileNotFoundError:
        return _empty(section, 'unavailable', 'Источник ещё не загружен. Данные раздела отсутствуют.')
    except (OSError, SnapshotInvalid):
        return _empty(section, 'error', 'Сохранённые данные сейчас недоступны. Повторите чтение позже.')
    item = data['sections'].get(section)
    if not isinstance(item, dict):
        return _empty(section, 'unavailable', 'Для этого раздела ещё нет проверенных исходных данных.')
    rows = item.get('rows', [])
    if not isinstance(rows, list) or len(rows) > MAX_ROWS:
        return _empty(section, 'error', 'Сохранённые данные раздела имеют неподдерживаемый формат.')
    ids = item.get('source_ids', [])
    if not isinstance(ids, list):
        ids = []
    ids = {x for x in ids if isinstance(x, str) and x in SOURCE_ALLOWLIST}
    captured = _timestamp(data['captured_at'])
    clock = now or datetime.now(timezone.utc)
    sources = _sources(data, ids, clock, captured)
    source_map = {s['id']: s for s in sources}
    allowed = BASE_FIELDS | FIELDS[section]
    clean = []
    dropped = 0
    for row in rows:
        if not isinstance(row, dict) or not isinstance(row.get('source_id'), str) or row['source_id'] not in source_map:
            dropped += 1
            continue
        out = {key: _scalar(value) for key, value in row.items() if key in allowed and key != 'source_url'}
        if section == 'settings':
            out['status'] = source_map[row['source_id']]['state']
        if section == 'recruitment' and 'source_fields' in row:
            out['source_fields'] = _source_fields(row['source_fields'])
        for key in ('url', 'portfolio_url'):
            if key in out:
                out[key] = _document_url(out[key])
        sid = out.get('source_sheet_id')
        if sid is None:
            sid = next((t['sheet_id'] for t in source_map[row['source_id']]['tabs'] if t['title'] == out.get('source_tab')), None)
            out['source_sheet_id'] = sid
        out['source_url'] = _source_url(row['source_id'], sid, out.get('source_row'))
        clean.append(out)
    columns = []
    seen = set()
    for col in item.get('columns', []) if isinstance(item.get('columns'), list) else []:
        if not isinstance(col, dict) or not isinstance(col.get('key'), str) or col['key'] not in allowed or col['key'] in seen:
            continue
        seen.add(col['key'])
        columns.append({'key': col['key'], 'label': _text(col.get('label'), 160) or col['key'],
                        'type': col.get('type') if isinstance(col.get('type'), str) and col['type'] in {'text', 'number', 'date', 'status', 'url'} else 'text'})
    metrics = []
    for metric in item.get('metrics', [])[:50] if isinstance(item.get('metrics'), list) else []:
        if isinstance(metric, dict) and isinstance(metric.get('label'), str):
            metrics.append({'label': metric['label'][:160], 'value': _scalar(metric.get('value')),
                            'detail': _text(metric.get('detail'), 1000)})
    notices = [n[:2000] for n in item.get('notices', [])[:30] if isinstance(n, str)] if isinstance(item.get('notices'), list) else []
    state = item.get('state') if isinstance(item.get('state'), str) and item['state'] in STATES else 'partial'
    if rows and not clean:
        state = 'error'
    elif dropped:
        state = 'partial'
    if dropped:
        notices.append('Некоторые строки не показаны: их происхождение не подтверждено.')
    as_of = min((_timestamp(s['last_success_at']) or captured for s in sources), default=captured)
    checked = [_timestamp(s['checked_at']) for s in sources if _timestamp(s['checked_at'])]
    stale = bool(data.get('stale') or item.get('stale') or (sources and clock - as_of > timedelta(hours=24))
                 or any(s['state'] in {'stale', 'error', 'unavailable'} for s in sources))
    if stale:
        notices.append('Даты последнего чтения указаны в источниках.')
    if state == 'unavailable':
        clean, columns, metrics = [], [], []
    updated = [s['updated_at'] for s in sources if _timestamp(s['updated_at'])]
    version = data['versions'].get(section) if isinstance(data.get('versions'), dict) else None
    return {'schema_version': 1, 'section': section, 'title': TITLES[section], 'state': state,
            'version': version if isinstance(version, str) else None,
            'mode': 'snapshot', 'captured_at': captured.isoformat(), 'as_of': as_of.isoformat(),
            'checked_at': max(checked).isoformat() if checked else None,
            'source_updated_at': max(updated, key=_timestamp) if updated else None,
            'stale': stale, 'sources': sources, 'summary': _text(item.get('summary'), 4000) or '',
            'columns': columns, 'rows': clean, 'metrics': metrics, 'notices': list(dict.fromkeys(notices))}


def export_section(payload):
    """Export only the already projected section; never the underlying snapshot."""
    if payload['state'] in {'unavailable', 'error'} or not (payload['rows'] or payload['metrics']):
        raise ValueError('В этом разделе пока нет данных для выгрузки.')
    book = Workbook()
    sheet = book.active
    sheet.title = TITLES[payload['section']]
    sheet.sheet_view.showGridLines = False

    def literal(row, col, value):
        c = sheet.cell(row, col, value)
        if isinstance(value, str):
            c.data_type = 's'
        c.alignment = Alignment(vertical='top', wrap_text=True)
        return c

    literal(1, 1, 'HR · ' + TITLES[payload['section']]).font = Font(bold=True, size=14)
    literal(2, 1, 'Сохранённая копия · ' + str(payload['as_of'] or 'Дата неизвестна'))
    literal(3, 1, 'Актуальность требует проверки' if payload['stale'] else 'Данные из сохранённого снимка источников')
    cursor = 5
    for metric in payload['metrics']:
        literal(cursor, 1, metric['label'])
        literal(cursor, 2, metric['value'])
        literal(cursor, 3, metric.get('detail'))
        cursor += 1
    cursor += 1
    columns = [c for c in payload['columns'] if c['key'] in BASE_FIELDS | FIELDS[payload['section']]]
    if not columns and payload['rows']:
        columns = [{'key': key, 'label': key} for key in payload['rows'][0] if key in FIELDS[payload['section']]]
    if payload['section'] == 'recruitment' and any(row.get('source_fields') for row in payload['rows']):
        columns = [c for c in columns if c['key'] != 'source_fields']
        longest = max(len('\n\n'.join(f"{f['label']}: {f['value']}" for f in _source_fields(row.get('source_fields')))) for row in payload['rows'])
        parts = max(1, math.ceil(longest / 32000))
        columns.extend({'key': 'source_fields', 'part': part, 'label': 'Ответы анкеты и дополнительные заметки' + (f' · {part + 1}' if parts > 1 else '')} for part in range(parts))
    header = cursor
    for ci, column in enumerate(columns, 1):
        c = literal(header, ci, column['label'])
        c.font = Font(bold=True, color='FFFFFF')
        c.fill = PatternFill('solid', fgColor='374B43')
        sheet.column_dimensions[get_column_letter(ci)].width = 26
    for row in payload['rows']:
        cursor += 1
        for ci, column in enumerate(columns, 1):
            value = row.get(column['key'])
            if column['key'] == 'source_fields':
                start = column.get('part', 0) * 32000
                value = '\n\n'.join(f"{f['label']}: {f['value']}" for f in _source_fields(value))[start:start + 32000]
            literal(cursor, ci, value)
    if columns:
        sheet.freeze_panes = f'A{header + 1}'
        sheet.auto_filter.ref = f'A{header}:{get_column_letter(len(columns))}{max(header, cursor)}'
    cursor += 3
    for notice in payload['notices']:
        literal(cursor, 1, notice)
        cursor += 1
    for source in payload['sources']:
        literal(cursor, 1, source['title'])
        literal(cursor, 2, source['url'])
        cursor += 1
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def export_filename(section):
    return f'attachment; filename="HR {section}.xlsx"; filename*=UTF-8\'\'{quote("HR " + TITLES[section] + ".xlsx")}'
