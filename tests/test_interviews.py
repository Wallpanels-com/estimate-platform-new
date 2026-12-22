"""Synthetic, isolated public and staff interview workflow."""
from datetime import datetime, timezone, timedelta
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import MagicMock, patch
from uuid import uuid4

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused")
os.environ.setdefault("SECRET_KEY", "interview-tests-only")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))

from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.api.v1 import interviews as api
from app.services import backups


class Session:
    row = None
    candidate = SimpleNamespace(id=uuid4(), name="Synthetic applicant", vacancy_id=uuid4())

    async def get(self, table, key, **kwargs):
        if key == self.candidate.id:
            return self.candidate if table is api.Candidate else self.row

    async def scalar(self, query):
        if "invite_fingerprint" in str(query):
            return self.candidate.id if self.row else None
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
        # These isolated tests use a synthetic header. Real packet limits
        # are exercised with FFmpeg and PostgreSQL in test_video_library.
        self.check_duration = self.enterContext(patch.object(api, "check_duration"))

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
        self.assertRegex(token, r"^i[A-Za-z0-9_-]{22}$")
        previous = {"X-Interview": api.token(self.db.row, "invite", compact=False)}
        self.assertEqual(self.client.get(self.link, headers=previous).status_code, 200)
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

    def test_custom_limits_and_legacy_links(self):
        questions = ["Question one", "Question two"]
        for invalid in ([300], [181, 180], [300, 600], [180, "480"]):
            self.assertEqual(self.update("invite", 0, questions=questions, answer_seconds=invalid).status_code, 422)
        self.assertEqual(self.update("invite", 0, answer_seconds=[180]).status_code, 422)
        response = self.update("invite", 0, questions=questions, answer_seconds=[480, 240]).json()
        self.assertEqual(response["answer_seconds"], [480, 240])
        self.assertIsNone(response["invitation"])
        headers = {"X-Interview": response["invite"], "Content-Type": "video/webm"}
        status = self.client.get(self.link, headers=headers).json()
        self.assertEqual([b["answer_seconds"] for b in status["blocks"]], [480, 240])
        self.assertEqual(self.submit(headers).status_code, 201)
        self.assertEqual(self.check_duration.await_args.args[-1], 480)
        self.assertEqual(self.update("invite", 2, questions=questions, answer_seconds=[180, 180]).status_code, 409)
        self.assertEqual(self.update("invite", 2, questions=questions).json()["answer_seconds"], [480, 240])
        self.assertEqual(self.client.post(self.link + "/1/skip", headers=headers).status_code, 404)

    def test_legacy_skip_and_viewer(self):
        headers = self.invite()
        self.assertEqual(self.client.get(self.staff).json()["answer_seconds"], [180, 180])
        self.assertEqual(self.client.post(self.link + "/1/skip", headers=headers).status_code, 409)
        result = self.client.post(self.link + "/0/skip", headers=headers)
        self.assertEqual(result.status_code, 201)
        self.assertEqual(result.json()["skipped"], [0])
        self.assertEqual(result.json()["answered"], 1)
        self.assertEqual(self.client.post(self.link + "/0/skip", headers=headers).status_code, 409)
        self.assertEqual(self.submit(headers, 0).status_code, 409)
        self.assertEqual(self.submit(headers, 1).status_code, 201)
        shared = self.update("share", 3).json()
        self.assertEqual(shared["skipped"], [0])
        viewer = {"X-Interview": shared["viewer"]}
        self.assertEqual(self.client.get(self.link, headers=viewer).json()["skipped"], [0])
        self.assertEqual(self.client.post(self.link + "/0/skip", headers=viewer).status_code, 404)
        self.assertEqual(self.client.get(self.link + "/0", headers=viewer).status_code, 404)
        self.assertEqual(self.client.get(self.staff + "/0").status_code, 404)
        self.assertEqual(self.client.get(self.link + "/1", headers=viewer).content, self.clip)
        cursor = MagicMock()
        cursor.__iter__.side_effect = [iter([]), iter([]), iter([(self.db.candidate.id, self.db.row.answers)]),
                                       iter([]), iter([])]
        files = dict(backups.related_files(cursor, Path(self.storage)))
        recorded = api.media_path(self.db.candidate.id, self.db.row.answers[1]["id"])
        self.assertEqual(files, {recorded: len(self.clip)})

    def test_record_resume_review_share_and_revoke(self):
        headers = self.invite()
        self.assertEqual(self.submit(headers, 1).status_code, 409)
        self.assertEqual(self.submit(headers).status_code, 201)
        self.assertEqual(self.submit(headers).status_code, 409)
        self.assertEqual(self.update("share", 2).status_code, 409)
        self.assertEqual(self.update("invite", 2, questions=["Q"]).status_code, 409)
        session = self.client.get(self.link, headers=headers).json()
        self.assertEqual(session["answered"], 1)
        self.assertEqual(set(session), {"questions", "vacancy", "answered", "role", "skipped"})
        self.assertEqual(session["skipped"], [])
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


class SubmissionStore(Session):
    def __init__(self):
        self.owner = uuid4()
        self.candidate = SimpleNamespace(id=uuid4(), name="Trial", vacancy_id=api.PRACTICE_VACANCY,
                                         updated_by=str(self.owner))
        now = datetime.now(timezone.utc)
        self.answer = uuid4()
        self.clips = {
            self.answer: api.VideoClip(id=self.answer, candidate_id=self.candidate.id),
            uuid4(): api.VideoClip(candidate_id=uuid4()),
            uuid4(): api.VideoClip(candidate_id=None),
        }
        self.row = api.Interview(
            candidate_id=self.candidate.id, template_id=uuid4(), revision=3, invited_at=now,
            invite_nonce=uuid4(), invite_until=now + timedelta(days=1),
            viewer_nonce=uuid4(), viewer_until=now + timedelta(days=1),
            questions=["Question"], answers=[{"id": str(self.answer), "mime": "video/webm"}],
        )

    async def get(self, table, key, **kwargs):
        if table is api.VideoClip:
            return self.clips.get(key)
        return await super().get(table, key, **kwargs)

    async def delete(self, row):
        if isinstance(row, api.VideoClip):
            del self.clips[row.id]
        elif row is self.row:
            self.row = None
        else:
            raise AssertionError("Unexpected deletion")


class SubmissionDeletion(TestCase):
    def setUp(self):
        self.enterContext(patch.object(api.settings, "STORAGE_PATH", self.enterContext(TemporaryDirectory())))
        self.db = db = SubmissionStore()
        self.user = SimpleNamespace(id=db.owner, is_active=True,
                                    page_access=["hr_workspace", "hr_preview_recruitment"])
        app = isolated_app(db)
        app.dependency_overrides[api.get_current_user] = lambda: self.user
        self.client = self.enterContext(TestClient(app))
        self.path = api.media_path(db.candidate.id, db.answer)
        self.path.parent.mkdir(parents=True)
        self.path.write_bytes(b"synthetic")
        self.url = "/api/v1/hr/video-interviews/sessions/" + str(db.candidate.id)
        self.params = {"invited_at": db.row.invited_at.isoformat(), "revision": 3}

    def delete(self):
        return self.client.delete(self.url, params=self.params).status_code

    def test_only_practice_owner_with_hr_access_can_remove(self):
        self.user.page_access = ["hr_workspace", "hr_preview_employees"]
        self.assertEqual(self.delete(), 403)
        self.user.page_access.append("hr_preview_recruitment")
        self.user.id = uuid4()
        self.assertEqual(self.delete(), 403)
        self.assertTrue(self.path.is_file())
        self.db.candidate.vacancy_id = uuid4()
        self.assertEqual(self.delete(), 204)

    def test_expired_invitation_without_answer_can_be_removed(self):
        self.db.row.answers = []
        self.db.row.invite_until = datetime.now(timezone.utc) - timedelta(days=1)
        self.assertEqual(self.delete(), 204)
        self.assertTrue(self.path.is_file())

    def test_reject_changed_or_reissued_session_and_empty_invite(self):
        self.params["revision"] = 2
        self.assertEqual(self.delete(), 409)
        self.params["revision"] = 3
        original = self.db.row.invited_at
        self.db.row.invited_at += timedelta(microseconds=1)
        self.assertEqual(self.delete(), 409)
        self.db.row.invited_at = None
        self.assertEqual(self.delete(), 404)
        self.db.row.invited_at = original
        self.db.row.answers = []
        self.assertEqual(self.delete(), 409)
        self.assertTrue(self.path.is_file())
        self.assertIn(self.db.answer, self.db.clips)

    def test_delete_revokes_both_links_and_keeps_unrelated_media(self):
        headers = [{"X-Interview": api.token(self.db.row, role)} for role in ("viewer", "invite")]
        other = api.media_path(self.db.candidate.id, uuid4())
        other.write_bytes(b"unrelated")
        self.assertEqual(self.delete(), 204)
        self.assertFalse(self.path.exists())
        self.assertTrue(other.is_file())
        self.assertNotIn(self.db.answer, self.db.clips)
        self.assertEqual(len(self.db.clips), 2)
        self.assertEqual(self.delete(), 404)
        for header in headers:
            self.assertEqual(self.client.get("/api/v1/interviews", headers=header).status_code, 404)
        detail = f"/api/v1/hr/candidates/{self.db.candidate.id}/interview"
        self.assertEqual(self.client.get(detail).json()["answered"], 0)
        self.assertEqual(self.client.get(detail+"/0").status_code, 404)

    def test_commit_failure_keeps_file(self):
        with patch.object(self.db, "commit", side_effect=ConnectionError("interrupted")):
            with self.assertRaises(ConnectionError):
                self.delete()
        self.assertTrue(self.path.exists())
