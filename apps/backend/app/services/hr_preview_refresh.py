"""Serialize local HR publications, including read-only Drive connector reads."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import tempfile
import time

from app.services.hr_preview import MAX_BYTES, MAX_ROWS, _timestamp, section_stamp
from app.services.hr_preview_seed import SeedError, rebuild_snapshot, require, validate_sources
from app.services.hr_preview_sources import SOURCE_ALLOWLIST, EMPLOYEES_ID, VACATIONS_ID

CONNECTOR_LIMIT = 4 * 1024 * 1024
ACCESS_ERRORS = {'http_401', 'http_403'}
CHECK_TTL = 15
GROUPS = ('employees', 'leave', 'recruitment')
SECTION_GROUPS = {
    'overview': GROUPS, 'analytics': GROUPS, 'settings': GROUPS,
    'employees': ('employees',), 'documents': ('employees',),
    'leave': ('leave',), 'recruitment': ('recruitment',),
    'onboarding': (), 'compensation': (),
}


def request_check(snapshot_path, section, check_only=False):
    """Coalesce all browsers into at most three tickets for the existing locked worker."""
    path = Path(snapshot_path)
    directory = path.parent
    if not path.is_file():
        raise SeedError(503, 'HR data is not loaded.')
    groups = SECTION_GROUPS[section]
    if not check_only:
        for group in groups:
            try:
                if time.time() - (directory / f'{group}.checked').stat().st_mtime < CHECK_TTL:
                    continue
            except FileNotFoundError:
                pass
            (directory / f'{group}.pending').touch(mode=0o600, exist_ok=True)
    running = any((directory / f'{group}.pending').exists() for group in groups)
    try:
        health = json.loads((directory / 'health.json').read_text(encoding='utf-8'))[section]
    except (FileNotFoundError, ValueError, KeyError):
        # During the first cycle after an upgrade, the old snapshot has no digest yet.
        health = {'version': '', 'checked_at': None}
    return {**health, 'running': running}


def pending_groups(directory, full, watched=GROUPS):
    if full:
        for group in watched:
            (directory / f'{group}.pending').touch(mode=0o600, exist_ok=True)
    return {group for group in watched if (directory / f'{group}.pending').exists()}


def complete_groups(directory, groups):
    for group in groups:
        os.replace(directory / f'{group}.pending', directory / f'{group}.checked')


def atomic_json(path, data):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd, tmp = tempfile.mkstemp(prefix='.hr-', dir=path.parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as out:
            json.dump(data, out, ensure_ascii=False, separators=(',', ':'), allow_nan=False)
            out.flush()
            os.fsync(out.fileno())
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            os.unlink(tmp)


@contextmanager
def publication(directory):
    """Unlike sync.lock, hold the publication lock only while committing changes."""
    import fcntl
    with (directory / 'publish.lock').open('a+') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield json.loads((directory / 'raw.json').read_text(encoding='utf-8'))


def publish(directory, raw, project):
    snapshot = project(raw)
    health = {section: section_stamp(snapshot, section) for section in snapshot['sections']}
    snapshot['versions'] = {section: stamp['version'] for section, stamp in health.items()}
    if (any(len(section['rows']) > MAX_ROWS for section in snapshot['sections'].values())
            or len(json.dumps(snapshot, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()) > MAX_BYTES):
        raise SeedError(413, 'HR snapshot exceeds the supported size.')
    atomic_json(directory / 'raw.json', raw)
    atomic_json(directory / 'snapshot.json', snapshot)
    atomic_json(directory / 'health.json', health)


def publish_automatic(directory, previous, refreshed, project):
    with publication(directory) as current:
        # The network pass may last minutes. Never revert an intervening private read.
        prior = {s['id']: s for s in previous['sources']}
        latest = {s['id']: s for s in current['sources']}
        sources = [s if prior[s['id']] == latest[s['id']] else latest[s['id']] for s in refreshed['sources']]
        published = {**refreshed, 'sources': sources}
        publish(directory, published, project)
        return published


def protect_rows(previous, updated):
    """A blank export or a header without its records must not erase a populated tab."""
    def populated(tab):
        return sum(any(v is not None and str(v).strip() for v in row) for row in tab.get('values', []))
    if populated(updated) < min(2, populated(previous)):
        raise ValueError('empty_export')


def merge_private(source, change, read_at):
    require(set(change) == {'id', 'updated_at', 'tabs'})
    ident = source['id']
    require(ident in SOURCE_ALLOWLIST and ident not in {EMPLOYEES_ID, VACATIONS_ID})
    require(source.get('mode') == 'connector_readonly' or source.get('error') in ACCESS_ERRORS)
    require(isinstance(change['tabs'], list) and len(change['tabs']) == len(source['tabs']))
    stamp = _timestamp(change['updated_at'])
    require(stamp is not None and stamp <= read_at + timedelta(minutes=5))
    if stamp < (_timestamp(source.get('updated_at')) or stamp) or read_at <= (_timestamp(source.get('last_success_at')) or datetime.min.replace(tzinfo=timezone.utc)):
        raise SeedError(409, 'A newer reading is already present.')
    known = {tab['sheet_id']: tab for tab in source['tabs']}
    updated = []
    for incoming in change['tabs']:
        require(isinstance(incoming, dict) and set(incoming) == {'title', 'sheet_id', 'values'})
        gid = incoming['sheet_id']
        require(type(gid) is int and gid in known)
        tab = known.pop(gid)
        require(tab['title'] == incoming['title'])
        values = incoming['values']
        require(isinstance(values, list) and all(isinstance(row, list) for row in values))
        # This path accepts plain, formatted values only. Do not discard richer cells.
        require(not tab.get('links') and not tab.get('number_formats'))
        protect_rows(tab, incoming)
        updated.append({**tab, 'values': values, 'read_at': read_at.isoformat(), 'read': True})
    clean = {**source, 'updated_at': change['updated_at'], 'tabs': updated, 'mode': 'connector_readonly',
             'last_success_at': read_at.isoformat(), 'checked_at': read_at.isoformat(), 'state': 'ready'}
    clean.pop('error', None)
    return clean


def refresh_private(snapshot_path, payload, *, now=None):
    require(isinstance(payload, dict) and set(payload) == {'read_at', 'sources'})
    read_at = _timestamp(payload['read_at'])
    clock = now or datetime.now(timezone.utc)
    require(read_at is not None and clock - timedelta(hours=1) <= read_at <= clock + timedelta(minutes=5))
    changes = payload['sources']
    require(isinstance(changes, list) and 1 <= len(changes) <= len(SOURCE_ALLOWLIST))
    require(all(isinstance(row, dict) and isinstance(row.get('id'), str) for row in changes))
    by_id = {row['id']: row for row in changes}
    require(len(by_id) == len(changes) and set(by_id) <= set(SOURCE_ALLOWLIST))
    target = Path(snapshot_path)
    require(target.name == 'snapshot.json' and target.is_file())
    with publication(target.parent) as raw:
        for i, source in enumerate(raw['sources']):
            change = by_id.pop(source['id'], None)
            if change is not None:
                raw['sources'][i] = merge_private(source, change, read_at)
        require(not by_id)
        validate_sources(raw['sources'], raw=True)
        publish(target.parent, raw, rebuild_snapshot)
    return {'sources': len(changes), 'read_at': read_at.isoformat(), 'source_writes': False}
