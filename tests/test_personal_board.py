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

    async def execute(self, stmt):
        return self.db.execute(stmt)

    async def scalars(self, stmt):
        return self.db.scalars(stmt)

    def add(self, row):
        self.db.add(row)

    async def delete(self, row):
        self.db.delete(row)

    async def commit(self):
        self.db.commit()


route = "/api/v1/employee-pilot/board"


def workspace():
    cards = [dict(id=k, x=0, y=0, title="Тема", note="", color=0) for k in "ab"]
    edge = dict(id="e", source="a", target="b", kind="branch", label="")
    return dict(revision=0, content=dict(id="one", title="Карта", cards=cards, links=[edge]))


class PersonalBoardTests(TestCase):
    def setUp(self):
        self.owner_id = uuid4()
        self.user = SimpleNamespace(id=self.owner_id, is_active=True, deleted_at=None)
        self.engine = create_engine("sqlite://", poolclass=StaticPool,
                                    connect_args={"check_same_thread": False})
        self.addCleanup(self.engine.dispose)
        for model in (User, api.BoardMap, api.BoardMember, api.BoardComment):
            model.__table__.create(self.engine)
        self.editor_id = uuid4()
        self.grants = ["employee_pilot", "employee_pilot_board"]
        with Session(self.engine) as db:
            for uid, name in [(self.owner_id, "Owner"), (self.editor_id, "Editor")]:
                db.add(User(id=uid, name=name, email=name+'@example.org', password_hash='fake',
                            page_access=self.grants))
            db.commit()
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
                self.assertEqual(self.client.put(route+"/maps", json=workspace()).status_code, 403)
        self.assertEqual(self.client.put(route+"/maps", json={**workspace(), "owner_id":str(uuid4())}).status_code,422)

    def test_persistence_and_concurrent_edits(self):
        self.assertEqual(self.client.get(route).json()["maps"], [])
        data = workspace()
        self.assertEqual(self.client.put(route+"/maps", json=data).json(), {"revision": 1})
        self.assertEqual(self.client.put(route+"/maps", json=data).json(), {"revision": 1})
        data["content"]["title"] = "Обновлено"
        self.assertEqual(self.client.put(route+"/maps", json=data).status_code, 409)
        data["revision"] = 1
        self.assertEqual(self.client.put(route+"/maps", json=data).json(), {"revision": 2})
        data["content"]["title"] = "Вторая вкладка"
        self.assertEqual(self.client.put(route+"/maps", json=data).status_code, 409)
        result = self.client.get(route)
        self.assertIn("no-store", result.headers["cache-control"])
        self.assertEqual(result.json()["maps"][0]["title"], "Обновлено")

    def test_optional_card_icon(self):
        data = workspace()
        cards = data["content"]["cards"]
        cards[0]["icon"] = "rocket"
        self.assertEqual(self.client.put(route + "/maps", json=data).status_code, 200)
        saved = self.client.get(route).json()["maps"][0]["cards"]
        self.assertEqual(saved[0]["icon"], "rocket")
        self.assertNotIn("icon", saved[1])
        data["revision"] = 1
        cards[0]["icon"] = "<svg>"
        self.assertEqual(self.client.put(route + "/maps", json=data).status_code, 422)
        del cards[0]["icon"]
        self.assertEqual(self.client.put(route + "/maps", json=data).status_code, 200)
        self.assertNotIn("icon", self.client.get(route).json()["maps"][0]["cards"][0])

    def test_structure(self):
        for edge in [dict(target="z"),dict(source="b"),dict(target="a", source="b",id="e2")]:
            data = workspace()
            links = data["content"]["links"]
            links.append({**links[0],**edge})
            self.assertEqual(self.client.put(route+"/maps", json=data).status_code,422)
        data=workspace()
        data["content"]["cards"][0]["x"]=1e12
        self.assertEqual(self.client.put(route+"/maps",json=data).status_code,422)

    def test_specific_map_grant_and_comments(self):
        data = workspace()
        maps = route + "/maps"
        membership = maps + "/one/members/" + str(self.editor_id)
        comments = maps + "/one/comments/a"
        self.assertEqual(self.client.put(maps, json=data).status_code, 200)
        private = workspace()
        private["content"]["id"] = "private"
        self.assertEqual(self.client.put(maps, json=private).status_code, 200)
        editor = dict(id=self.editor_id, name='Editor', page_access=self.grants)
        with patch.dict(vars(self.user), editor):
            self.assertEqual(self.client.get(route).json()["maps"], [])
            self.assertEqual(self.client.get(comments).status_code, 404)
            self.assertEqual(self.client.put(membership).status_code, 404)
            self.assertEqual(self.client.put(maps, json=data).status_code, 404)
        self.assertEqual(self.client.put(membership).status_code, 204)
        with patch.dict(vars(self.user), editor):
            first = self.client.get(route).json()
            self.assertEqual([v['id'] for v in first['maps']], ['one'])
            self.assertFalse(first['info']['one']['owner'])
            self.assertNotIn('maps', self.client.get(route+'?since='+first['stamp']).json())
            data.update(revision=1)
            data["content"].update(title="Изменено")
            self.assertEqual(self.client.put(maps, json=data).json()["revision"], 2)
            self.assertEqual(self.client.delete(maps+"/one?revision=2").status_code, 404)
            self.assertEqual(self.client.post(comments,json={"body":"Hello","author":"Owner"}).status_code,422)
            self.assertEqual(self.client.post(comments,json={"body":"Привет"}).status_code,204)
            with patch.dict(vars(self.user),page_access=["employee_pilot"]):
                self.assertEqual(self.client.get(comments).status_code,403)
        self.assertEqual(self.client.get(comments).json()[0]["author"],"Editor")
        self.assertEqual(self.client.get(route).json()['info']['one']['counts'],{'a':1})
        self.assertEqual(self.client.delete(membership).status_code,204)
        with patch.dict(vars(self.user), editor):
            self.assertEqual(self.client.get(comments).status_code,404)
            self.assertEqual(self.client.put(maps,json=data).status_code,404)
            self.assertEqual(self.client.get(route).json()["maps"],[])

    def test_seed_and_status_validation(self):
        import json
        plan = json.loads((Path(__file__).parents[1]/"apps/backend/alembic/versions/crm_plan.json").read_text())
        api.MindMap.model_validate(plan)
        cards = plan['cards']
        for tag in ('solve','task','action','tell','test','risk'):
            self.assertEqual(sum(c.get('status')==tag for c in cards),18 if tag=="action" else 13)
        for parent in {e['source'] for e in plan['links']}:
            children = {e['target'] for e in plan['links'] if e['source']==parent}
            group = [c for c in cards if c['id'] in children]
            for i,a in enumerate(group):
                for b in group[i+1:]:
                    self.assertTrue(abs(a['x']-b['x']) >= 254 or abs(a['y']-b['y']) >= 158)
        cards[0]['status']="missing"
        self.assertEqual(self.client.put(route+"/maps",json={"revision":0,"content":plan}).status_code,422)
