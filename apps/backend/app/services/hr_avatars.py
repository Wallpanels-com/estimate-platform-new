"""Read-only portraits from explicit Telegram handles in the HR employee register."""
import asyncio
import base64
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from html.parser import HTMLParser
from http.client import HTTPSConnection
from io import BytesIO
from pathlib import Path
from random import uniform
import re
import ssl
from threading import Lock, RLock
from time import monotonic
from urllib.parse import urlsplit

import certifi
from PIL import Image, ImageOps

from app.services.hr_preview import get_section
from app.services.hr_preview_sources import EMPLOYEES_ID
from app.services.staff_avatars import MAX_HTML, MAX_IMAGE, safe_photo_url
from app.services.telegram_contacts import normalize_username

_CONTACT = re.compile(r'(?:^|[\s,;])@([a-zA-Z0-9_]{3,32})(?=$|[\s,;+])')
_POOL = ThreadPoolExecutor(max_workers=6, thread_name_prefix='employee-photo')
_ROSTER_LOCK = Lock()
_TLS = ssl.create_default_context(cafile=certifi.where())


def contact_handle(contact):
    """Allow the phone + handle form, but never infer a handle or choose between two."""
    if not isinstance(contact, str) or contact.count('@') != 1:
        return None
    match = _CONTACT.search(contact)
    if not match:
        return None
    try:
        return normalize_username(match[1].lower())
    except ValueError:
        return None


@lru_cache(maxsize=1)
def _roster(path, signature):
    # Only retain the row -> handle map, never the snapshot or candidate data.
    return _handles(get_section(path, 'employees')['rows'])


def _handles(rows):
    entries = {}
    for row in rows:
        number = row.get('source_row')
        if (row.get('source_id') != EMPLOYEES_ID or row.get('source_tab') != 'Main'
                or type(number) is not int or not 1 <= number <= 999999):
            continue
        handle = contact_handle(row.get('telegram') or row.get('phone'))
        entries[number] = handle if number not in entries else None
    return entries


def roster(path):
    # The sync worker replaces the file atomically. A new version invalidates all row mappings.
    try:
        with _ROSTER_LOCK:
            stat = Path(path).stat()
            return _roster(path, (stat.st_ino, stat.st_mtime_ns, stat.st_size))
    except OSError:
        return {}


async def validate_avatar_handle(handle: str) -> bool:
    """A chosen portrait must still be unique in the live roster when saving."""
    if handle == '':
        return True
    if not isinstance(handle, str) or not re.fullmatch(r'[a-z0-9_]{3,32}', handle):
        return False
    from app.core.config import settings
    path = settings.HR_PREVIEW_SNAPSHOT_PATH or Path(settings.STORAGE_PATH) / 'hr-preview' / 'snapshot.json'
    entries = await asyncio.to_thread(roster, path)
    return sum(value == handle for value in entries.values()) == 1


class PublicProfile(HTMLParser):
    """Ignore generic Telegram images, channel previews and bot links."""
    def __init__(self):
        super().__init__()
        self.photo = None
        self.personal = False
        self.action = False

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        classes = (attrs.get('class') or '').split()
        if tag == 'img' and 'tgme_page_photo_image' in classes:
            self.photo = attrs.get('src')
        if tag == 'a':
            self.action = 'tgme_action_button_new' in classes

    def handle_endtag(self, tag):
        if tag == 'a':
            self.action = False

    def handle_data(self, data):
        if self.action and data.strip() == 'Send Message':
            self.personal = True


class _AccessDenied(ValueError):
    pass


def _get(host, path, limit):
    # Fixed hosts only. No redirects, cookies, proxy credentials, or HTTP client URL logging.
    connection = HTTPSConnection(host, timeout=4, context=_TLS)
    try:
        connection.request('GET', path, headers={'Accept-Language': 'en', 'User-Agent': 'Estimate-HR/1.0'})
        with connection.getresponse() as response:
            if response.status in (401, 403):
                raise _AccessDenied()
            if response.status != 200:
                raise ValueError('Profile unavailable')
            data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError('Response too large')
            return data
    finally:
        connection.close()


def public_thumbnail(handle):
    if not re.fullmatch(r'[a-z0-9_]{3,32}', handle):
        return None
    profile = PublicProfile()
    profile.feed(_get('t.me', '/' + handle, MAX_HTML).decode('utf-8', errors='replace'))
    if not profile.personal or not safe_photo_url(profile.photo):
        return None
    url = urlsplit(profile.photo)
    if url.query or not re.fullmatch(r'/file/[A-Za-z0-9_=-]+(?:\.jpg)?', url.path):
        return None
    data = _get(url.hostname, url.path, MAX_IMAGE)
    with Image.open(BytesIO(data), formats=['JPEG', 'PNG', 'WEBP']) as image:
        if image.width * image.height > 4_000_000:
            return None
        thumbnail = ImageOps.fit(ImageOps.exif_transpose(image).convert('RGB'), (96, 96))
        thumbnail.info.clear()
        output = BytesIO()
        thumbnail.save(output, 'JPEG', quality=85)
        return 'data:image/jpeg;base64,' + base64.b64encode(output.getvalue()).decode('ascii')


@dataclass(frozen=True)
class _Portrait:
    image: str | None
    refresh_at: float
    expires_at: float
    missing: bool = False


class _PortraitCache:
    """Thumbnail bytes stay in this process. No URLs, files or session tokens."""

    limit = 256

    def __init__(self):
        self._entries = OrderedDict()
        self._pending = {}
        # A completed future may invoke add_done_callback synchronously.
        self._lock = RLock()

    def cache_clear(self):
        with self._lock:
            self._entries.clear()
            self._pending.clear()

    def keep(self, handles):
        # Ignore late worker completions for people no longer on the roster.
        allowed = set(handles)
        with self._lock:
            for mapping in (self._entries, self._pending):
                for key in set(mapping) - allowed:
                    mapping.pop(key)

    def _finish(self, handle, future):
        with self._lock:
            if self._pending.get(handle) is not future:
                return
            del self._pending[handle]
            now = monotonic()
            try:
                image = future.result()
            except _AccessDenied:
                # A revoked photo must not be served, even during the refresh window.
                self._entries.pop(handle, None)
                return
            except Exception:
                # A temporary network failure cannot extend the lifetime of a photo.
                old = self._entries.get(handle)
                entry = (_Portrait(old.image, now + 60, old.expires_at)
                         if old and old.image and old.expires_at > now else _Portrait(None, now + 60, now + 60))
            else:
                # Refresh before the one-hour expiry, spread across ten minutes.
                entry = (_Portrait(image, now + uniform(2700, 3300), now + 3600)
                         if image else _Portrait(None, now + 300, now + 300, missing=True))
            self._entries[handle] = entry
            self._entries.move_to_end(handle)
            while len(self._entries) > self.limit:
                self._entries.popitem(last=False)

    def ensure(self, handle):
        """Share one concurrent future between warmup and all foreground readers."""
        with self._lock:
            now = monotonic()
            entry = self._entries.get(handle)
            if entry and now < min(entry.refresh_at, entry.expires_at):
                self._entries.move_to_end(handle)
                return None
            future = self._pending.get(handle)
            if future is None and len(self._pending) < 48:
                future = self._pending[handle] = _POOL.submit(public_thumbnail, handle)
                future.add_done_callback(lambda task: self._finish(handle, task))
            return future

    def missing(self, contacts):
        with self._lock:
            now = monotonic()
            return [str(number) for number, handle in contacts.items()
                    if (entry := self._entries.get(handle)) and entry.missing and now < entry.expires_at]

    def available(self, contacts):
        with self._lock:
            now = monotonic()
            results = {}
            for number, handle in contacts.items():
                entry = self._entries.get(handle)
                if entry and entry.image and now < entry.expires_at:
                    results[str(number)] = {'handle': handle, 'image': entry.image}
            return results


_thumbnail = _PortraitCache()


def cached_portraits(rows):
    """Synchronous lookup for an already-authorized, freshly read employee list."""
    return _thumbnail.available(_handles(rows))


def cached_missing(rows):
    """Skip a redundant lookup only for a confirmed absence on a public profile."""
    return _thumbnail.missing(_handles(rows))


async def _load(handles):
    pending = set()
    for handle in dict.fromkeys(handles):
        if handle:
            future = _thumbnail.ensure(handle)
            if future is not None:
                pending.add(future)
    if not pending:
        return
    # asyncio.wait leaves shared work running on timeout or cancellation.
    # _finish has already classified network failures; consume any exceptions here.
    done = asyncio.gather(*(asyncio.wrap_future(f) for f in pending), return_exceptions=True)
    await asyncio.wait([done], timeout=10)


async def colleague_photos(contacts):
    # Never send handles, phone numbers or other directory data to a task viewer.
    available = _thumbnail.available(contacts)
    missing = [handle for key, handle in contacts.items() if key not in available]
    if missing:
        await _load(missing)
        available = _thumbnail.available(contacts)
    return {key: portrait['image'] for key, portrait in available.items()}


async def photos(path, numbers):
    handles = await asyncio.to_thread(roster, path)
    selected = {n: handles[n] for n in numbers if handles.get(n)}
    available = _thumbnail.available(selected)
    for portrait in available.values():
        _thumbnail.ensure(portrait['handle'])  # Return the ready photo while a refresh runs.
    await _load(h for n, h in selected.items() if str(n) not in available)
    return _thumbnail.available(selected)


async def _active_owner(owner_id):
    from sqlalchemy import select
    from app.core.database import AsyncSessionLocal
    from app.models.user import User
    async with AsyncSessionLocal() as session:
        return bool(await session.scalar(select(User.id).where(
            User.id == owner_id, User.is_active.is_(True), User.deleted_at.is_(None))))


async def _warm(path):
    contacts = await asyncio.to_thread(roster, path)
    _thumbnail.keep(contacts.values())
    # Do not fill the executor queue with a whole roster. Reserve two of the
    # six slots for an employee whose profile has just been opened.
    ordered = list(dict.fromkeys(h for h in contacts.values() if h))[:_thumbnail.limit]
    for page in (ordered[:25], ordered[25:]):
        for offset in range(0, len(page), 4):
            await _load(page[offset:offset + 4])
    return bool(ordered)


async def warm_portraits(settings):
    """Run only while the private read-only pilot has an active owner."""
    owner = settings.ACCESS_MANAGER_USER_ID or settings.AGENTATION_USER_ID
    if not owner or not settings.HR_PREVIEW_SYNC_ENABLED or settings.HR_PREVIEW_TEAM_ENABLED:
        return
    path = settings.HR_PREVIEW_SNAPSHOT_PATH or str(Path(settings.STORAGE_PATH) / 'hr-preview' / 'snapshot.json')
    try:
        while True:
            delay = 120
            try:
                if not await _active_owner(owner):
                    _thumbnail.cache_clear()
                elif not await _warm(path):
                    delay = 10  # The collector may still be publishing its first snapshot.
            except Exception:
                # A failed refresh must neither stop the server nor log employee data.
                delay = 30
            await asyncio.sleep(delay)
    finally:
        _thumbnail.cache_clear()
