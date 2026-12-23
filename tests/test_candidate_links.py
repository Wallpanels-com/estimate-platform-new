"""Guest view contract with synthetic HR records and an isolated file store."""
from datetime import datetime, timedelta, timezone
import importlib.util
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/unused")
os.environ.setdefault("SECRET_KEY", "local-test")

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from app.api.v1 import candidate_links as links
from app.models.hr import Candidate, CandidateAttachment, Vacancy, CandidateAIReview, CandidateLink
from app.core.database import Base, get_db
from app.services import hr_ai, hr_resume


@unittest.skipUnless(importlib.util.find_spec("aiosqlite"), "optional SQLite test driver")
class CandidateLinks(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        engine = create_async_engine("sqlite+aiosqlite://")
        self.addAsyncCleanup(engine.dispose)
        async with engine.begin() as conn:
            await conn.run_sync(lambda conn: Base.metadata.create_all(conn, tables=[
                m.__table__ for m in (Vacancy, Candidate, CandidateAttachment, CandidateAIReview, CandidateLink)]))
        self.session = async_sessionmaker(engine, expire_on_commit=False)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(patch.object(links.settings, "STORAGE_PATH", temp.name))
        async with self.session.begin() as db:
            job = Vacancy(name="SMM")
            db.add(job)
            await db.flush()
            c = Candidate(name="Test Person", vacancy_id=job.id, fingerprint="test", source="Manual",
                          notes="PRIVATE", email="cv@example.org", answers={"Skills":"Figma", "field_internal":"PRIVATE", "Исходная анкета": "My original resume", "other": "PRIVATE"})
            db.add(c)
            await db.flush()
            cv = CandidateAttachment(candidate_id=c.id, name="CV.txt", size=6, resume=True, created_by="PRIVATE")
            db.add_all([cv, CandidateAttachment(candidate_id=c.id, name="PRIVATE", size=4, created_by="PRIVATE")])
            await db.flush()
            path = Path(temp.name) / "hr-files" / str(c.id) / str(cv.id)
            path.parent.mkdir(parents=True)
            path.write_bytes(b"resume")
            self.ident, self.cv = c.id, cv.id
            source = await hr_resume.source(db, c, job)
            db.add(CandidateAIReview(candidate_id=c.id, source_hash=hr_ai.fingerprint(source),
                model="PRIVATE", created_by="PRIVATE", message_draft="PRIVATE",
                content={"summary":"A summary","summary_sources":[{"answer":"excerpt","internal":"PRIVATE"}],
                         "message_uk":"PRIVATE","experience":"2 years","strengths":[],"gaps":[]}))
        async def session():
            async with self.session.begin() as db:
                yield db
        self.app = FastAPI()
        self.app.include_router(links.router)
        self.app.dependency_overrides[get_db] = session
        self.client = await self.enterAsyncContext(AsyncClient(transport=ASGITransport(app=self.app),base_url="https://example.test"))
        self.path = f"/hr/candidates/{self.ident}/link"

    async def manage(self, method):
        self.app.dependency_overrides[links.get_current_user] = lambda: object()
        try:
            response = await self.client.request(method, self.path)
            response.raise_for_status()
            return response.json() if response.content else None
        finally:
            del self.app.dependency_overrides[links.get_current_user]

    async def denied(self, key):
        for path in ("/candidate-view", "/candidate-view/resume"):
            r = await self.client.get(path, headers={"X-Candidate-Link":key})
            self.assertEqual(r.status_code, 404)

    async def test_read_without_login_and_revoke(self):
        for method in ("GET", "POST", "DELETE"):
            self.assertIn((await self.client.request(method, self.path)).status_code, (401,403))
        data = await self.manage("POST")
        self.assertEqual(data, await self.manage("POST"))
        self.assertNotIn("key", await self.manage("GET"))
        key = data["key"]
        await self.denied("")
        await self.denied(key[:32]+"0"*64)
        headers={"X-Candidate-Link":key}
        r = await self.client.get("/candidate-view", headers=headers)
        self.assertEqual(r.status_code, 200)
        self.assertNotIn("PRIVATE", r.text)
        self.assertEqual(r.json()["profile"], {"skills": "Figma"})
        self.assertEqual(r.json()["email"], "cv@example.org")
        self.assertNotIn(str(self.ident), r.text)
        self.assertEqual(r.json()["review"]["summary"], "A summary")
        self.assertEqual(r.json()["text"],"My original resume")
        self.assertIn("no-store", r.headers["cache-control"])
        file = await self.client.get("/candidate-view/resume", headers=headers)
        self.assertEqual(file.content,b"resume")
        self.assertNotIn("content-disposition", file.headers)
        self.assertIn("no-store", file.headers["cache-control"])
        await self.manage("DELETE")
        await self.denied(key)
        self.assertNotEqual(key,(await self.manage("POST"))["key"])

    async def test_expiration_stale_review_and_file_change(self):
        key = (await self.manage("POST"))["key"]
        async with self.session.begin() as db:
            (await db.get(CandidateLink, self.ident)).expires_at = datetime.now(timezone.utc)-timedelta(seconds=1)
        await self.denied(key)
        key2 = (await self.manage("POST"))["key"]
        self.assertNotEqual(key,key2)
        async with self.session.begin() as db:
            (await db.get(CandidateAIReview, self.ident)).source_hash = "old"
        self.assertIsNone((await self.client.get("/candidate-view",headers={"X-Candidate-Link":key2})).json()["review"])
        async with self.session.begin() as db:
            (await db.get(CandidateAttachment, self.cv)).resume = False
        await self.denied(key2)
        key3 = (await self.manage("POST"))["key"]
        self.assertNotEqual(key2,key3)
        result = await self.client.get("/candidate-view",headers={"X-Candidate-Link":key3})
        self.assertIsNone(result.json()["filename"])
        self.assertEqual(result.json()["text"],"My original resume")
