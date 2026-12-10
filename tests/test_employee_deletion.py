"""Employee removal preserves real estimate rows and rejects all future access."""
import importlib.util
import os
import sys
import unittest
import uuid
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@localhost/unused')
os.environ.setdefault('SECRET_KEY', 'test-only')
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from sqlalchemy import create_engine, select, text
from sqlalchemy.orm import Session
from alembic.migration import MigrationContext
from alembic.operations import Operations
from app.api import deps
from app.api.v1 import users, auth
from app.models.user import User
from app.models.estimate import Estimate
from app.schemas.auth import UserUpdate, UserAccessUpdate, PasswordInput, LoginRequest
from app.services import portal_identity
from app.core.config import settings


class AsyncDB:
    """Execute actual SQL against an isolated SQLite database; only skip PG locking."""
    def __init__(self, session):
        self.session = session
        self.info = {}

    async def execute(self, stmt):
        if 'pg_advisory_xact_lock' in str(stmt):
            return None
        return self.session.execute(stmt)

    async def get(self, *args, **kwargs):
        return self.session.get(*args, **kwargs)

    async def commit(self):
        self.session.commit()


class EmployeeDeletion(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        self.engine = create_engine('sqlite://')
        with self.engine.connect() as conn:
            conn.exec_driver_sql('PRAGMA foreign_keys=ON')
        User.__table__.create(self.engine)
        Estimate.__table__.create(self.engine)
        self.session = Session(self.engine, expire_on_commit=False)
        self.owner = User(id=uuid.uuid4(), email='owner', name='Owner', password_hash='unused', is_active=True, token_version=0)
        self.employee = User(id=uuid.uuid4(), email='employee', name='Employee', password_hash='unused', is_active=True, token_version=4)
        self.session.add_all([self.owner, self.employee])
        self.session.commit()
        self.estimate_id = uuid.uuid4()
        self.session.execute(Estimate.__table__.insert().values(id=self.estimate_id, user_id=self.employee.id, type='pre', title='Keep this estimate', final_total=1234, created_by_name='Employee'))
        self.session.commit()
        self.db = AsyncDB(self.session)
        self.config = patch.multiple(settings, ACCESS_MANAGER_USER_ID=self.owner.id, PORTAL_AUTH_ENABLED=False, PORTAL_EMBED_ENABLED=False)
        self.config.start()

    def tearDown(self):
        self.config.stop()
        self.session.close()
        self.engine.dispose()

    async def assert_http(self, status, awaitable):
        with self.assertRaises(HTTPException) as error:
            await awaitable
        self.assertEqual(error.exception.status_code, status)

    async def test_removal_preserves_estimate_and_is_idempotent(self):
        before = self.session.execute(select(Estimate.__table__)).mappings().one()
        await users.delete_user(self.employee.id, self.db, self.owner)
        self.assertIsNotNone(self.employee.deleted_at)
        self.assertFalse(self.employee.is_active)
        self.assertEqual(self.employee.page_access, [])
        self.assertEqual(self.employee.token_version, 5)
        self.assertEqual([u.id for u in await users.list_users(self.db)], [self.owner.id])
        after = self.session.execute(select(Estimate.__table__)).mappings().one()
        self.assertEqual(before, after)
        await users.delete_user(self.employee.id, self.db, self.owner)
        self.assertEqual(self.employee.token_version, 5)

    async def test_owner_self_and_unauthorized_deletion_rejected(self):
        await self.assert_http(403, users.delete_user(self.owner.id, self.db, self.employee))
        await self.assert_http(409, users.delete_user(self.owner.id, self.db, self.owner))
        await self.assert_http(404, users.delete_user(uuid.uuid4(), self.db, self.owner))
        self.assertEqual(len(await users.list_users(self.db)), 2)

    async def test_disable_is_reversible_but_deleted_accounts_cannot_be_edited(self):
        await users.update_user(self.employee.id, UserUpdate(is_active=False), self.db, self.owner)
        self.assertEqual(len(await users.list_users(self.db)), 2)
        await users.update_user(self.employee.id, UserUpdate(is_active=True), self.db, self.owner)
        self.assertTrue(self.employee.is_active)
        await users.delete_user(self.employee.id, self.db, self.owner)
        await self.assert_http(404, users.update_user(self.employee.id, UserUpdate(is_active=True), self.db, self.owner))
        await self.assert_http(404, users.reset_password(self.employee.id, PasswordInput(password='test-password-long'), self.db, self.owner))
        await self.assert_http(404, users.get_user_access(self.employee.id, self.db, self.owner))
        await self.assert_http(404, users.update_user_access(self.employee.id, UserAccessUpdate(pages=['estimates'], expected_updated_at=datetime.now(timezone.utc)), self.db, self.owner))

    async def test_local_and_portal_sessions_and_login_rejected(self):
        await users.delete_user(self.employee.id, self.db, self.owner)
        with patch.object(deps, 'decode_token', return_value={'sub': str(self.employee.id), 'ver': 4}):
            await self.assert_http(401, deps.get_current_user(HTTPAuthorizationCredentials(scheme='Bearer', credentials='test'), self.db))
        # Even an accidental active flag cannot revive a deleted account.
        self.employee.is_active = True
        self.session.commit()
        with patch.object(deps, 'decode_token', return_value={'sub': str(self.employee.id), 'ver': 5}):
            await self.assert_http(401, deps.get_current_user(HTTPAuthorizationCredentials(scheme='Bearer', credentials='test'), self.db))
        with patch.object(auth, 'verify_password', return_value=True):
            await self.assert_http(401, auth.login(LoginRequest(email='employee', password='unused'), self.db))
        with patch.object(portal_identity.uuid, 'uuid5', return_value=self.employee.id):
            await self.assert_http(401, portal_identity.resolve_user(self.db, {'sub':'external-user', 'name':'Employee', 'owner':False}))
        self.assertFalse(auth.user_profile(self.employee).workspace_preview_enabled)


class DeletionMigration(unittest.TestCase):
    def test_nullable_column_upgrade_and_downgrade_preserve_existing_users(self):
        path = Path(__file__).resolve().parents[1] / 'apps/backend/alembic/versions/0021_employee_deletion.py'
        spec = importlib.util.spec_from_file_location('deletion_migration', path)
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        engine = create_engine('sqlite://')
        with engine.begin() as conn:
            conn.execute(text('CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT, is_active BOOLEAN)'))
            conn.execute(text("INSERT INTO users VALUES ('existing', 'employee', 1)"))
            with Operations.context(MigrationContext.configure(conn)):
                migration.upgrade()
                self.assertEqual(conn.execute(text('SELECT deleted_at FROM users')).scalar(), None)
                migration.downgrade()
                self.assertEqual(conn.execute(text('SELECT id, email, is_active FROM users')).one(), ('existing', 'employee', 1))
        engine.dispose()
