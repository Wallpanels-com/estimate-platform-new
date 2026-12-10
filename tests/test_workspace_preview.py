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
            self.assertFalse(can_use_owner_preview(user(uuid.uuid4())))
            self.assertFalse(can_use_owner_preview(user(active=False)))
            for module in [None, 'estimating']:
                self.assertTrue(can_use_owner_preview(user(portal={'owner':True,'module':module})))
            for claims in [{'owner':False,'module':'estimating'}, {'owner':True,'module':'hr'}]:
                self.assertFalse(can_use_owner_preview(user(portal=claims)))
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', None), patch.object(settings, 'AGENTATION_USER_ID', None):
            self.assertFalse(can_use_owner_preview(user()))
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
                self.assertFalse(profile.can_manage_access)
                self.assertFalse(profile.agentation_enabled)
                self.assertFalse(can_use_owner_preview(employee))
                self.assertEqual(profile.page_access, ['estimates'])
                employee.is_active = False
                self.assertFalse(user_profile(employee).workspace_preview_enabled)
