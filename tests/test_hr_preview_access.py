"""Owner-only until the owner assigns a fresh root and specific sections."""
import sys
import uuid
from pathlib import Path
from types import SimpleNamespace as User
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from fastapi import HTTPException
from starlette.requests import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.services import page_access as access


class HRPreviewAccess(IsolatedAsyncioTestCase):
    def setUp(self):
        self.owner = User(id=uuid.uuid4(), is_active=True, deleted_at=None, page_access=[])
        self.employee = User(id=uuid.uuid4(), is_active=True, deleted_at=None, page_access=list(access.PAGES))

    def request(self, path, method='GET'):
        return Request({'type': 'http', 'method': method, 'path': '/api/v1' + path,
                        'headers': [], 'query_string': b''})

    async def test_recruiter_is_limited_to_hr_tools(self):
        from app.services import staff_files, hr_roster_google
        u = self.employee
        u.email = "recruiter@example.test"
        u.name = "Viktoriia Recruiter"
        u.studio_pilot = True
        u.page_access = list(access.HR_PREVIEW_PAGES)
        self.assertTrue(access.can_use_hr_pilot(u))
        u.hr_recruiter = True
        self.assertTrue(access.can_use_recruitment_pilot(u))
        self.assertTrue(await staff_files.reader(u))
        self.assertFalse(hr_roster_google.operator(u))
        self.assertFalse(access.can_use_owner_preview(u))
        self.assertFalse(access.can_view_crm_reports(u))
        self.assertFalse(access.is_access_manager(u))
        for url in ['/hr/reports', '/hr/video-interviews/library', '/corporate/hr/templates', '/employee-pilot/leave-policy/team']:
            await access.authorize_request(u, None, self.request(url))
        u.page_access = ['hr_workspace', 'hr_preview_overview']
        self.assertFalse(await staff_files.reader(u))
        self.assertFalse(access.can_use_recruitment_pilot(u))
        u._portal_profile = {"pages": list(access.HR_PREVIEW_PAGES)}
        self.assertTrue(access.can_use_hr_pilot(u))
        self.assertFalse(await staff_files.reader(u))

    async def test_hr_operator_pilot_respects_individual_grants(self):
        u = self.employee
        u.page_access = list(access.HR_PREVIEW_PAGES)
        u.email = 'hr@wallpanels.com'
        u.studio_pilot = True
        self.assertTrue(access.can_use_hr_pilot(u))
        u.email = 'mariana'
        u.studio_pilot = False
        self.assertTrue(access.can_use_hr_pilot(u))
        u.studio_pilot = True
        self.assertTrue(access.can_use_hr_pilot(u))
        self.assertFalse(access.is_access_manager(u))
        self.assertFalse(access.can_use_owner_preview(u))
        for url in ['/hr/reports', '/hr/video-interviews/library', '/corporate/hr/templates', '/employee-pilot/leave-policy/team']:
            await access.authorize_request(u, None, self.request(url))
        with self.assertRaises(HTTPException):
            await access.authorize_request(u, None, self.request('/corporate/mine/list'))
        self.assertTrue(access.can_use_recruitment_pilot(u))
        policy = '/employee-pilot/leave-policy'
        await access.authorize_request(u, None, self.request(policy, 'PUT'))
        with self.assertRaises(HTTPException):
            await access.authorize_request(u, None, self.request(policy))
        u.page_access = ['hr_workspace', 'hr_preview_documents']
        with self.assertRaises(HTTPException):
            await access.authorize_request(u, None, self.request(policy, 'PUT'))
        self.assertFalse(access.can_use_recruitment_pilot(u))
        with self.assertRaises(HTTPException):
            await access.authorize_request(u, None, self.request('/hr/reports'))
        u.email = 'different@example.test'
        u.page_access = list(access.PAGES)
        self.assertTrue(access.can_use_hr_pilot(u))
        await access.authorize_request(u, None, self.request('/hr/reports'))
        u._portal_profile = {'module': 'other', 'pages': list(access.PAGES)}
        self.assertFalse(access.can_use_hr_pilot(u))
        with self.assertRaises(HTTPException):
            await access.authorize_request(u, None, self.request('/hr/reports'))

    async def test_staged_grants_do_not_activate_after_deployment(self):
        self.employee.page_access = ['hr_preview', *access.HR_PREVIEW_PAGES[1:]]
        with patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', self.owner.id), patch.object(access.settings, 'HR_PREVIEW_TEAM_ENABLED', False):
            for section in access.HR_PREVIEW_SECTIONS:
                for prefix in ('/hr-preview/', '/hr-preview/export/'):
                    await access.authorize_request(self.owner, None, self.request(prefix + section))
                    with self.assertRaises(HTTPException) as denied:
                        await access.authorize_request(self.employee, None, self.request(prefix + section))
                    self.assertEqual(denied.exception.status_code, 403)

    async def test_owner_cannot_mutate_preview(self):
        with patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', self.owner.id):
            for method in ('POST', 'PUT', 'PATCH', 'DELETE'):
                for section in access.HR_PREVIEW_SECTIONS:
                    with self.assertRaises(HTTPException) as denied:
                        await access.authorize_request(self.owner, None, self.request('/hr-preview/' + section, method))
                    self.assertEqual(denied.exception.status_code, 405)

    async def test_requires_parent_and_exact_section_no_old_hr_inheritance(self):
        with patch.object(access.settings, 'HR_PREVIEW_TEAM_ENABLED', True):
            for grants in (None, ['hr'], ['hr_preview'], ['hr_preview_leave']):
                self.employee.page_access = grants
                self.assertFalse(access.can_view_hr_preview(self.employee, 'leave'))
            self.employee.page_access = ['hr_workspace', 'hr_preview_leave']
            self.assertTrue(access.can_view_hr_preview(self.employee, 'leave'))
            self.assertFalse(access.can_view_hr_preview(self.employee, 'documents'))
            self.assertFalse(access.can_view_hr_preview(self.employee, 'settings'))
            self.assertFalse(access.can_view_hr_preview(self.employee, 'unknown'))
            self.employee.page_access = []
            self.assertFalse(access.can_view_hr_preview(self.employee, 'leave'))

    async def test_owner_identity_inactive_deleted_and_portal_module_are_enforced(self):
        with patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', self.owner.id):
            for attribute, value in (('is_active', False), ('deleted_at', '2026-12-11')):
                original = getattr(self.owner, attribute)
                setattr(self.owner, attribute, value)
                self.assertFalse(access.can_view_hr_preview(self.owner, 'leave'))
                setattr(self.owner, attribute, original)
            self.owner._portal_profile = {'owner': True, 'module': 'other', 'pages': ['hr_preview','hr_preview_leave']}
            self.assertFalse(access.can_view_hr_preview(self.owner, 'leave'))
            self.employee._portal_profile = {'owner': True, 'module': None, 'pages': ['hr_preview','hr_preview_leave']}
            self.assertFalse(access.can_view_hr_preview(self.employee, 'leave'))

    async def test_original_hr_grant_is_unchanged(self):
        self.employee.page_access = ['hr']
        await access.authorize_request(self.employee, None, self.request('/hr/vacancies'))
        self.assertFalse(access.can_view_hr_preview(self.employee, 'recruitment'))


class RecruiterBinding(IsolatedAsyncioTestCase):
    def test_existing_account_only_and_no_other_module_copied(self):
        import json
        import runpy
        from sqlalchemy import create_engine, text

        migration = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                                       "apps/backend/alembic/versions/0043_recruiter.py"))
        with create_engine("sqlite://").begin() as db:
            db.execute(text("""CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT, email TEXT,
                            is_active BOOLEAN, deleted_at TEXT, studio_pilot BOOLEAN, hr_recruiter BOOLEAN,
                            page_access JSON, updated_at TEXT)"""))
            for i, (login, name, studio, pages) in enumerate([
                ("mariana", "HR", True, [*access.HR_PREVIEW_PAGES, "payments", "crm_reports"]),
                ("target", "Viktoriia Recruiter", True, ["employee_pilot"]),
                ("other", "Viktoriia Recruiter", False, []),
                ("coworker", "Another recruiter", True, []),
            ]):
                db.execute(text("INSERT INTO users VALUES (:id,:name,:login,true,NULL,:studio,false,:pages,NULL)"),
                           dict(id=i, name=name, login=login, studio=studio, pages=json.dumps(pages)))
            migration["seed"](db)
            rows = db.execute(text("SELECT email,page_access FROM users WHERE hr_recruiter")).all()
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0][0], "target")
            self.assertEqual(json.loads(rows[0][1]), ["employee_pilot", *access.HR_PREVIEW_PAGES])
