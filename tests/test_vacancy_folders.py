"""Folder actions leave personal preferences, imports and applications intact."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://unused:unused@127.0.0.1/unused")
os.environ.setdefault("SECRET_KEY", "local-test")

from pydantic import ValidationError
from fastapi import HTTPException, Response
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from starlette.requests import Request
from app.api.v1 import vacancy_folders as api
from app.models.hr import Vacancy, VacancyLayout, PRACTICE_VACANCY
from app.services.page_access import authorize_request


class LayoutTests(unittest.TestCase):
    def setUp(self):
        self.row = VacancyLayout(id=1, revision=0, root=[], folders=[])
        self.jobs = [str(uuid4()) for _ in range(4)]

    def change(self, action, **data):
        api.change(self.row, api.Edit(revision=self.row.revision, action=action, **data), self.jobs)

    def test_move_reorder_restore_and_remove(self):
        self.change("create", name="Sales")
        self.change("create", name="Design", job=self.jobs[0])
        a, b = [f["id"] for f in self.row.folders]
        self.change("move", job=self.jobs[2], folder=a)
        self.change("move", job=self.jobs[1], folder=a, before=self.jobs[2])
        self.change("reorder", folder=b, before=a)
        self.assertEqual(self.row.folders[1]["jobs"], self.jobs[1:3])
        self.change("rename", folder=b, name="PM")
        self.change("move", job=self.jobs[2], before=self.jobs[3])
        self.change("remove", folder=a)
        self.assertEqual(self.row.folders, [dict(id=b, name="PM", jobs=self.jobs[:1])])
        self.assertEqual(self.row.root, [self.jobs[i] for i in (2, 3, 1)])
        self.assertEqual(self.row.revision, 8)

    def test_folder_icon_survives_rename_and_move(self):
        self.change("create", name="USA", icon="flag")
        folder = self.row.folders[0]["id"]
        self.change("rename", folder=folder, name="USA Team")
        self.change("move", job=self.jobs[1], folder=folder)
        self.assertEqual(self.row.folders[0]["icon"], "flag")
        self.change("rename", folder=folder, name="USA Team", icon="globe")
        self.assertEqual(self.row.folders[0]["icon"], "globe")
        with self.assertRaises(ValidationError):
            self.change("rename", folder=folder, name="USA Team", icon="unknown")
        self.assertEqual(self.row.revision, 4)

    def test_invalid_and_stale_commands_are_not_applied(self):
        self.change("create", name="США   Майами")
        for command in [
            api.Edit(action="create", name="New", revision=0),
            api.Edit(action="create", name="сша майами", revision=1),
            api.Edit(action="create", name="  ", revision=1),
            api.Edit(action="remove", folder=uuid4(), revision=1),
            api.Edit(action="move", job=PRACTICE_VACANCY, revision=1),
            api.Edit(action="move", job=self.jobs[0], before=self.jobs[0], revision=1),
        ]:
            with self.assertRaises(HTTPException):
                api.change(self.row, command, self.jobs)
        self.assertEqual(self.row.revision, 1)
        self.assertEqual(self.row.folders[0]["name"], "США Майами")
        self.assertEqual(self.row.root, [])


class FolderAccess(unittest.IsolatedAsyncioTestCase):
    async def test_recruitment_grant_required(self):
        user = SimpleNamespace(id=uuid4(), is_active=True, deleted_at=None,
                               page_access=["hr_workspace", "hr_preview_documents"])
        req = Request(dict(type="http", method="POST", path="/api/v1/hr/recruitment/vacancy-folders",
                           headers=[], query_string=b""))
        with self.assertRaises(HTTPException):
            await authorize_request(user, None, req)
        user.page_access.append("hr_preview_recruitment")
        await authorize_request(user, None, req)

    @unittest.skipUnless(os.getenv("TEST_EMPLOYEE_PILOT_DATABASE_URL"), "Local Postgres only")
    async def test_shared_across_sessions_and_archives(self):
        url = make_url(os.environ["TEST_EMPLOYEE_PILOT_DATABASE_URL"])
        assert url.host in ("localhost", "127.0.0.1", "::1")
        schema = "folder_test_" + uuid4().hex
        engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
        try:
            async with engine.begin() as conn:
                await conn.execute(text("create schema " + schema))
                for table in (Vacancy, VacancyLayout):
                    await conn.run_sync(table.__table__.create)
            sessions = async_sessionmaker(engine)
            job = uuid4()
            async with sessions.begin() as db:
                db.add(Vacancy(id=job, name="Synthetic"))
                data = await api.edit(api.Edit(action="create", name="PM", revision=0, job=job), db, "A")
            async with sessions.begin() as db:
                self.assertEqual(await api.layout(Response(), db, "B"), data)
                with self.assertRaises(HTTPException) as stale:
                    await api.edit(api.Edit(action="create", name="HR", revision=0), db, "B")
                self.assertEqual(stale.exception.status_code, 409)
                (await db.get(Vacancy, job)).archived = True
            async with sessions.begin() as db:
                with self.assertRaises(HTTPException):
                    await api.edit(api.Edit(action="move", job=job, revision=1), db, "B")
                self.assertEqual((await api.layout(Response(), db, "B"))["folders"][0]["jobs"], [str(job)])
                second = uuid4()
                db.add(Vacancy(id=second, name="Other"))
                folder = data["folders"][0]["id"]
                await api.edit(api.Edit(action="move", job=second, folder=folder, revision=1), db, "B")
            async with sessions.begin() as db:
                await api.edit(api.Edit(action="remove", folder=folder, revision=2), db, "A")
            async with sessions.begin() as db:
                restored = await api.layout(Response(), db, "B")
                self.assertEqual(restored["folders"], [])
                self.assertEqual(restored["root"], [str(job), str(second)])
                self.assertTrue((await db.get(Vacancy, job)).archived)
                self.assertFalse((await db.get(Vacancy, second)).archived)
        finally:
            async with engine.begin() as conn:
                await conn.execute(text("drop schema if exists " + schema + " cascade"))
            await engine.dispose()
