"""Released UI is shared; private QA and access management remain restricted."""
import os
import sys
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused')
os.environ.setdefault('SECRET_KEY', 'unit-tests-only')
from app.api.v1.auth import user_profile, settings
from app.services.page_access import can_use_owner_preview

class StudioReplyCounts(unittest.IsolatedAsyncioTestCase):
    async def test_groups_all_unread_without_exposing_content_or_changing_read_state(self):
        from fastapi import Response, HTTPException
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session
        from app.api.v1.recruitment import unread_counts
        from app.models.hr import Candidate, Vacancy
        from app.models.recruitment import Incoming
        from app.core.database import Base

        engine = create_engine("sqlite://")
        self.addCleanup(engine.dispose)
        Base.metadata.create_all(engine, tables=[m.__table__ for m in (Candidate, Vacancy, Incoming)])
        with Session(engine) as session:
            active, archived = Vacancy(name="A"), Vacancy(name="B", archived=True)
            session.add_all([active, archived])
            session.flush()
            people = [Candidate(name="Same name", vacancy_id=job.id, fingerprint=str(i), extra_statuses=[])
                      for i, job in enumerate([active, active, archived])]
            session.add_all(people)
            session.flush()
            for i in range(106):
                candidate = people[0 if i < 103 else 1 if i == 103 else 2]
                session.add(Incoming(id=str(i), candidate_id=candidate.id, sender="test@example.test",
                                     subject="private", body="private", files=[], seen=i == 0,
                                     created_at=datetime.now(timezone.utc)))
            session.flush()

            async def execute(statement):
                return session.execute(statement)

            owner = SimpleNamespace(id=uuid.uuid4(), is_active=True)
            response = Response()
            with patch.object(settings, "ACCESS_MANAGER_USER_ID", owner.id):
                with self.assertRaises(HTTPException) as denied:
                    await unread_counts(response, SimpleNamespace(id=uuid.uuid4(), is_active=True), None)
                self.assertEqual(403, denied.exception.status_code)
                rows = await unread_counts(response, owner, SimpleNamespace(execute=execute))
            self.assertEqual(response.headers["Cache-Control"], "private, no-store")
            self.assertEqual({r["candidate"]:r["count"] for r in rows}, {people[0].id:102, people[1].id:1})
            self.assertEqual(set(rows[0]), {"candidate","vacancy","count","name"})
            self.assertEqual(session.query(Incoming).filter_by(seen=True).count(), 1)
            self.assertFalse(session.dirty)


class WorkspacePreview(unittest.TestCase):
    def test_owner_only_including_portal_identity_and_fail_closed_default(self):
        owner = uuid.uuid4()
        def user(ident=owner, active=True, portal=None):
            u = SimpleNamespace(id=ident, email='same.login', name='Owner', role='user',
                is_active=active, onboarding_completed=True, page_access=['estimates'],
                created_at=datetime.now(timezone.utc))
            if portal is not None:
                u._portal_profile = dict(login='same.login', name='Owner', pages=['estimates'], **portal)
            return u
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', owner), patch.object(settings, 'AGENTATION_USER_ID', None):
            self.assertTrue(can_use_owner_preview(user()))
            self.assertTrue(user_profile(user()).studio_enabled)
            self.assertFalse(can_use_owner_preview(user(uuid.uuid4())))
            self.assertFalse(can_use_owner_preview(user(active=False)))
            self.assertFalse(user_profile(user(active=False)).studio_enabled)
            deleted=user()
            deleted.deleted_at=datetime.now(timezone.utc)
            self.assertFalse(user_profile(deleted).studio_enabled)
            admin=user(uuid.uuid4())
            admin.role="admin"
            self.assertTrue(user_profile(admin).studio_enabled)
            for module in [None, 'estimating']:
                self.assertTrue(can_use_owner_preview(user(portal={'owner':True,'module':module})))
            for claims in [{'owner':False,'module':'estimating'}, {'owner':True,'module':'hr'}]:
                self.assertFalse(can_use_owner_preview(user(portal=claims)))
                self.assertTrue(user_profile(user(portal=claims)).studio_enabled)
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', None), patch.object(settings, 'AGENTATION_USER_ID', None):
            self.assertFalse(can_use_owner_preview(user()))
            self.assertTrue(user_profile(user()).studio_enabled)
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', None), patch.object(settings, 'AGENTATION_USER_ID', owner):
            self.assertTrue(can_use_owner_preview(user()))


    def test_shared_interface_does_not_expand_privileges(self):
        owner = uuid.uuid4()
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', owner), patch.object(settings, 'AGENTATION_USER_ID', owner):
            for portal in [None, {'owner':False,'module':'estimating'}, {'owner':False,'module':'hr'}]:
                employee = SimpleNamespace(id=uuid.uuid4(), email='employee', name='Employee', role='user',
                    is_active=True, onboarding_completed=True, page_access=['estimates'], created_at=datetime.now(timezone.utc))
                if portal is not None:
                    employee._portal_profile = dict(login='employee', name='Employee', pages=['estimates'], **portal)
                profile = user_profile(employee)
                self.assertTrue(profile.workspace_preview_enabled)
                self.assertTrue(profile.studio_enabled)
                self.assertFalse(profile.crm_reports_enabled)
                self.assertFalse(profile.can_manage_access)
                self.assertFalse(profile.agentation_enabled)
                self.assertFalse(can_use_owner_preview(employee))
                self.assertEqual(profile.page_access, ['estimates'])
                employee.page_access = ['crm_reports']
                if portal is not None:
                    employee._portal_profile['pages'] = ['crm_reports']
                granted = user_profile(employee)
                self.assertEqual(granted.crm_reports_enabled, portal is None or portal['module']=='estimating')
                self.assertFalse(granted.can_manage_access)
                self.assertFalse(granted.sales_control_enabled)
                employee.is_active = False
                self.assertFalse(user_profile(employee).workspace_preview_enabled)
