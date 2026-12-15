"""In-memory assignment API checks with synthetic accounts and the actual migration."""
import importlib.util
import os
from pathlib import Path
import sys
from unittest import TestCase
from uuid import uuid4

os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused')
os.environ.setdefault('SECRET_KEY', 'unit-tests-only')
ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps/backend'))

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import Session
from app.api.deps import get_current_user
from app.api.v1.employee_pilot import router
from app.core.database import get_db
from app.models.user import User


class AsyncAdapter:
    """Reuse SQLAlchemy on SQLite, without an async database driver dependency."""
    def __init__(self, session):
        self.session = session

    async def get(self, *args):
        return self.session.get(*args)

    async def scalar(self, query):
        return self.session.scalar(query)

    async def scalars(self, query):
        return self.session.scalars(query)

    async def delete(self, row):
        self.session.delete(row)

    async def flush(self):
        self.session.flush()


class EmployeeAssignments(TestCase):
    path = '/employee-pilot/assignments'

    def setUp(self):
        engine = create_engine('sqlite://', poolclass=StaticPool, connect_args={'check_same_thread': False})
        self.addCleanup(engine.dispose)
        spec = importlib.util.spec_from_file_location(
            'assignments', ROOT / 'apps/backend/alembic/versions/0023_delegation.py')
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        with engine.begin() as connection:
            User.__table__.create(connection)
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
                spec = importlib.util.spec_from_file_location(
                    'progress', ROOT / 'apps/backend/alembic/versions/0028_task_progress.py')
                progress = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(progress)
                progress.upgrade()
        self.db = Session(engine, expire_on_commit=False)
        self.addCleanup(self.db.close)
        self.users = [User(name=name, email=f'{name}@example.invalid', password_hash='test',
                           page_access=['employee_pilot', 'employee_pilot_tasks'])
                      for name in ('author', 'recipient', 'other', 'limited', 'inactive')]
        self.author, self.recipient, self.other, limited, inactive = self.users
        limited.page_access = ['hr_workspace', 'hr_preview_employees', 'employee_pilot', 'employee_pilot_profile']
        inactive.is_active = False
        self.db.add_all(self.users)
        self.db.commit()
        self.actor = self.author
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_db] = lambda: AsyncAdapter(self.db)
        app.dependency_overrides[get_current_user] = lambda: self.actor
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        self.draft = dict(action='assignment_save', assignee_id=str(self.recipient.id),
                          revision=0, task_id=str(uuid4()), title='Test', due_date='2027-01-10',
                          priority='urgent')

    def save(self, **changes):
        return self.client.post(self.path, json=self.draft | changes)

    def mark(self, revision, completed):
        return self.client.post(self.path, json=dict(
            action='assignment_set', revision=revision, task_id=self.draft['task_id'], completed=completed))

    def test_shared_board_progress_and_revision(self):
        self.save()
        move = dict(action='assignment_set', revision=1, task_id=self.draft['task_id'],
                    completed=False, in_progress=True)
        self.actor = self.recipient
        self.assertEqual(self.client.post(self.path, json=move | {'completed': True}).status_code, 422)
        self.assertTrue(self.client.post(self.path, json=move).json()['tasks'][0]['in_progress'])
        self.actor = self.author
        self.assertTrue(self.client.get(self.path).json()['tasks'][0]['in_progress'])
        self.assertEqual(self.client.post(self.path, json=move).status_code, 403)
        self.assertEqual(self.mark(2, True).status_code, 403)
        self.actor = self.recipient
        self.assertFalse(self.mark(2, True).json()['tasks'][0]['in_progress'])

    def test_delegation_retries_revision_completion_and_reassignment(self):
        self.assertEqual(self.save().status_code, 200)
        data = self.save().json()
        self.assertEqual(len(data['tasks']), 1)
        self.assertEqual(data['tasks'][0]['peer'], 'recipient')
        self.assertTrue(data['tasks'][0]['outgoing'])
        self.assertEqual(self.mark(1, True).status_code, 403)
        self.assertEqual(self.save(title='Edited', revision=1).status_code, 200)
        self.actor = self.recipient
        self.assertEqual(self.save(revision=2, assignee_id=str(self.other.id)).status_code, 403)
        self.assertEqual(self.mark(1, True).status_code, 409)
        row = self.mark(2, True).json()['tasks'][0]
        self.assertEqual(row['peer'], 'author')
        self.assertFalse(row['outgoing'])
        self.assertTrue(row['completed_at'])
        self.assertEqual(row['title'], 'Edited')
        self.actor = self.author
        self.assertTrue(self.client.get(self.path).json()['tasks'][0]['completed'])
        self.assertEqual(self.mark(3, False).status_code, 403)
        self.actor = self.recipient
        self.assertEqual(self.mark(3, False).status_code, 200)
        self.actor = self.author
        self.assertEqual(self.save(revision=4, assignee_id=str(self.other.id)).status_code, 200)
        self.actor = self.recipient
        self.assertEqual(self.client.get(self.path).json()['tasks'], [])
        self.assertEqual(self.mark(5, True).status_code, 404)

    def test_delete_and_move_permissions(self):
        self.save()
        remove = dict(action='assignment_delete', task_id=self.draft['task_id'], revision=1)
        move = dict(remove, action='assignment_set', completed=False, in_progress=True)
        self.assertEqual(self.client.post(self.path, json=move).status_code,403)
        self.actor = self.other
        self.assertEqual(self.client.post(self.path,json=remove).status_code,404)
        self.actor = self.recipient
        self.assertEqual(self.client.post(self.path,json=remove).status_code,403)
        self.assertEqual(self.client.post(self.path,json=move).status_code,200)
        self.actor = self.author
        self.assertEqual(self.client.post(self.path,json=remove).status_code,409)
        self.assertEqual(self.client.post(self.path,json=dict(remove,revision=2)).json()['tasks'],[])
        self.actor = self.recipient
        self.assertEqual(self.client.get(self.path).json()['tasks'],[])

    def test_authorization_and_private_fields(self):
        self.assertEqual(self.save().status_code, 200)
        self.actor = self.other
        response = self.client.get(self.path)
        self.assertEqual(response.headers['cache-control'], 'private, no-store')
        self.assertNotIn('example.invalid', response.text)
        self.assertEqual(response.json()['tasks'], [])
        self.assertEqual([user['name'] for user in response.json()['people']], ['author', 'limited', 'recipient'])
        self.assertEqual(self.mark(1, True).status_code, 404)
        self.assertEqual(self.save(revision=1).status_code, 404)
        self.assertEqual(self.save(author_id=str(self.author.id)).status_code, 422)
        for who in (self.other, self.users[4]):
            self.assertEqual(self.save(assignee_id=str(who.id)).status_code, 422)
        self.recipient.page_access = ['estimates']
        self.actor = self.recipient
        self.assertEqual(self.mark(1, True).status_code, 200)
        self.actor = self.users[3]
        self.assertEqual(self.save(task_id=str(uuid4())).status_code, 200)
        self.recipient.deleted_at = self.recipient.created_at
        for self.actor in [self.recipient, self.users[4]]:
            self.assertEqual(self.client.get(self.path).status_code, 403)
            self.assertEqual(self.mark(1, True).status_code, 403)
