"""Miami directory. Never persist the original workbook, private IDs or document URLs."""
import io
import json
import re
import time
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from urllib.parse import urlparse
from zipfile import ZipFile

import httpx
from openpyxl import load_workbook

from app.services.hr_preview_refresh import atomic_json

SHEET = '114Et7XixiN3DJWC-xAna9ixpbHFqG0wIiWnSrHGwA94'
URL = f'https://docs.google.com/spreadsheets/d/{SHEET}/export?format=xlsx'
MAX_BYTES = 6 * 1024 * 1024
_lock = Lock()
TABS = {'Installers': 'Монтаж', 'Production': 'Производство'}


def fetch():
    def validate(request):
        host = urlparse(str(request.url)).hostname or ''
        if request.url.scheme != 'https' or not (host == 'docs.google.com' or host.endswith('.googleusercontent.com')):
            raise ValueError('Unexpected redirect')

    with httpx.Client(follow_redirects=True, timeout=8, max_redirects=4,
                      event_hooks={'request': [validate]}) as client, client.stream('GET', URL) as response:
        response.raise_for_status()
        payload = bytearray()
        for chunk in response.iter_bytes():
            if len(payload) + len(chunk) > MAX_BYTES:
                raise ValueError('Workbook too large')
            payload.extend(chunk)
        return parse(bytes(payload))


def parse(payload):
    with ZipFile(io.BytesIO(payload)) as archive:
        if sum(e.file_size for e in archive.infolist()) > 32 * 1024 * 1024:
            raise ValueError('Workbook too large')
    book = load_workbook(io.BytesIO(payload), data_only=True, read_only=True, keep_links=False)
    rows = []
    try:
        for tab, department in TABS.items():
            source = book[tab].iter_rows(values_only=True, max_col=11)
            header = next(source)
            mapping = {i: str(v).strip().upper() for i, v in enumerate(header)}
            if any(mapping.get(i) != title for i, title in
                   [(0, 'NAME'), (1, 'CONTACT'), (2, 'STATE'), (9, 'TYPE'), (10, 'STATUS')]):
                raise ValueError('Unknown columns')
            for index, values in enumerate(source, 2):
                if index > 10000:
                    raise ValueError('Too many rows')
                name = str(values[0] or '').strip()
                if not name or re.search(r'https?://|\b\d{3}-?\d{2}-?\d{4}\b', name, flags=re.I):
                    continue
                state = str(values[2] or '').strip().upper()
                kind = str(values[9] or '').strip().upper()
                status = str(values[10] or '').strip().lower()
                phones = [line.strip() for line in str(values[1] or '').splitlines()
                          if re.fullmatch(r'[+\d ()-]{10,32}', line.strip())
                          and 10 <= len(re.sub(r'\D', '', line)) <= 15]
                rows.append({
                    'name': name[:240], 'department': department, 'source_tab': tab,
                    'phone': ', '.join(phones)[:240], 'location': state if re.fullmatch('[A-Z]{2}', state) else '',
                    'employment': kind if kind in ('LLC', 'INDIVIDUAL') else '',
                    'status': status.title() if status in ('active', 'inactive', 'paused') else '',
                })
        if not rows:
            raise ValueError('Empty directory')
    finally:
        book.close()
    return rows


def read_miami(directory):
    path = Path(directory) / 'miami-directory.json'
    with _lock:
        try:
            cached = json.loads(path.read_text(encoding='utf-8'))
            age = time.time() - path.stat().st_mtime
            if age < 300:
                return cached
        except (OSError, ValueError):
            cached = None
        try:
            snapshot = {'rows': fetch(), 'as_of': datetime.now(timezone.utc).isoformat(), 'stale': False}
            atomic_json(path, snapshot)
            return snapshot
        except Exception:
            # Never log signed Google redirects, private fields or the raw exception.
            if cached is None:
                raise ValueError('Не удалось загрузить реестр Майами. Повторите позже.') from None
            return {**cached, 'stale': True}
