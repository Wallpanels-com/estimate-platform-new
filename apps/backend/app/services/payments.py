"""Read-only Payments mirror. No Google credentials or write methods are used."""
import asyncio
import csv
import hashlib
import io
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

import httpx

SHEET_ID = '1PAUl72TtjNRk1mLhle83K1mNfWTeG7PY9yw0fpsSOE8'
GID = '1086902098'
SOURCE_URL = f'https://docs.google.com/spreadsheets/d/{SHEET_ID}/edit#gid={GID}'
EXPORT_URL = f'https://docs.google.com/spreadsheets/d/{SHEET_ID}/export'
COLUMNS = ('Date', 'ID', 'Client', 'Sum', 'What for', '1st Line Sales', '2nd Line Sales', 'Partners', '50-70-100% paid', 'New project?')
KEYS = ('date', 'project_id', 'client', 'amount', 'what_for', 'sales_first', 'sales_second', 'partners', 'paid', 'new_project')


def parse_date(value):
    for fmt in ('%m-%d-%Y', '%m/%d/%Y', '%Y-%m-%d'):
        try:
            return datetime.strptime(value, fmt).date().isoformat()
        except ValueError:
            pass
    return None


def parse_amount(value):
    if not value.strip():
        return None
    cleaned = value.strip().replace('$', '').replace(',', '').replace('\u00a0', '').replace(' ', '')
    if cleaned.startswith('(') and cleaned.endswith(')'):
        cleaned = '-' + cleaned[1:-1]
    try:
        number = Decimal(cleaned)
        return float(number) if number.is_finite() else None
    except InvalidOperation:
        return None


def parse_csv(content):
    records = list(csv.reader(io.StringIO(content.lstrip('\ufeff')), strict=True))
    if not records or tuple(cell.strip() for cell in records[0][:10]) != COLUMNS:
        raise ValueError('Payments columns have changed or Google did not return a spreadsheet.')
    if len(records) > 20001:
        raise ValueError('Payments exceeds the supported 20,000 source rows.')
    result = []
    for number, original in enumerate(records[1:], 2):
        cells = [(v or '').strip() for v in (original + [''] * 10)[:10]]
        # The source pre-fills Partners/NO in hundreds of unused rows.
        # Keep partial payments (even with a missing date or client), not template rows.
        if not any(cells[:5]):
            continue
        row = dict(zip(KEYS, cells))
        row.update(source_row=number, date_iso=parse_date(cells[0]), amount_value=parse_amount(cells[3]),
                   source_url=f'{SOURCE_URL}&range=A{number}:J{number}')
        result.append(row)
    return result


class PaymentsFeed:
    def __init__(self, fetch=None, clock=time.monotonic):
        self.fetch = fetch or self.fetch_csv
        self.clock = clock
        self.lock = asyncio.Lock()
        self.last_attempt = float('-inf')
        self.data = None
        self.failed = False

    @staticmethod
    async def fetch_csv():
        # Fixed upstream endpoint: callers cannot supply a URL or Google operation.
        async with httpx.AsyncClient(timeout=20, follow_redirects=True, max_redirects=5) as client:
            async with client.stream('GET', EXPORT_URL, params={'format': 'csv', 'gid': GID, '_': int(time.time())},
                                     headers={'Cache-Control': 'no-cache'}) as response:
                response.raise_for_status()
                if 'text/csv' not in response.headers.get('content-type', ''):
                    raise ValueError('The Google Sheet is not available for reading.')
                raw = bytearray()
                async for chunk in response.aiter_bytes():
                    raw.extend(chunk)
                    if len(raw) > 10_000_000:
                        raise ValueError('Payments response is too large.')
                return raw.decode('utf-8-sig')

    async def get(self):
        async with self.lock:
            if self.clock() - self.last_attempt >= 15:
                try:
                    content = await self.fetch()
                    rows = parse_csv(content)
                    now = datetime.now(timezone.utc).isoformat()
                    self.data = {'rows': rows, 'columns': list(COLUMNS), 'source_url': SOURCE_URL,
                                 'checked_at': now, 'version': hashlib.sha256(content.encode()).hexdigest()}
                    self.failed = False
                except (httpx.HTTPError, ValueError, csv.Error, UnicodeError):
                    self.failed = True
                finally:
                    self.last_attempt = self.clock()
            if self.data is None:
                raise ValueError('Payments is temporarily unavailable. Please try again.')
            return {**self.data, 'stale': self.failed, 'refresh_seconds': 20}


feed = PaymentsFeed()
