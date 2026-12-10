"""Personal workspace preview must never follow a login, role, or page grant."""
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
            self.assertTrue(user_profile(user()).workspace_preview_enabled)
            self.assertFalse(user_profile(user(uuid.uuid4())).workspace_preview_enabled)
            self.assertFalse(user_profile(user(active=False)).workspace_preview_enabled)
            for module in [None, 'estimating']:
                self.assertTrue(user_profile(user(portal={'owner':True,'module':module})).workspace_preview_enabled)
            for claims in [{'owner':False,'module':'estimating'}, {'owner':True,'module':'hr'}]:
                self.assertFalse(user_profile(user(portal=claims)).workspace_preview_enabled)
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', None), patch.object(settings, 'AGENTATION_USER_ID', None):
            self.assertFalse(user_profile(user()).workspace_preview_enabled)
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', None), patch.object(settings, 'AGENTATION_USER_ID', owner):
            self.assertTrue(user_profile(user()).workspace_preview_enabled)
