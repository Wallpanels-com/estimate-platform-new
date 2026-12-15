"""HR3 is an owner-only view of HR2's snapshot, with no source mutations."""
import io
import json
import os
import sys
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from starlette.requests import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused')
os.environ.setdefault('SECRET_KEY', 'unit-tests-only')
from app.api.deps import get_current_user
from app.api.v1 import hr_design, hr_preview
from app.api.v1.auth import user_profile
from app.services import page_access as access

SOURCE = '1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI'


def person(**overrides):
    values = dict(id=uuid.uuid4(), is_active=True, deleted_at=None, page_access=[],
                  role='user', email='owner@example.com', name='Owner', onboarding_completed=True,
                  created_at=datetime.now(timezone.utc))
    return SimpleNamespace(**(values | overrides))


class HRDesignAccessTests(IsolatedAsyncioTestCase):
    def setUp(self):
        self.owner = person()
        manager = patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', self.owner.id)
        manager.start()
        self.addCleanup(manager.stop)

    def request(self, path, method='GET'):
        return Request({'type': 'http', 'method': method, 'path': '/api/v1' + path,
                        'headers': [], 'query_string': b''})

    async def test_every_section_and_export_owner_only_even_after_hr2_rollout(self):
        for team_enabled in (False, True):
            with patch.object(access.settings, 'HR_PREVIEW_TEAM_ENABLED', team_enabled):
                for section in access.HR_PREVIEW_SECTIONS:
                    for prefix in ('/hr-design/', '/hr-design/export/'):
                        for method in ('GET', 'HEAD'):
                            await access.authorize_request(self.owner, None, self.request(prefix + section, method))
                        for other in (person(page_access=list(access.PAGES)), person(role='admin', page_access=list(access.PAGES)),
                                      person(_portal_profile={'owner': True, 'module': None, 'pages': list(access.PAGES)})):
                            with self.assertRaises(HTTPException) as denied:
                                await access.authorize_request(other, None, self.request(prefix + section))
                            self.assertEqual(denied.exception.status_code, 403)

    async def test_owner_cannot_write_and_unknown_paths_fail_closed(self):
        for method in ('POST', 'PUT', 'PATCH', 'DELETE'):
            for section in access.HR_PREVIEW_SECTIONS:
                with self.assertRaises(HTTPException) as denied:
                    await access.authorize_request(self.owner, None, self.request('/hr-design/' + section, method))
                self.assertEqual(denied.exception.status_code, 405)
        for path in ('/hr-design', '/hr-design/unknown', '/hr-design/raw/snapshot.json'):
            with self.assertRaises(HTTPException) as denied:
                await access.authorize_request(self.owner, None, self.request(path))
            self.assertEqual(denied.exception.status_code, 403)

    async def test_profile_flag_obeys_active_deleted_and_portal_identity(self):
        self.assertTrue(user_profile(self.owner).hr_design_enabled)
        for overrides in ({'is_active': False}, {'deleted_at': datetime.now(timezone.utc)},
                          {'_portal_profile': {'owner': False, 'module': 'estimating'}},
                          {'_portal_profile': {'owner': True, 'module': 'hr'}}):
            candidate = person(id=self.owner.id, **overrides)
            if hasattr(candidate, '_portal_profile'):
                candidate._portal_profile.update(login=candidate.email, name=candidate.name, pages=[])
            self.assertFalse(access.can_view_hr_design(candidate))
            self.assertFalse(user_profile(candidate).hr_design_enabled)
        for module in (None, 'estimating'):
            candidate = person(id=self.owner.id, _portal_profile={'owner': True, 'module': module})
            self.assertTrue(access.can_view_hr_design(candidate))
        self.assertFalse(user_profile(person(role='admin')).hr_design_enabled)

    async def test_no_owner_configuration_means_no_access(self):
        with patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', None), patch.object(access.settings, 'AGENTATION_USER_ID', None):
            self.assertFalse(access.can_view_hr_design(self.owner))

    async def test_hr2_grants_are_unchanged(self):
        employee = person(page_access=['hr_workspace', 'hr_preview_employees'])
        with patch.object(access.settings, 'HR_PREVIEW_TEAM_ENABLED', True):
            self.assertTrue(access.can_view_hr_preview(employee, 'employees'))
            self.assertFalse(access.can_view_hr_preview(employee, 'leave'))
            self.assertFalse(access.can_view_hr_design(employee))
        self.assertFalse(any(key.startswith('hr_design') for key in access.PAGES))


class HRDesignApiTests(TestCase):
    def setUp(self):
        self.owner = person()
        self.current = self.owner
        app = FastAPI()
        app.include_router(hr_design.router, prefix='/api/v1')
        app.include_router(hr_preview.router, prefix='/api/v1')
        app.dependency_overrides[get_current_user] = lambda: self.current
        self.client = TestClient(app)
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.path = Path(temporary.name) / 'snapshot.json'
        self.path.write_text(json.dumps({
            'schema_version': 1, 'captured_at': datetime.now(timezone.utc).isoformat(),
            'sources': [{'id': SOURCE, 'state': 'ready', 'tabs': [{'title': 'Staff', 'sheet_id': 0}]}],
            'sections': {'employees': {'state': 'ready', 'source_ids': [SOURCE],
                'columns': [{'key': 'name', 'label': 'Employee'}],
                'rows': [{'source_id': SOURCE, 'source_tab': 'Staff', 'source_row': 2, 'name': 'Example'}]}},
        }), encoding='utf-8')
        for context in (patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', self.owner.id),
                        patch.object(hr_preview.settings, 'HR_PREVIEW_SNAPSHOT_PATH', str(self.path))):
            context.start()
            self.addCleanup(context.stop)

    def test_hr3_and_hr2_share_projected_data_without_modifying_snapshot(self):
        before = self.path.read_bytes()
        hr2 = self.client.get('/api/v1/hr-preview/employees')
        hr3 = self.client.get('/api/v1/hr-design/employees')
        self.assertEqual(hr2.status_code, 200)
        self.assertEqual(hr3.status_code, 200)
        original = hr2.json()
        redesigned = hr3.json()
        self.assertTrue(all('origin' not in source for source in original['sources']))
        self.assertEqual(redesigned['sources'][0]['origin']['kind'], 'unverified')
        self.assertTrue(redesigned['sources'][0]['origin']['note'])
        projected = dict(redesigned, sources=[{key: value for key, value in source.items() if key != 'origin'}
                                              for source in redesigned['sources']])
        self.assertEqual(original, projected)
        self.assertEqual(hr3.json()['rows'][0]['name'], 'Example')
        self.assertEqual(hr3.headers['cache-control'], 'private, no-store')
        self.assertEqual(self.path.read_bytes(), before)

    def test_export_and_missing_section_have_honest_results(self):
        before = self.path.read_bytes()
        result = self.client.get('/api/v1/hr-design/export/employees')
        self.assertEqual(result.status_code, 200)
        self.assertIn('spreadsheetml', result.headers['content-type'])
        workbook = load_workbook(io.BytesIO(result.content))
        self.assertIn('Example', [cell.value for row in workbook.active for cell in row])
        self.assertEqual(self.client.get('/api/v1/hr-design/export/compensation').status_code, 409)
        self.assertEqual(self.client.get('/api/v1/hr-design/unknown').status_code, 404)
        self.assertEqual(self.path.read_bytes(), before)
        for method in ('post', 'put', 'patch', 'delete'):
            self.assertEqual(getattr(self.client, method)('/api/v1/hr-design/employees').status_code, 405)

    def test_forbidden_users_never_open_snapshot_including_exports(self):
        with patch.object(hr_design, 'project_section') as reader, patch.object(access.settings, 'HR_PREVIEW_TEAM_ENABLED', True):
            for candidate in (person(role='admin', page_access=list(access.PAGES)),
                              person(id=self.owner.id, is_active=False),
                              person(id=self.owner.id, deleted_at=datetime.now(timezone.utc)),
                              person(id=self.owner.id, _portal_profile={'owner': True, 'module': 'hr'})):
                self.current = candidate
                for prefix in ('/api/v1/hr-design/', '/api/v1/hr-design/export/'):
                    self.assertEqual(self.client.get(prefix + 'employees').status_code, 403)
            reader.assert_not_called()
