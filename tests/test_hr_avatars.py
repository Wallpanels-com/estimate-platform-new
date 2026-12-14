"""Public portraits only for unambiguous employee contacts and only to the owner."""
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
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
            for override in ({'id': uuid4(), 'role': 'admin', 'page_access': list(access.PAGES)},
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
        admin = SimpleNamespace(id=uuid4(), is_active=True, role='admin', page_access=list(access.PAGES))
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
