"""Public portraits only for unambiguous employee contacts and only to the owner."""
import asyncio
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
from threading import Event
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch
from uuid import uuid4

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image
from starlette.requests import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused')
os.environ.setdefault('SECRET_KEY', 'unit-tests-only')

from app.api.deps import get_current_user
from app.api.v1 import hr_avatars as api
from app.services import hr_avatars as avatars, page_access as access
from app.services.hr_preview_sources import EMPLOYEES_ID

PHOTO = 'https://cdn2.telesco.pe/file/test_-123.jpg'


def profile(src=PHOTO, button='Send Message'):
    return (f'<img class="tgme_page_photo_image" src="{src}">'
            f'<a class="tgme_action_button_new">{button}</a>').encode()


def employee(number, contact, tab='Main'):
    return {'source_id': EMPLOYEES_ID, 'source_tab': tab, 'source_row': number,
            'name': 'Test Employee', 'phone': contact}


class AvatarTests(TestCase):
    def test_only_a_single_explicit_handle(self):
        for invalid in (None, '', 'employee', '+123456789', 'someone@company.com', '@login',
                        '@first / @second', '@what?redirect=1', '@user/profile', '@12345'):
            self.assertIsNone(avatars.contact_handle(invalid))
        for valid in ('@User_Name', '+123     @User_Name', '@User_Name\n+123', '@User_Name+123'):
            self.assertEqual(avatars.contact_handle(valid), 'user_name')

    def test_no_arbitrary_profile_host_cdn_or_telegram_logo(self):
        with patch.object(avatars, '_get') as get:
            for handle in ('http://example.com', '//localhost/', 'some?query', '@unsafe'):
                self.assertIsNone(avatars.public_thumbnail(handle))
            get.assert_not_called()
        for html in (profile(button='View in Telegram'), profile(button='Start Bot'),
                     profile('https://telegram.org/logo.png'), profile('https://127.0.0.1/file/x'),
                     profile('https://cdn1.telesco.pe.evil.test/file/x'), profile(PHOTO + '?q=1'),
                     profile('https://cdn1.telesco.pe/file/../login')):
            with patch.object(avatars, '_get', return_value=html) as get:
                self.assertIsNone(avatars.public_thumbnail('employee'))
                self.assertEqual(get.call_count, 1)

    def test_only_reencoded_thumbnail_survives(self):
        stream = BytesIO()
        image = Image.new('RGB', (179, 300), '#905000')
        image.save(stream, 'JPEG', exif=b'Exif\x00\x00')
        with patch.object(avatars, '_get', side_effect=[profile(), stream.getvalue()]) as get:
            photo = avatars.public_thumbnail('employee')
            self.assertTrue(photo.startswith('data:image/jpeg;base64,'))
            result = Image.open(BytesIO(base64.b64decode(photo.split(',')[1])))
            self.assertEqual(result.size, (96, 96))
            self.assertFalse(result.info.get('exif'))
            self.assertEqual(get.call_args.args[:2], ('cdn2.telesco.pe', '/file/test_-123.jpg'))

    def test_oversize_and_redirect_are_not_followed(self):
        with patch.object(avatars, 'HTTPSConnection') as connection:
            response = connection.return_value.getresponse.return_value.__enter__.return_value
            response.status = 302
            with self.assertRaises(ValueError):
                avatars.public_thumbnail('employee')
            response.read.assert_not_called()
            self.assertEqual(connection.return_value.request.call_count, 1)
            response.status = 200
            response.read.return_value = b'x' * (avatars.MAX_HTML + 1)
            with self.assertRaises(ValueError):
                avatars.public_thumbnail('employee')
            response.read.assert_called_once_with(avatars.MAX_HTML + 1)


class AvatarRouteTests(TestCase):
    def setUp(self):
        self.owner_id = uuid4()
        self.current = SimpleNamespace(id=self.owner_id, is_active=True)
        app = FastAPI()
        app.include_router(api.router, prefix='/api/v1')
        app.dependency_overrides[get_current_user] = lambda: self.current
        self.client = TestClient(app)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / 'snapshot.json'
        self.snapshot([employee(2, '123 @person'), employee(3, 'hello@test.org'), employee(4, '@outside', 'Archive')])
        for setting in (patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', self.owner_id),
                        patch.object(api, 'snapshot_path', return_value=str(self.path))):
            setting.start()
            self.addCleanup(setting.stop)
        avatars._thumbnail.cache_clear()
        self.addCleanup(avatars._thumbnail.cache_clear)

    def snapshot(self, rows):
        temp = self.path.with_suffix('.tmp')
        temp.write_text(json.dumps({
            'schema_version': 1, 'captured_at': '2026-12-11T12:00:00Z',
            'sources': [{'id': EMPLOYEES_ID}],
            'sections': {'employees': {'state': 'ready', 'source_ids': [EMPLOYEES_ID], 'rows': rows}},
        }))
        temp.replace(self.path)

    def get(self, numbers='2,3,4,5'):
        return self.client.get('/api/v1/hr-avatars', params={'rows': numbers})

    def test_queries_only_roster_numbers_and_remaps_after_a_sync(self):
        with patch.object(avatars, 'public_thumbnail', return_value='test-image') as fetch:
            first = self.get()
            self.assertEqual(first.status_code, 200)
            self.assertEqual(first.headers['Cache-Control'], 'private, no-store')
            self.assertEqual(first.json(), {'2': {'handle': 'person', 'image': 'test-image'}})
            self.assertEqual(self.get().json(), first.json())
            fetch.assert_called_once_with('person')
            self.snapshot([employee(2, '@new_user'), employee(3, '@duplicate'), employee(3, '@duplicate2')])
            self.assertEqual(self.get().json(), {'2': {'handle': 'new_user', 'image': 'test-image'}})
            self.assertEqual(fetch.call_count, 2)
            self.path.unlink()
            self.assertEqual(self.get().json(), {})

    def test_rejected_users_and_invalid_requests_do_not_read_files(self):
        with patch.object(api, 'snapshot_path') as path:
            for value in ('@arbitrary', '1,2,3,4,5,6,7,8,9', 'https://test.invalid', '0', '-1', '3,'):
                self.assertEqual(self.get(value).status_code, 422)
            for override in ({'id': uuid4(), 'role': 'admin', 'page_access': list(access.LEGACY_PAGES)+['hr_preview', 'hr_preview_employees']},
                             {'id': self.owner_id, 'is_active': False},
                             {'id': self.owner_id, '_portal_profile': {'owner': True, 'module': 'hr'}}):
                self.current = SimpleNamespace(**({'is_active': True} | override))
                self.assertEqual(self.get().status_code, 403)
            path.assert_not_called()

    def test_network_failures_do_not_erase_another_photo(self):
        self.snapshot([employee(2, '@photo'), employee(3, '@offline')])
        def fetch(handle):
            if handle == 'offline':
                raise TimeoutError()
            return 'photo'
        with patch.object(avatars, 'public_thumbnail', side_effect=fetch):
            self.assertEqual(self.get().json(), {'2': {'handle': 'photo', 'image': 'photo'}})


class AvatarBoundaryTests(IsolatedAsyncioTestCase):
    async def test_avatar_link_requires_unique_confirmed_roster_handle(self):
        with patch.object(avatars, 'roster', return_value={2:'owner', 7:'ambiguous', 10:'ambiguous', 12:None}), \
                patch.object(avatars, '_get') as external:
            self.assertTrue(await avatars.validate_avatar_handle('owner'))
            self.assertTrue(await avatars.validate_avatar_handle(''))
            for invalid in ('ambiguous', 'unknown', '@owner', 'Owner', None, 'owner.example.com', '1', 'a' * 33):
                self.assertFalse(await avatars.validate_avatar_handle(invalid))
            external.assert_not_called()

    async def test_central_authorization(self):
        owner = SimpleNamespace(id=uuid4(), is_active=True)
        admin = SimpleNamespace(id=uuid4(), is_active=True, role='admin', page_access=list(access.LEGACY_PAGES)+['hr_preview', 'hr_preview_employees'])
        def request(method='GET', suffix=''):
            return Request({'type': 'http', 'method': method, 'path': '/api/v1/hr-avatars' + suffix,
                            'headers': [], 'query_string': b'rows=2'})
        with patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', owner.id):
            await access.authorize_request(owner, None, request())
            for user, req, status in ((owner, request('POST'), 405), (owner, request('GET', '/raw'), 403),
                                      (admin, request(), 403)):
                with self.assertRaises(HTTPException) as exc:
                    await access.authorize_request(user, None, req)
                self.assertEqual(exc.exception.status_code, status)


class PortraitWarmupTests(IsolatedAsyncioTestCase):
    def setUp(self):
        avatars._thumbnail.cache_clear()
        self.addCleanup(avatars._thumbnail.cache_clear)
        self.rows = [employee(2, '@ready'), employee(3, '@hidden'), employee(4, '@timeout')]
        self.roster = {2: 'ready', 3: 'hidden', 4: 'timeout'}
        self.settings = SimpleNamespace(
            ACCESS_MANAGER_USER_ID=uuid4(), AGENTATION_USER_ID=None,
            HR_PREVIEW_SYNC_ENABLED=True, HR_PREVIEW_TEAM_ENABLED=False,
            HR_PREVIEW_SNAPSHOT_PATH='no-file')

    async def test_preload_only_in_private_pilot_with_real_active_owner(self):
        with patch.object(avatars, '_active_owner', return_value=False) as active, \
                patch.object(avatars, '_warm') as warm:
            for override in ({'ACCESS_MANAGER_USER_ID': None}, {'HR_PREVIEW_SYNC_ENABLED': False},
                             {'HR_PREVIEW_TEAM_ENABLED': True}):
                await avatars.warm_portraits(SimpleNamespace(**(vars(self.settings) | override)))
            active.assert_not_awaited()
            with patch.object(avatars.asyncio, 'sleep', side_effect=asyncio.CancelledError):
                with self.assertRaises(asyncio.CancelledError):
                    await avatars.warm_portraits(self.settings)
            active.assert_awaited_once_with(self.settings.ACCESS_MANAGER_USER_ID)
            warm.assert_not_awaited()

    async def test_approved_worker_cleans_up_and_first_page_has_priority(self):
        batches = []
        async def collect(handles):
            batches.append(list(handles))
        roster = {n: f'person_{n}' for n in range(2, 47)}
        with patch.object(avatars, '_active_owner', return_value=True), \
                patch.object(avatars, 'roster', return_value=roster), \
                patch.object(avatars, '_load', side_effect=collect), \
                patch.object(avatars.asyncio, 'sleep', side_effect=asyncio.CancelledError), \
                patch.object(avatars._thumbnail, 'cache_clear') as clear:
            with self.assertRaises(asyncio.CancelledError):
                await avatars.warm_portraits(self.settings)
            self.assertEqual([h for batch in batches[:7] for h in batch], list(roster.values())[:25])
            self.assertEqual([h for batch in batches for h in batch], list(roster.values()))
            self.assertLessEqual(max(map(len, batches)), 4)
            clear.assert_called_once()

    async def test_confirmed_missing_distinct_from_unfetched_timeout_and_expired(self):
        def fetch(handle):
            if handle == 'timeout':
                raise TimeoutError()
            return 'image' if handle == 'ready' else None
        with patch.object(avatars, 'monotonic', return_value=100) as clock, \
                patch.object(avatars, 'roster', return_value=self.roster), \
                patch.object(avatars, 'public_thumbnail', side_effect=fetch) as fetcher:
            self.assertEqual(avatars.cached_missing(self.rows), [])
            await avatars._warm('no-file')
            self.assertEqual(avatars.cached_missing(self.rows), ['3'])
            self.assertEqual(avatars.cached_portraits(self.rows), {'2': {'handle': 'ready', 'image': 'image'}})
            await avatars._warm('no-file')
            self.assertEqual(fetcher.call_count, 3)
            clock.return_value = 162
            await avatars._warm('no-file')
            self.assertEqual(fetcher.call_count, 4)
            self.assertEqual(fetcher.call_args.args[0], 'timeout')
            clock.return_value = 401
            self.assertEqual(avatars.cached_missing(self.rows), [])
            self.assertIn('2', avatars.cached_portraits(self.rows))

    async def test_remap_and_eviction_never_expose_removed_contacts(self):
        with patch.object(avatars, 'public_thumbnail', return_value='portrait'), \
                patch.object(avatars, 'roster', return_value={2: 'ready'}) as roster:
            await avatars._warm('no-file')
            self.assertEqual(avatars.cached_portraits([employee(8, '@READY')]),
                             {'8': {'handle': 'ready', 'image': 'portrait'}})
            for changed in ([employee(2, '@different')], [employee(2, '@ready', 'Archive')],
                            [employee(2, '@ready'), employee(2, '@other')]):
                self.assertEqual(avatars.cached_portraits(changed), {})
            roster.return_value = {}
            await avatars._warm('no-file')
            self.assertEqual(avatars.cached_portraits(self.rows), {})

    async def test_concurrent_requests_share_one_fetch(self):
        release = Event()
        started = Event()
        def fetch(_):
            started.set()
            release.wait(3)
            return 'shared'
        with patch.object(avatars, 'public_thumbnail', side_effect=fetch) as fetcher, \
                patch.object(avatars, 'roster', return_value={2: 'ready', 3: 'ready'}):
            warm = asyncio.create_task(avatars._warm('no-file'))
            try:
                self.assertTrue(await asyncio.to_thread(started.wait, 2))
                self.assertEqual(avatars.cached_portraits(self.rows), {})
                reads = [asyncio.create_task(avatars.photos('no-file', {2, 3})) for _ in range(5)]
                await asyncio.sleep(.02)
                fetcher.assert_called_once()
            finally:
                release.set()
            await warm
            for response in await asyncio.gather(*reads):
                self.assertEqual(response['2']['image'], 'shared')
                self.assertEqual(response['3'], response['2'])
            fetcher.assert_called_once()

    async def test_refresh_keeps_good_photo_until_expiry_but_not_after_revocation(self):
        with patch.object(avatars, 'monotonic', return_value=0) as clock, \
                patch.object(avatars, 'public_thumbnail', side_effect=['good', TimeoutError(), 'new',
                                                                      avatars._AccessDenied(), 'public']) as fetch:
            await avatars._load(['ready'])
            clock.return_value = 3350
            await avatars._load(['ready'])
            self.assertEqual(avatars.cached_portraits(self.rows)['2']['image'], 'good')
            clock.return_value = 3601
            self.assertEqual(avatars.cached_portraits(self.rows), {})
            await avatars._load(['ready'])
            self.assertEqual(avatars.cached_portraits(self.rows)['2']['image'], 'new')
            clock.return_value = 7000
            await avatars._load(['ready'])
            self.assertEqual(avatars.cached_portraits(self.rows), {})
            self.assertEqual(avatars.cached_missing(self.rows), [])
            await avatars._load(['ready'])
            self.assertEqual(avatars.cached_portraits(self.rows)['2']['image'], 'public')
            self.assertEqual(fetch.call_count, 5)

    def test_access_refusal_is_never_read_or_treated_as_a_missing_photo(self):
        with patch.object(avatars, 'HTTPSConnection') as connection:
            response = connection.return_value.getresponse.return_value.__enter__.return_value
            for code in (401, 403):
                response.status = code
                with self.assertRaises(avatars._AccessDenied):
                    avatars.public_thumbnail('employee')
                response.read.assert_not_called()
