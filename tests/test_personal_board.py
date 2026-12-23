"""Run the real validation, owner checks and revision writes on an isolated database."""
import os
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused")
os.environ.setdefault("SECRET_KEY", "unit-tests-only")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))

from fastapi import FastAPI, Request
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.api.v1 import personal_board as api
from app.services import page_access
from app.models.user import User


class LocalSession:
    """Keep the API contract without an extra async driver for SQLite."""

    def __init__(self, db):
        self.db = db

    async def get(self, *args):
        return self.db.get(*args)

    async def scalar(self, stmt):
        return self.db.scalar(stmt)

    async def commit(self):
        self.db.commit()


route = "/api/v1/employee-pilot/board"


def workspace():
    cards = [dict(id=k, x=0, y=0, title="Тема", note="", color=0) for k in "ab"]
    edge = dict(id="e", source="a", target="b", kind="branch", label="")
    return dict(revision=0, maps=[dict(id="one", title="Карта", cards=cards, links=[edge])])


class PersonalBoardTests(TestCase):
    def setUp(self):
        self.owner_id = uuid4()
        self.user = SimpleNamespace(id=self.owner_id, is_active=True, deleted_at=None)
        self.engine = create_engine("sqlite://", poolclass=StaticPool,
                                    connect_args={"check_same_thread": False})
        self.addCleanup(self.engine.dispose)
        api.PersonalBoard.__table__.create(self.engine)
        owner = patch.object(page_access.settings, "ACCESS_MANAGER_USER_ID", self.owner_id)
        owner.start()
        self.addCleanup(owner.stop)
        app = FastAPI()
        app.include_router(api.router, prefix="/api/v1")

        async def auth(request: Request):
            await page_access.authorize_request(self.user, None, request)
            return self.user

        async def session():
            with Session(self.engine) as db:
                yield LocalSession(db)

        app.dependency_overrides[api.get_current_user] = auth
        app.dependency_overrides[api.get_db] = session
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def test_access_and_identity(self):
        for fields in [dict(id=uuid4(), page_access=["employee_pilot_overview", "users"]),
                       dict(is_active=False), dict(deleted_at=True),
                       dict(_portal_profile={"owner": False, "module": "estimating"}),
                       dict(_portal_profile={"owner": True, "module": "hr"})]:
            with patch.dict(vars(self.user), fields):
                self.assertEqual(self.client.get(route).status_code, 403)
                self.assertEqual(self.client.put(route, json=workspace()).status_code, 403)
        self.assertEqual(self.client.put(route, json={**workspace(), "owner_id":str(uuid4())}).status_code,422)

    def test_persistence_and_concurrent_edits(self):
        self.assertEqual(self.client.get(route).json(), {"maps": [], "revision": 0})
        data = workspace()
        self.assertEqual(self.client.put(route, json=data).json(), {"revision": 1})
        self.assertEqual(self.client.put(route, json=data).json(), {"revision": 1})
        data["maps"][0]["title"] = "Обновлено"
        self.assertEqual(self.client.put(route, json=data).status_code, 409)
        data["revision"] = 1
        self.assertEqual(self.client.put(route, json=data).json(), {"revision": 2})
        data["maps"][0]["title"] = "Вторая вкладка"
        self.assertEqual(self.client.put(route, json=data).status_code, 409)
        result = self.client.get(route)
        self.assertIn("no-store", result.headers["cache-control"])
        self.assertEqual(result.json()["maps"][0]["title"], "Обновлено")

    def test_structure(self):
        for edge in [dict(target="z"),dict(source="b"),dict(target="a", source="b",id="e2")]:
            data = workspace()
            links = data["maps"][0]["links"]
            links.append({**links[0],**edge})
            self.assertEqual(self.client.put(route, json=data).status_code,422)
        data=workspace()
        data["maps"][0]["cards"][0]["x"]=1e12
        self.assertEqual(self.client.put(route,json=data).status_code,422)
