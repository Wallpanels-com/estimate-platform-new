"""Read-only portraits from explicit Telegram handles in the HR employee register."""
import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from html.parser import HTMLParser
from http.client import HTTPException, HTTPSConnection
from io import BytesIO
from pathlib import Path
import re
import ssl
from threading import Lock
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
    entries = {}
    for row in get_section(path, 'employees')['rows']:
        number = row.get('source_row')
        if (row.get('source_id') != EMPLOYEES_ID or row.get('source_tab') != 'Main'
                or type(number) is not int):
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


def _get(host, path, limit):
    # Fixed hosts only. No redirects, cookies, proxy credentials, or HTTP client URL logging.
    connection = HTTPSConnection(host, timeout=4, context=_TLS)
    try:
        connection.request('GET', path, headers={'Accept-Language': 'en', 'User-Agent': 'Estimate-HR/1.0'})
        with connection.getresponse() as response:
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


@lru_cache(maxsize=256)
def _thumbnail(handle, hour):
    # Bound positive and negative caches. No photos, contact data or CDN URLs written to disk.
    try:
        return public_thumbnail(handle)
    except (OSError, ValueError, HTTPException, SyntaxError, Image.DecompressionBombError):
        return None


async def photos(path, numbers):
    handles = await asyncio.to_thread(roster, path)
    selected = {n: handles[n] for n in numbers if handles.get(n)}
    loop = asyncio.get_running_loop()
    hour = int(monotonic() // 3600)
    jobs = {handle: loop.run_in_executor(_POOL, _thumbnail, handle, hour)
            for handle in set(selected.values())}
    if not jobs:
        return {}
    # A stalled upstream must not delay the staff list or hide other employees' photos.
    done, _ = await asyncio.wait(jobs.values(), timeout=10)
    return {str(n): {'handle': handle, 'image': jobs[handle].result()}
            for n, handle in selected.items() if jobs[handle] in done and jobs[handle].result()}
