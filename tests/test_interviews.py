"""Synthetic, isolated public and staff interview workflow."""
from datetime import datetime, timezone, timedelta
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from uuid import uuid4

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused")
os.environ.setdefault("SECRET_KEY", "interview-tests-only")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))

from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.api.v1 import interviews as api


class Session:
    row = None
    candidate = SimpleNamespace(id=uuid4(), name="Synthetic applicant", vacancy_id=uuid4())

    async def get(self, table, key, **kwargs):
        if key == self.candidate.id:
            return self.candidate if table is api.Candidate else self.row

    async def scalar(self, query):
        return "Synthetic vacancy"

    def add(self, row):
        self.row = row

    async def rollback(self):
        pass

    async def flush(self):
        pass

    async def commit(self):
        pass


def isolated_app(db):
    app = FastAPI()
    app.include_router(api.router, prefix="/api/v1")
    app.dependency_overrides[api.get_db] = lambda: db
    app.dependency_overrides[api.get_current_user] = lambda: SimpleNamespace(name="Recruiter")
    return app


class InterviewFlow(TestCase):
    def setUp(self):
        self.storage = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.object(api.settings, "STORAGE_PATH", self.storage))
        self.db = Session()
        self.app = isolated_app(self.db)
        self.staff = f"/api/v1/hr/candidates/{self.db.candidate.id}/interview"
        self.link = "/api/v1/interviews"
        self.client = self.enterContext(TestClient(self.app))
        self.clip = b"\x1a\x45\xdf\xa3webm" + b"x"*2048

    def update(self, action, revision, **body):
        return self.client.post(self.staff, json={"action": action, "revision": revision, **body})

    def invite(self):
        reply = self.update("invite", 0, questions=["Question one", "Question two"])
        self.assertEqual(reply.status_code, 200)
        return {"X-Interview": reply.json()["invite"], "Content-Type": "video/webm"}

    def submit(self, headers, index=0):
        return self.client.post(f"{self.link}/{index}", headers=headers, content=self.clip)

    def test_staff_only_and_validation(self):
        self.assertEqual(self.update("invite", 0, questions=["   "]).status_code, 422)
        self.assertEqual(self.update("invite", 0, questions=["Q"]*9).status_code, 422)
        self.app.dependency_overrides.pop(api.get_current_user)
        self.assertEqual(self.client.get(self.staff).status_code, 403)
        self.assertEqual(self.client.get(self.staff+"/0").status_code, 403)
        self.assertEqual(self.update("invite", 0, questions=["Q"]).status_code, 403)

    def test_recording_survives_uncertain_commit_acknowledgement(self):
        headers = self.invite()
        with patch.object(self.db, "commit", side_effect=ConnectionError("lost acknowledgement")):
            with self.assertRaises(ConnectionError):
                self.submit(headers)
        answer, = self.db.row.answers
        path = api.media_path(self.db.candidate.id, answer["id"])
        self.assertEqual(path.stat().st_size, answer["size"])

    def test_caps_revoke_expiry_and_tamper(self):
        headers = self.invite()
        token = headers["X-Interview"]
        self.assertRegex(token, r"^i[A-Za-z0-9_-]{43}$")
        old = {"X-Interview": api.token(self.db.row, "invite", legacy=True)}
        self.assertEqual(self.client.get(self.link, headers=old).status_code, 200)
        for bad in ("", token+"X", "v" + token[1:], token[:-2]+"!!", "invite.foo.bar"):
            self.assertEqual(self.client.get(self.link, headers={"X-Interview": bad}).status_code, 404)
        self.assertEqual(self.update("revoke_invite", 0).status_code, 409)
        self.assertEqual(self.update("revoke_invite", 1).status_code, 200)
        self.assertEqual(self.submit(headers).status_code, 404)
        self.assertEqual(self.client.get(self.link, headers=old).status_code, 404)
        renewed = self.update("invite", 2).json()["invite"]
        self.assertNotEqual(renewed, token)
        self.assertEqual(self.submit(headers).status_code, 404)
        self.db.row.invite_until = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.assertIsNone(self.client.get(self.staff).json()["invite"])
        self.assertEqual(self.client.get(self.link, headers={"X-Interview": renewed}).status_code, 404)

    def test_invalid_media_and_upload_limit(self):
        headers = self.invite()
        bad = self.client.post(self.link+"/0", headers=headers, content=b"not a movie"*2048)
        self.assertEqual(bad.status_code, 415)
        with patch.object(api, "MAX_BYTES", 2048):
            self.assertEqual(self.submit(headers).status_code, 413)
        self.assertEqual(self.db.row.answers, [])
        self.assertEqual([p for p in Path(self.storage).rglob("*") if p.is_file()], [])

    def test_record_resume_review_share_and_revoke(self):
        headers = self.invite()
        self.assertEqual(self.submit(headers, 1).status_code, 409)
        self.assertEqual(self.submit(headers).status_code, 201)
        self.assertEqual(self.submit(headers).status_code, 409)
        self.assertEqual(self.update("share", 2).status_code, 409)
        self.assertEqual(self.update("invite", 2, questions=["Q"]).status_code, 409)
        session = self.client.get(self.link, headers=headers).json()
        self.assertEqual(session["answered"], 1)
        self.assertEqual(set(session), {"questions", "vacancy", "answered", "role"})
        self.assertEqual(self.client.get(self.link+"/0", headers=headers).status_code, 404)
        self.assertEqual(self.client.get(self.staff+"/0").content, self.clip)
        self.assertEqual(self.submit(headers, 1).status_code, 201)
        share = self.update("share", 3).json()
        viewer = {"X-Interview": share["viewer"]}
        self.assertEqual(self.submit(viewer).status_code, 404)
        self.assertEqual(self.client.get(self.link, headers=viewer).json()["name"], self.db.candidate.name)
        for i in (0, 1):
            reply = self.client.get(self.link+"/"+str(i), headers=viewer)
            self.assertEqual(reply.content, self.clip)
            self.assertIn("no-store", reply.headers["cache-control"])
        self.assertEqual(self.update("revoke_viewer", 4).status_code, 200)
        self.assertEqual(self.client.get(self.link+"/0", headers=viewer).status_code, 404)
        self.assertEqual(self.client.get(self.staff+"/0").content, self.clip)
