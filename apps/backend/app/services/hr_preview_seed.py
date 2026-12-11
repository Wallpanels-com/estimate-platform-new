"""One-time local snapshot provisioning. Never contacts Google or replaces data."""
from __future__ import annotations

import ctypes
import errno
import importlib.util
import json
import math
import os
import shutil
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

from app.services.hr_preview import BASE_FIELDS, FIELDS, MAX_BYTES, MAX_ROWS, SECTIONS, STATES, _timestamp
from app.services.hr_preview_sources import SOURCE_ALLOWLIST

MAX_UPLOAD_BYTES = 64 * 1024 * 1024
SOURCE_KEYS = {'id', 'title', 'updated_at', 'locale', 'tabs', 'checked_at', 'last_success_at', 'state', 'error', 'mode'}
TAB_KEYS = {'title', 'sheet_id', 'rows', 'columns', 'values', 'links', 'number_formats', 'read', 'read_at'}


class SeedError(ValueError):
    def __init__(self, status: int, message: str):
        self.status = status
        super().__init__(message)


def require(condition):
    if not condition:
        raise SeedError(422, 'Invalid HR seed bundle. No data was written.')


def integer(value, minimum=0, maximum=100000):
    return type(value) is int and minimum <= value <= maximum


def scalar(value):
    return value is None or isinstance(value, (str, bool)) or (type(value) in (int, float) and math.isfinite(value))


def string(value, limit=100000):
    return isinstance(value, str) and len(value) <= limit


def validate_sources(sources, *, raw=False, manifest=False):
    require(isinstance(sources, list) and len(sources) == len(SOURCE_ALLOWLIST))
    ids, tabs_by_source, cell_count = set(), {}, 0
    for source in sources:
        require(isinstance(source, dict) and set(source) <= SOURCE_KEYS)
        ident = source.get('id')
        require(isinstance(ident, str) and ident in SOURCE_ALLOWLIST and ident not in ids)
        ids.add(ident)
        require(source.get('title') == SOURCE_ALLOWLIST[ident])
        for key in ('updated_at', 'checked_at', 'last_success_at'):
            require(source.get(key) is None or _timestamp(source[key]) is not None)
        for key in ('locale', 'error', 'mode'):
            require(source.get(key) is None or string(source[key], 200))
        require(source.get('state') is None or source['state'] in {'ready', 'partial', 'stale', 'unavailable', 'error'})
        tabs = source.get('tabs')
        require(isinstance(tabs, list) and 1 <= len(tabs) <= 200)
        seen, titles = {}, set()
        for tab in tabs:
            require(isinstance(tab, dict) and set(tab) <= TAB_KEYS)
            sheet_id, title = tab.get('sheet_id'), tab.get('title')
            require(integer(sheet_id, maximum=2147483647) and sheet_id not in seen)
            require(string(title, 100) and title and title not in titles)
            require(integer(tab.get('rows'), 1) and integer(tab.get('columns'), 1, 2000))
            require(tab.get('read_at') is None or _timestamp(tab['read_at']) is not None)
            require(tab.get('read') is None or type(tab['read']) is bool)
            seen[sheet_id], _ = title, titles.add(title)
            if not raw:
                require(not ({'values', 'links', 'number_formats'} & set(tab)))
                continue
            values = tab.get('values', [])
            require(isinstance(values, list) and len(values) <= 100000)
            for row in values:
                require(isinstance(row, list) and len(row) <= 2000)
                cell_count += len(row)
                require(cell_count <= 4_000_000)
                require(all(scalar(v) and (not isinstance(v, str) or len(v) <= 100000) for v in row))
            for key in ('links', 'number_formats'):
                extra = tab.get(key, {})
                require(isinstance(extra, dict) and len(extra) <= 100000)
                require(all(isinstance(k, str) and k.count(':') == 1 and all(p.isdigit() for p in k.split(':'))
                            and string(v, 10000) for k, v in extra.items()))
        tabs_by_source[ident] = seen
    require(ids == set(SOURCE_ALLOWLIST))
    return tabs_by_source


def validate_bundle(bundle):
    require(isinstance(bundle, dict) and set(bundle) == {'manifest', 'raw', 'snapshot'})
    raw, snapshot = bundle['raw'], bundle['snapshot']
    manifest_tabs = validate_sources(bundle['manifest'], manifest=True)
    require(isinstance(raw, dict) and set(raw) <= {'schema_version', 'captured_at', 'sources', 'last_refresh_at'})
    require(raw.get('schema_version') == 1 and _timestamp(raw.get('captured_at')) is not None)
    require(raw.get('last_refresh_at') is None or _timestamp(raw['last_refresh_at']) is not None)
    tabs = validate_sources(raw.get('sources'), raw=True)
    require(tabs == manifest_tabs)
    require(isinstance(snapshot, dict) and set(snapshot) == {'schema_version', 'captured_at', 'sources', 'sections'})
    require(snapshot['schema_version'] == 1 and snapshot['captured_at'] == raw['captured_at'])
    require(validate_sources(snapshot['sources']) == tabs)
    sections = snapshot['sections']
    require(isinstance(sections, dict) and set(sections) == set(SECTIONS))
    for key, section in sections.items():
        require(isinstance(section, dict) and set(section) <= {'state', 'source_ids', 'summary', 'columns', 'rows', 'metrics', 'notices'})
        require(section.get('state') in STATES and string(section.get('summary', ''), 20000))
        source_ids = section.get('source_ids', [])
        require(isinstance(source_ids, list) and all(isinstance(s, str) and s in tabs for s in source_ids))
        rows, columns = section.get('rows'), section.get('columns')
        require(isinstance(rows, list) and len(rows) <= MAX_ROWS and isinstance(columns, list) and len(columns) <= 100)
        allowed = BASE_FIELDS | FIELDS[key]
        for column in columns:
            require(isinstance(column, dict) and set(column) <= {'key', 'label', 'type'})
            require(column.get('key') in allowed and string(column.get('label'), 200))
            require(column.get('type', 'text') in {'text', 'number', 'date', 'status', 'url'})
        for row in rows:
            require(isinstance(row, dict) and set(row) <= allowed)
            sid = row.get('source_id')
            require(isinstance(sid, str) and sid in source_ids)
            if 'source_sheet_id' in row:
                gid = row['source_sheet_id']
                require(integer(gid, maximum=2147483647) and gid in tabs[sid])
                require(row.get('source_tab') == tabs[sid][gid])
            if 'source_row' in row:
                require(integer(row['source_row'], 1))
            for field, value in row.items():
                if field == 'source_fields':
                    require(key == 'recruitment' and isinstance(value, list) and len(value) <= 50)
                    require(all(isinstance(f, dict) and set(f) == {'label', 'value'} and string(f['label'], 160)
                                and string(f['value'], 2000) for f in value))
                else:
                    require(scalar(value) and (not isinstance(value, str) or len(value) <= 100000))
        notices, metrics = section.get('notices', []), section.get('metrics', [])
        require(isinstance(notices, list) and len(notices) <= 100 and all(string(n, 20000) for n in notices))
        require(isinstance(metrics, list) and len(metrics) <= 100)
        require(all(isinstance(m, dict) and set(m) <= {'label', 'value', 'detail'} and string(m.get('label'), 200)
                    and scalar(m.get('value')) and string(m.get('detail', ''), 20000) for m in metrics))
    return raw


def rebuild_snapshot(raw):
    # Fixed, packaged application code; the upload cannot select a module or URL.
    parser_path = Path(__file__).resolve().parents[4] / 'scripts' / 'hr_preview_sync.py'
    spec = importlib.util.spec_from_file_location('_hr_preview_seed_parser', parser_path)
    if spec is None or spec.loader is None:
        raise SeedError(503, 'HR source parser is unavailable.')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.build_snapshot(raw)


def rename_new_directory(source: Path, target: Path):
    """Atomic no-replace rename, including an empty competing target directory."""
    libc = ctypes.CDLL(None, use_errno=True)
    if sys.platform.startswith('linux') and hasattr(libc, 'renameat2'):
        rc = libc.renameat2(-100, os.fsencode(source), -100, os.fsencode(target), 1)
    elif sys.platform == 'darwin' and hasattr(libc, 'renamex_np'):
        rc = libc.renamex_np(os.fsencode(source), os.fsencode(target), 4)
    else:
        raise SeedError(503, 'Atomic HR provisioning is unavailable on this host.')
    if rc:
        code = ctypes.get_errno()
        if code in (errno.EEXIST, errno.ENOTEMPTY):
            raise SeedError(409, 'HR data directory already exists; replacement is prohibited.')
        raise SeedError(503, 'HR provisioning could not finish atomically.')


def provision_seed(snapshot_path, bundle):
    target_file = Path(snapshot_path)
    if target_file.name != 'snapshot.json':
        raise SeedError(503, 'HR snapshot path must use snapshot.json for initial provisioning.')
    destination = target_file.parent.absolute()
    if destination.exists() or destination.is_symlink():
        raise SeedError(409, 'HR data directory already exists; replacement is prohibited.')
    raw = validate_bundle(bundle)
    snapshot = rebuild_snapshot(raw)
    # Revalidate the server-built projection too; uploaded projections are never used.
    validate_bundle({**bundle, 'snapshot': snapshot})
    files = {'manifest.json': bundle['manifest'], 'raw.json': raw, 'snapshot.json': snapshot,
             'seed.json': {'schema_version': 1, 'seeded_at': datetime.now(timezone.utc).isoformat(), 'sources': len(raw['sources'])}}
    encoded = {name: json.dumps(data, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode() for name, data in files.items()}
    require(len(encoded['snapshot.json']) <= MAX_BYTES)
    destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    staging = Path(tempfile.mkdtemp(prefix='.hr-preview-seed-', dir=destination.parent))
    try:
        os.chmod(staging, 0o700)
        for name, content in encoded.items():
            fd = os.open(staging / name, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(fd, 'wb') as stream:
                stream.write(content)
                stream.flush()
                os.fsync(stream.fileno())
        rename_new_directory(staging, destination)
        fd = os.open(destination.parent, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    finally:
        if staging.exists():
            shutil.rmtree(staging)
    return {'status': 'seeded', 'sources': len(raw['sources']), 'sections': len(SECTIONS),
            'captured_at': raw['captured_at'], 'mode': 'snapshot', 'source_writes': False}
