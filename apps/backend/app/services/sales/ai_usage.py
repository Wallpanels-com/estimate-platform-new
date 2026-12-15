"""Private persistent AI caches and a bounded daily token budget for pre-estimates."""
import fcntl
import hashlib
import json
import math
import os
import tempfile
import time
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.core.config import settings


class ProviderError(Exception):
    def __init__(self, status, retry_after=None):
        self.status = status
        try:
            self.delay = max(30, min(86400, math.ceil(float(retry_after or 120))))
        except (ValueError, TypeError):
            self.delay = 120
        super().__init__(f'Groq HTTP {status}')


class BudgetReached(ProviderError):
    def __init__(self):
        current = datetime.now(timezone.utc)
        tomorrow = (current + timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        super().__init__(429, (tomorrow - current).total_seconds())
        self.args = ('Daily AI token budget reached. Saved progress will resume after the UTC daily reset.',)


def cache_key(kind, value):
    serialized = json.dumps([settings.SALES_GHL_LOCATION_ID, kind, value], ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(serialized.encode()).hexdigest()


def root():
    path = Path(settings.STORAGE_PATH) / 'sales-ai-cache'
    path.mkdir(parents=True, exist_ok=True)
    return path


def read_cache(key):
    path = root() / (key + '.json')
    try:
        if path.stat().st_size > 1_000_000 or time.time() - path.stat().st_mtime > 30 * 86400:
            return None
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


def write_cache(key, value):
    directory = root()
    descriptor, name = tempfile.mkstemp(dir=directory, suffix='.tmp')
    try:
        with os.fdopen(descriptor, 'w') as output:
            json.dump(value, output, ensure_ascii=False)
        os.replace(name, directory / (key + '.json'))
    finally:
        Path(name).unlink(missing_ok=True)
    # Bounded, nonessential cache. No original receipts or estimate images are removed.
    try:
        files = sorted(directory.glob('*.json'), key=lambda p: p.stat().st_mtime)
        for path in files[:-1000]:
            path.unlink(missing_ok=True)
    except OSError:
        pass


@contextmanager
def ledger():
    # A separate lock survives atomic replacement of the data file.
    path = Path(settings.STORAGE_PATH) / 'sales-ai-usage'
    path.mkdir(parents=True, exist_ok=True)
    with (path / 'lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        today = datetime.now(timezone.utc).date().isoformat()
        file = path / (today + '.json')
        state = json.loads(file.read_text()) if file.exists() else {'day': today, 'tokens': 0, 'reserved': 0, 'requests': 0, 'cache_hits': 0}
        try:
            yield state
        finally:
            descriptor, name = tempfile.mkstemp(dir=path, suffix='.tmp')
            try:
                with os.fdopen(descriptor, 'w') as output:
                    json.dump(state, output)
                os.replace(name, file)
            finally:
                Path(name).unlink(missing_ok=True)
                fcntl.flock(lock, fcntl.LOCK_UN)


def usage_status():
    # The ledger writer replaces files atomically. Polling the list must not
    # acquire its write lock or create a new file every five seconds.
    today = datetime.now(timezone.utc).date().isoformat()
    file = Path(settings.STORAGE_PATH) / 'sales-ai-usage' / (today + '.json')
    try:
        state = json.loads(file.read_text())
    except FileNotFoundError:
        state = {'day': today, 'tokens': 0, 'reserved': 0, 'requests': 0, 'cache_hits': 0}
    except (OSError, ValueError):
        return None
    return {**state, 'daily_limit': settings.SALES_PREESTIMATE_DAILY_TOKEN_LIMIT}


def cache_hit():
    with ledger() as state:
        state['cache_hits'] += 1


def reserve_tokens(payload):
    # Conservative admission estimate: plain text/schema + image allowance + output cap.
    text = json.dumps({k: v for k, v in payload.items() if k != 'messages'}, ensure_ascii=False)
    images = 0
    for message in payload.get('messages', []):
        content = message.get('content', '')
        if isinstance(content, str):
            text += content
        else:
            for part in content:
                if part.get('type') == 'image_url':
                    images += 1
                else:
                    text += part.get('text', '')
    return math.ceil(len(text) / 2) + images * 4096 + payload.get('max_completion_tokens', 0)


async def completion(client, payload, timeout=75):
    reserved = reserve_tokens(payload)
    with ledger() as state:
        limit = settings.SALES_PREESTIMATE_DAILY_TOKEN_LIMIT
        if limit > 0 and state['tokens'] + state['reserved'] + reserved > limit:
            raise BudgetReached()
        day = state['day']
        state['reserved'] += reserved
        state['requests'] += 1
    response = None
    try:
        response = await client.post('https://api.groq.com/openai/v1/chat/completions', timeout=timeout,
            headers={'Authorization': 'Bearer ' + settings.SALES_PREESTIMATE_GROQ_API_KEY}, json=payload)
        return response
    finally:
        # Charge provider-reported usage; uncertain timeouts conservatively retain the allowance.
        actual = reserved
        if response is not None:
            if response.status_code == 429:
                actual = 0
            else:
                try:
                    reported = response.json().get('usage', {}).get('total_tokens')
                    if type(reported) is int and reported >= 0:
                        actual = reported
                except (ValueError, AttributeError):
                    pass
        with ledger() as state:
            if state['day'] == day:
                state['reserved'] = max(0, state['reserved'] - reserved)
                state['tokens'] += actual
