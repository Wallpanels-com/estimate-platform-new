"""Interview integration test. Uses a private PostgreSQL schema and synthetic media only."""

import json
import asyncio
from concurrent.futures import ThreadPoolExecutor
import threading
import os
import shutil
import subprocess
import sys
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase, skipUnless
from unittest.mock import patch
from uuid import uuid4

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
os.environ.setdefault(
    "DATABASE_URL", "postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused"
)
os.environ.setdefault("SECRET_KEY", "interview-tests-only")

from app.api.v1 import interviews as api
from app.api.v1 import recruitment as mail
from app.core.database import Base
from app.services import interview_media as media

URL = os.environ.get("TEST_VIDEO_DATABASE_URL", "")
LIB = "/hr/video-interviews"


def synthetic_clip():
    return subprocess.run(
        [
            "ffmpeg",
            "-v",
            "error",
            "-f",
            "lavfi",
            "-i",
            "testsrc=size=160x120:rate=5",
            "-f",
            "lavfi",
            "-i",
            "sine=frequency=440:sample_rate=16000",
            "-t",
            "2",
            "-c:v",
            "libvpx",
            "-c:a",
            "libopus",
            "-f",
            "webm",
            "pipe:1",
        ],
        capture_output=True,
        check=True,
    ).stdout


@skipUnless(
    URL
    and make_url(URL).host in ("localhost", "127.0.0.1", "::1")
    and shutil.which("ffmpeg"),
    "Requires TEST_VIDEO_DATABASE_URL on localhost and ffmpeg",
)
class LibraryFlow(TestCase):
    def setUp(self):
        profile = SimpleNamespace(is_active=True, id=uuid4(), name="Recruiter")
        self.profile = profile
        self.enterContext(
            patch.object(api.settings, "ACCESS_MANAGER_USER_ID", profile.id)
        )
        folder = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.object(api.settings, "STORAGE_PATH", folder))
        self.enterContext(
            patch.object(api.settings, "GROQ_API_KEY", "fake-key-offline-only")
        )
        schema = "test_video_" + uuid4().hex
        engine = create_async_engine(
            make_url(URL).set(drivername="postgresql+asyncpg"),
            connect_args={"server_settings": {"search_path": schema}},
        )
        sf = async_sessionmaker(engine, expire_on_commit=False)
        self.enterContext(patch.object(media, "AsyncSessionLocal", sf))
        self.job, self.person, other, self.other = (uuid4() for _ in range(4))
        self.staff = f"/hr/candidates/{self.person}/interview"

        @asynccontextmanager
        async def lifespan(app):
            async with engine.begin() as conn:
                await conn.execute(text(f"CREATE SCHEMA {schema}"))
                tables = [
                    model.__table__
                    for model in (
                        api.Candidate,
                        api.Vacancy,
                        api.Interview,
                        api.InterviewReview,
                        api.VideoTemplate,
                        api.VideoClip,
                        mail.Mailbox,
                        mail.MailTemplate,
                        mail.CandidateMessage,
                        mail.Incoming,
                        mail.Outgoing,
                    )
                ]
                await conn.run_sync(Base.metadata.create_all, tables=tables)
            try:
                async with sf.begin() as db:
                    db.add_all(
                        [
                            api.Vacancy(id=self.job, name="QA"),
                            api.Vacancy(id=other, name="PM"),
                        ]
                    )
                    await db.flush()
                    db.add_all(
                        [
                            api.Candidate(
                                id=cid,
                                name="Synthetic",
                                email="qa@example.org",
                                vacancy_id=j,
                                fingerprint="test",
                            )
                            for cid, j in ((self.person, self.job), (self.other, other))
                        ]
                    )
                yield
            finally:
                async with engine.begin() as conn:
                    await conn.execute(text(f"DROP SCHEMA {schema} CASCADE"))
                await engine.dispose()

        async def session():
            async with sf() as db:
                yield db
                await db.commit()

        app = FastAPI(lifespan=lifespan)
        app.include_router(api.router)
        app.include_router(mail.router)
        app.dependency_overrides[api.get_db] = session
        app.dependency_overrides[api.get_current_user] = lambda: profile
        self.api = self.enterContext(TestClient(app))

    def test_recruiters_share_profile_and_permanent_link_without_widening_access(self):
        client = self.api
        invite = client.post(self.staff, json={
            "action": "invite", "revision": 0, "questions": ["Name a project"],
        }).json()
        headers = {"X-Interview": invite["invite"]}
        card = f"{LIB}/sessions/{self.person}/candidate"
        params = {"invited_at": invite["invited_at"]}
        opened = client.get(card, params=params)
        self.assertEqual(opened.status_code, 200, opened.text)
        self.assertEqual(opened.json()["candidate"]["id"], str(self.person))
        self.assertEqual(opened.json()["vacancy"], "QA")
        self.assertIn("no-store", opened.headers["cache-control"])
        self.assertEqual(client.get(card, params={"invited_at": "2023-01-01T00:00:00Z"}).status_code, 404)
        self.assertEqual(client.get(f"{LIB}/sessions/{self.other}/candidate", params=params).status_code, 404)
        self.assertEqual(client.get("/interviews", headers=headers).json()["recording_policy"], api.VIEW_POLICY)
        self.assertEqual(client.post("/interviews/consent", headers={
            **headers, "X-Interview-Consent": "video-v1"}).status_code, 422)
        self.assertEqual(client.post("/interviews/consent", headers={
            **headers, "X-Interview-Consent": api.VIEW_POLICY}).status_code, 204)
        clip = synthetic_clip()
        self.assertEqual(client.post("/interviews/0", headers={
            **headers, "Content-Type": "video/webm"}, content=clip).status_code, 201)
        self.assertIsNone(client.get(self.staff).json()["reviewed_at"])
        def change(action):
            revision = client.get(self.staff).json()["revision"]
            result = client.post(self.staff, json={"action":action, "revision": revision})
            self.assertEqual(result.status_code, 200, result.text)
            return result.json()
        shared = change("share")
        self.assertTrue(shared["viewer_indefinite"])
        self.assertFalse(shared["temporary_consent"])
        self.assertIsNone(shared["viewer_until"])
        self.assertNotIn(api.VIEWER_KEY, str(shared))
        viewer = {"X-Interview": shared["viewer"]}
        self.assertEqual(client.get(self.staff).json()["viewer"], shared["viewer"])
        self.assertEqual(client.get("/interviews/0", headers=viewer).content, clip)
        self.assertEqual(client.post("/interviews/0/skip", headers=viewer).status_code, 404)
        self.assertNotIn(api.VIEWER_KEY, client.get("/interviews", headers=viewer).text)
        self.profile.page_access = ["hr_workspace", "hr_preview_overview"]
        with patch.object(self.profile, "id", uuid4()):
            self.assertEqual(client.get(card, params=params).status_code, 403)
            self.assertEqual(client.get(self.staff).status_code, 403)
            for action in ("share", "revoke_viewer", "revoke_temporary_viewer"):
                self.assertEqual(client.post(self.staff, json={
                    "action": action, "revision": shared["revision"],
                }).status_code, 403)
            self.profile.page_access.append("hr_preview_recruitment")
            colleague_card = client.get(card, params=params)
            self.assertEqual(colleague_card.json()["candidate"]["id"], str(self.person))
            self.assertIn("no-store", colleague_card.headers["cache-control"])
            self.assertIsNone(client.get(self.staff).json()["reviewed_at"])
            self.assertEqual(client.get(self.staff).json()["viewer"], shared["viewer"])
            self.assertEqual(change("share")["viewer"], shared["viewer"])

        # Simulate a link sent by another recruiter before the rollout.
        async def existing_temporary_link():
            async with media.AsyncSessionLocal.begin() as db:
                row = await db.get(api.Interview, self.person)
                row.viewer_nonce = uuid4()
                row.viewer_until = datetime.now(UTC) + timedelta(days=3)
                return api.token(row, "viewer")

        staff_link = {"X-Interview": client.portal.call(existing_temporary_link)}
        self.assertNotEqual(viewer, staff_link)
        self.assertEqual(client.get("/interviews/0", headers=staff_link).content, clip)
        self.assertEqual(client.get("/interviews/0", headers=viewer).content, clip)
        with patch.object(api, "datetime", wraps=datetime) as clock:
            clock.now.return_value = datetime.now(UTC) + timedelta(days=3650)
            self.assertEqual(client.get("/interviews/0", headers=viewer).content, clip)
            self.assertEqual(client.get("/interviews/0", headers=staff_link).status_code, 404)
        with patch.object(self.profile, "id", uuid4()):
            revoked = change("revoke_viewer")
        self.assertIsNone(revoked["viewer"])
        self.assertIsNone(client.get(self.staff).json()["viewer"])
        self.assertIsNotNone(revoked["temporary_viewer_until"])
        for suffix in ("", "/0"):
            self.assertEqual(client.get("/interviews" + suffix, headers=viewer).status_code, 404)
        self.assertEqual(client.get("/interviews/0", headers=staff_link).content, clip)
        replacement = change("share")
        self.assertNotEqual(replacement["viewer"], shared["viewer"])
        self.assertEqual(client.get("/interviews/0", headers=viewer).status_code, 404)
        with patch.object(self.profile, "id", uuid4()):
            self.assertEqual(change("revoke_temporary_viewer")["viewer"], replacement["viewer"])
        self.assertEqual(client.get("/interviews", headers=staff_link).status_code, 404)
        self.assertEqual(client.get("/interviews/0", headers={"X-Interview": replacement["viewer"]}).content, clip)

    def test_recruiter_invite_and_share(self):
        self.profile.page_access = ["hr_workspace", "hr_preview_recruitment"]
        with patch.object(self.profile, "id", uuid4()):
            invite = self.api.post(self.staff, json={
                "action": "invite", "revision": 0, "questions": ["Project?"],
            }).json()
            headers = {"X-Interview": invite["invite"]}
            public = self.api.get("/interviews", headers=headers).json()
            self.assertEqual(public["recording_policy"], api.VIEW_POLICY)
            self.assertEqual(self.api.post("/interviews/consent", headers={
                **headers, "X-Interview-Consent": api.VIEW_POLICY}).status_code, 204)
            self.assertEqual(self.api.post("/interviews/0", headers={
                **headers, "Content-Type": "video/webm"}, content=synthetic_clip()).status_code, 201)
            session = self.api.get(self.staff).json()
            shared = self.api.post(self.staff, json={
                "action": "share", "revision": session["revision"],
            }).json()
            self.assertTrue(shared["viewer_indefinite"])
            self.assertFalse(shared["temporary_consent"])
            self.assertIsNone(shared["viewer_until"])
        self.assertEqual(self.api.get(self.staff).json()["viewer"], shared["viewer"])
        self.assertEqual(self.api.post(self.staff, json={
            "action": "revoke_viewer", "revision": session["revision"],
        }).status_code, 409)
        self.assertEqual(self.api.get("/interviews", headers={
            "X-Interview": shared["viewer"]}).status_code, 200)

    def test_pre_rollout_consent_is_preserved(self):
        invite = self.api.post(self.staff, json={
            "action": "invite", "revision": 0, "questions": ["Project?"],
        }).json()
        headers = {"X-Interview": invite["invite"]}

        async def earlier_invitation():
            async with media.AsyncSessionLocal.begin() as db:
                row = await db.get(api.Interview, self.person)
                row.invitation = None

        self.api.portal.call(earlier_invitation)
        self.assertNotIn("recording_policy", self.api.get("/interviews", headers=headers).json())
        self.assertEqual(self.api.post("/interviews/consent", headers={
            **headers, "X-Interview-Consent": "video-v1"}).status_code, 204)
        self.assertEqual(self.api.post("/interviews/0", headers={
            **headers, "Content-Type": "video/webm"}, content=synthetic_clip()).status_code, 201)
        self.profile.page_access = ["hr_workspace", "hr_preview_recruitment"]
        with patch.object(self.profile, "id", uuid4()):
            original = self.api.get(self.staff).json()
            self.assertTrue(original["temporary_consent"])
            self.assertIsNone(original["viewer"])
            shared = self.api.post(self.staff, json={
                "action": "share", "revision": original["revision"],
            }).json()
            self.assertTrue(shared["viewer_indefinite"])
            self.assertTrue(shared["temporary_consent"])

    def test_practice_roundtrip(self):
        client = self.api
        url = LIB + "/practice"
        self.profile.is_active = False
        self.assertEqual(client.post(url).status_code, 403)
        self.profile.is_active = True
        response = client.post(url)
        self.assertEqual(response.status_code, 200)
        key = response.json()["invite"]
        self.assertEqual(client.post(url).json()["invite"], key)
        headers = {"X-Interview": key}
        item, = client.get(LIB + "/sessions").json()["items"]
        self.assertEqual(item["name"], self.profile.name)
        self.assertEqual(client.get(f"{LIB}/sessions/{item['id']}/candidate", params={
            "invited_at": item["invited_at"]}).status_code, 404)
        self.assertEqual(item["vacancy"], "Пробное интервью")
        self.assertEqual(client.get("/interviews", headers=headers).json()["videos"], [True])
        video = client.get("/interviews/questions/0", headers=headers)
        self.assertEqual(video.content, api.PRACTICE_VIDEO.read_bytes())
        self.assertEqual(client.get(url + "/question").content, video.content)
        self.assertIn(b"ftyp", video.content[:16])
        self.assertEqual(client.get("/interviews/questions/0").status_code, 404)
        self.assertEqual(client.post("/interviews/consent", headers={
            **headers, "X-Interview-Consent": api.VIEW_POLICY}).status_code, 204)
        self.assertEqual(client.post("/interviews/0", headers={
            **headers, "Content-Type": "video/webm"}, content=synthetic_clip()).status_code, 201)
        with patch.object(self.profile, "id", uuid4()):
            self.profile.page_access = ["hr_workspace", "hr_preview_recruitment"]
            seen, = client.get(LIB + "/sessions", params={"pending": "true"}).json()["items"]
            self.assertEqual(seen["id"], item["id"])
            self.assertEqual(seen["answered"], 1)
            self.assertFalse(seen["can_delete"])
            path = LIB + "/sessions/" + item["id"]
            params = {k: seen[k] for k in ("invited_at", "revision")}
            self.assertEqual(client.delete(path, params=params).status_code, 403)
        another = client.post(url).json()["invite"]
        self.assertNotEqual(another, key)
        submitted, empty = client.get(LIB + "/sessions").json()["items"]
        self.assertTrue(submitted["can_delete"])
        self.assertFalse(empty["can_delete"])
        self.assertEqual(client.delete(path, params=params).status_code, 204)
        self.assertEqual(client.get("/interviews", headers=headers).status_code, 404)
        self.assertEqual(client.get(LIB + "/sessions").json()["items"], [empty])
        self.assertEqual(client.post(url).json()["invite"], another)
        inactive = LIB + "/sessions/" + empty["id"]
        params = {k: empty[k] for k in ("invited_at", "revision")}
        self.assertEqual(client.delete(inactive, params=params).status_code, 409)
        revoked = client.post("/hr/candidates/" + empty["id"] + "/interview",
                              json={"action": "revoke_invite", "revision": empty["revision"]})
        self.assertEqual(revoked.status_code, 200)
        self.assertTrue(client.get(LIB + "/sessions").json()["items"][0]["can_delete"])
        params["revision"] = revoked.json()["revision"]
        self.assertEqual(client.delete(inactive, params=params).status_code, 204)
        self.assertEqual(client.get(LIB + "/sessions").json()["items"], [])

    def test_owner_practice_preview_never_issues_or_exposes_another_link(self):
        client = self.api
        practice = LIB + "/practice"
        preview = practice + "/preview"
        self.assertEqual(client.get(preview).status_code, 404)
        self.assertEqual(client.get(LIB + "/sessions").json()["items"], [])
        owner_key = client.post(practice).json()["invite"]
        headers = {"X-Interview": owner_key}
        client.post("/interviews/consent", headers={**headers, "X-Interview-Consent": api.VIEW_POLICY})
        self.assertEqual(client.post("/interviews/0", headers={
            **headers, "Content-Type": "video/webm"}, content=synthetic_clip()).status_code, 201)
        with patch.object(self.profile, "id", uuid4()):
            self.profile.page_access = ["hr_workspace", "hr_preview_recruitment"]
            other_key = client.post(practice).json()["invite"]
            self.assertNotEqual(owner_key, other_key)
            self.assertEqual(client.get(preview).status_code, 403)
        result = client.get(preview)
        self.assertEqual(result.json(), {"invite": owner_key})
        self.assertIn("no-store", result.headers["cache-control"])
        latest = client.post(practice).json()["invite"]
        self.assertNotEqual(latest, owner_key)
        self.assertEqual(client.get(preview).json(), {"invite": latest})
        row = next(s for s in client.get(LIB + "/sessions").json()["items"]
                   if not s["completed_at"] and not s["can_delete"]
                   and client.get("/hr/candidates/" + s["id"] + "/interview").json()["invite"] == latest)
        revoked = client.post("/hr/candidates/" + row["id"] + "/interview",
                              json={"action": "revoke_invite", "revision": row["revision"]})
        self.assertEqual(revoked.status_code, 200)
        self.assertEqual(client.get(preview).status_code, 404)

    def test_legacy_invite_stays_public_without_analysis(self):
        self.profile.is_active = False
        info = self.api.post(
            self.staff,
            json={"action": "invite", "questions": ["Existing flow"], "revision": 0},
        ).json()
        headers = {"X-Interview": info["invite"]}
        self.assertNotIn(
            "consent_required", self.api.get("/interviews", headers=headers).json()
        )
        self.assertEqual(
            self.api.post(
                "/interviews/0",
                headers={**headers, "Content-Type": "video/webm"},
                content=synthetic_clip(),
            ).status_code,
            201,
        )
        self.profile.is_active = True
        self.assertFalse(self.api.get(LIB + "/sessions").json()["items"])
        self.assertFalse(self.api.portal.call(media.process_one))

    def test_recording_draft_and_replacement(self):
        clip = synthetic_clip()
        def store(record, upload=False):
            files = {"manifest": (None, json.dumps(record))}
            if upload:
                files["clip0"] = ("question.webm", clip, "video/webm")
            return self.api.post(LIB, files=files)
        form = dict(id=str(uuid4()), title="", revision=0, vacancy_id=str(self.job),
                    prompts=[dict(text="", seconds=2)], active=False, draft=True)
        self.assertEqual(store(form).status_code, 422)
        self.assertEqual(store(form, True).status_code, 200)
        record, = self.api.get(LIB).json()
        first = record["prompts"][0]["clip"]
        self.assertEqual(self.api.get(LIB + "/questions/" + first).content, clip)
        self.assertFalse(self.api.portal.call(media.process_one))
        invite = dict(action="invite", template_id=record["id"], template_revision=1, revision=0)
        self.assertEqual(self.api.post(self.staff, json=invite).status_code, 409)
        self.assertEqual(store({**record, "draft": False, "prompts": [{"text": ""}]}).status_code, 422)
        self.assertEqual(store({**record, "active": True}).status_code, 422)
        altered = store(record, True).json()
        self.assertNotEqual(altered["prompts"][0]["clip"], first)
        self.assertEqual(self.api.get(LIB + "/questions/" + first).status_code, 404)
        self.assertEqual(self.api.get(LIB + "/clips/" + first).status_code, 404)
        self.assertFalse(media.clip_path(None, first).exists())
        self.assertEqual(store(record).status_code, 409)
        altered.update(title="Design", active=True, draft=False)
        altered["prompts"][0]["text"] = "Describe your project"
        published = store(altered).json()
        self.assertTrue(published["active"])
        self.assertEqual(store({**published, "draft": True, "active": False}).status_code, 409)
        published["prompts"][0].update(clip=None, seconds=0)
        self.assertEqual(store(published).status_code, 200)
        entry, = self.api.get(LIB).json()
        self.assertFalse(entry["prompts"][0]["clip"])
        self.assertEqual(entry["prompts"][0]["text"], "Describe your project")

    def test_delete_draft_is_atomic_and_revokes_playback(self):
        client = self.api
        draft = dict(
            id=str(uuid4()), title="", revision=0, vacancy_id=str(self.job),
            prompts=[dict(text="", seconds=2)], draft=True, active=False, transcribe=True,
        )
        clip = synthetic_clip()
        response = client.post(LIB, files={
            "manifest": (None, json.dumps(draft)),
            "clip0": ("question.webm", clip, "video/webm"),
        })
        key = response.json()["prompts"][0]["clip"]
        path = LIB + "/" + draft["id"] + "?revision=1"
        with patch.object(api.AsyncSession, "commit", side_effect=RuntimeError("rollback")):
            with self.assertRaisesRegex(RuntimeError, "rollback"):
                client.delete(path)
        self.assertEqual(client.get(LIB + "/questions/" + key).content, clip)
        self.assertEqual(len(client.get(LIB).json()), 1)
        other = uuid4()
        with patch.object(self.profile, "id", other):
            self.profile.page_access = ["hr_workspace", "hr_preview_recruitment"]
            self.assertEqual(client.delete(path).status_code, 204)
        self.assertEqual(client.get(LIB).json(), [])
        self.assertEqual(client.get(LIB + "/questions/" + key).status_code, 404)
        self.assertEqual(client.get(LIB + "/clips/" + key).status_code, 404)
        self.assertFalse(media.clip_path(None, key).exists())
        with patch.object(media, "transcribe") as speech:
            self.assertFalse(client.portal.call(media.process_one))
            speech.assert_not_called()

    def test_welcome_is_not_an_answer_slot(self):
        client = self.api
        clip = synthetic_clip()
        record = dict(id=str(uuid4()), revision=0, vacancy_id=str(self.job))
        intro = dict(kind="welcome", name="Welcome", text="Watch this first.", seconds=180)
        question = dict(kind="question", name="Context", text="Situation " * 100)
        def save(prompts):
            data = {"manifest": (None, json.dumps(dict(record, prompts=prompts))),
                    "clip0": ("intro.webm", clip, "video/webm")}
            return client.post(LIB, files=data)
        self.assertEqual(save([intro]).status_code, 422)
        self.assertEqual(save([question, intro]).status_code, 422)
        self.assertEqual(save([dict(intro, seconds=181), question]).status_code, 422)
        saved = save([intro, question, {"text": "Next step?"}]).json()
        self.assertEqual(saved["title"], "QA")
        invite = client.post(self.staff, json=dict(action="invite", template_id=record["id"],
                                                    template_revision=1, revision=0)).json()
        headers = {"X-Interview": invite["invite"]}
        status = client.get("/interviews", headers=headers).json()
        self.assertEqual(status["questions"], [question["text"].strip(), "Next step?"])
        self.assertEqual(status["blocks"][0]["name"], "Context")
        self.assertTrue(status["welcome"]["video"])
        self.assertNotIn(saved["prompts"][0]["clip"], json.dumps(status))
        self.assertEqual(client.get("/interviews/questions/-1", headers=headers).content, clip)
        self.assertEqual(client.get("/interviews/questions/0", headers=headers).status_code, 404)
        client.post("/interviews/consent", headers={**headers, "X-Interview-Consent": api.VIEW_POLICY})
        for i in range(2):
            result = client.post(f"/interviews/{i}", headers={**headers, "Content-Type": "video/webm"}, content=clip)
            self.assertEqual(result.status_code, 201)
            self.assertEqual(result.json()["answered"], i + 1)
        self.assertTrue(client.get(self.staff).json()["completed_at"])
        self.assertEqual(client.delete(LIB + "/" + saved["id"] + "?revision=1").status_code, 204)
        self.assertEqual(client.get("/interviews/questions/-1", headers=headers).status_code, 404)
        self.assertEqual(client.get(self.staff).json()["answered"], 2)

    def test_question_limits_skips_and_mixed_deletion(self):
        client = self.api
        template = dict(id=str(uuid4()), revision=0, vacancy_id=str(self.job), prompts=[
            {"kind": "welcome", "text": "Intro"},
            {"text": "First"},
            {"text": "Second", "answer_seconds": 240},
            {"text": "Third", "answer_seconds": 300},
            {"text": "Fourth", "answer_seconds": 480},
        ])

        def save():
            return client.post(LIB, files={"manifest": (None, json.dumps(template))})

        self.assertEqual(save().status_code, 200)
        invitation = client.post(self.staff, json=dict(action="invite", revision=0,
            template_id=template["id"], template_revision=1)).json()
        headers = {"X-Interview": invitation["invite"]}
        template["revision"] = 1
        template["prompts"][-1]["answer_seconds"] = 700
        self.assertEqual(save().status_code, 422)
        template["prompts"][-1]["answer_seconds"] = 180
        self.assertEqual(save().status_code, 200)
        status = client.get("/interviews", headers=headers).json()
        limits = [180, 240, 300, 480]
        self.assertEqual([b["answer_seconds"] for b in status["blocks"]], limits)
        self.assertEqual(client.get(self.staff).json()["answer_seconds"], limits)

        def skip(index):
            return client.post(f"/interviews/{index}/skip", headers=headers)

        self.assertEqual(skip(0).status_code, 403)
        self.assertEqual(client.post("/interviews/consent", headers={
            **headers, "X-Interview-Consent": api.VIEW_POLICY}).status_code, 204)
        clip = synthetic_clip()
        for index, mb in enumerate((32, 48, 64, 96)):
            oversized = client.post(f"/interviews/{index}", content=clip, headers={
                **headers, "Content-Type": "video/webm", "Content-Length": str(mb * 1024**2 + 1)})
            self.assertEqual(oversized.status_code, 413)
            if index == 1:
                self.assertEqual(client.post("/interviews/1", content=clip, headers={
                    **headers, "Content-Type": "video/webm"}).status_code, 201)
            else:
                self.assertEqual(skip(index).status_code, 201)
                self.assertEqual(skip(index).status_code, 409)
        done = client.get(self.staff).json()
        self.assertEqual(done["answered"], 4)
        self.assertEqual(done["skipped"], [0, 2, 3])
        self.assertEqual(done["clips"], [None, done["clips"][1], None, None])
        self.assertTrue(done["clips"][1])
        self.assertIsNotNone(done["completed_at"])
        self.assertEqual(client.get(self.staff + "/1").content, clip)
        self.assertEqual(client.get(self.staff + "/2").status_code, 404)
        session, = client.get(LIB + "/sessions?pending=true").json()["items"]
        self.assertEqual(session["skipped"], [0, 2, 3])
        self.assertEqual(client.delete(LIB + "/sessions/" + session["id"], params={
            key: session[key] for key in ("invited_at", "revision")}).status_code, 204)
        self.assertEqual(client.get(LIB + "/clips/" + done["clips"][1]).status_code, 404)
        self.assertEqual(client.get("/interviews", headers=headers).status_code, 404)
        self.assertFalse(self.api.portal.call(media.process_one))

    def test_skip_wins_over_inflight_upload(self):
        client = self.api
        invitation = client.post(self.staff, json=dict(action="invite", questions=["Example"],
                                                       answer_seconds=[480], revision=0)).json()
        headers = {"X-Interview": invitation["invite"]}
        client.post("/interviews/consent", headers={**headers, "X-Interview-Consent": api.VIEW_POLICY})
        ready, finish = threading.Event(), threading.Event()

        async def pause(*args):
            ready.set()
            self.assertTrue(await asyncio.to_thread(finish.wait, 5))

        with patch.object(api, "check_duration", pause), ThreadPoolExecutor(max_workers=1) as pool:
            uploading = pool.submit(client.post, "/interviews/0", content=synthetic_clip(),
                                    headers={**headers, "Content-Type": "video/webm"})
            try:
                self.assertTrue(ready.wait(5))
                self.assertEqual(client.post("/interviews/0/skip", headers=headers).status_code, 201)
            finally:
                finish.set()
            self.assertEqual(uploading.result().status_code, 409)
        self.assertFalse([item for item in Path(api.settings.STORAGE_PATH).rglob("*") if item.is_file()])
        self.assertFalse(self.api.portal.call(media.process_one))
        self.assertEqual(client.get(self.staff).json()["skipped"], [0])
        self.assertEqual(client.get(LIB + "/badge").json()["pending"], 1)
        self.assertEqual(client.post(self.staff + "/reviewed").status_code, 204)
        self.assertEqual(client.get(LIB + "/badge").json()["pending"], 0)

    def test_eight_minutes_packet_duration_checked_against_snapshot(self):
        client = self.api
        invitation = client.post(self.staff, json=dict(action="invite", questions=["Long", "Short"],
                                                       answer_seconds=[480, 180], revision=0)).json()
        headers = {"X-Interview": invitation["invite"], "Content-Type": "video/webm"}
        client.post("/interviews/consent", headers={**headers, "X-Interview-Consent": api.VIEW_POLICY})
        clip = subprocess.run([
            "ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=size=64x64:rate=1",
            "-f", "lavfi", "-i", "anullsrc=r=16000:cl=mono", "-t", "480",
            "-c:v", "libvpx", "-c:a", "libopus", "-f", "webm", "pipe:1",
        ], capture_output=True, check=True).stdout
        self.assertEqual(client.post("/interviews/0", headers=headers, content=clip).status_code, 201)
        self.assertEqual(client.post("/interviews/1", headers=headers, content=clip).status_code, 422)
        self.assertEqual(client.get(self.staff).json()["answered"], 1)
        self.assertEqual(len([item for item in Path(api.settings.STORAGE_PATH).rglob("*") if item.is_file()]), 1)

    def test_three_minutes_reach_transcriber(self):
        job = SimpleNamespace(candidate_id=None, id=uuid4(), mime="video/webm")
        path = media.clip_path(None, job.id)
        path.parent.mkdir(parents=True, exist_ok=True)
        subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
                        "sine=frequency=440:sample_rate=16000", "-t", "180", "-c:a", "libopus",
                        "-f", "webm", str(path)], check=True)
        wav = self.api.portal.call(media.extract_audio, path, "video/webm")
        self.assertAlmostEqual((len(wav)-44) / 32000, 180, delta=0.1)

        async def provider(request):
            self.assertIn(wav, request.content)
            return httpx.Response(200, json={"language": "English", "segments": [
                {"start": 178, "end": 179.9, "text": "Last phrase."},
            ]})

        async def run():
            async with httpx.AsyncClient(transport=httpx.MockTransport(provider)) as client:
                return await media.transcribe(client, job)

        result = self.api.portal.call(run)
        self.assertEqual(result["segments"][0]["start"], 178)

    def test_deleting_only_video_question_keeps_welcome_without_sending_empty_interviews(self):
        template = dict(id=str(uuid4()), vacancy_id=str(self.job), revision=0,
                        prompts=[dict(kind="welcome", text="Hello"), dict(seconds=2)])
        saved = self.api.post(LIB, files={
            "manifest": (None, json.dumps(template)),
            "clip1": ("test.webm", synthetic_clip(), "video/webm"),
        }).json()
        question = saved["prompts"][1]
        clip = question["clip"]
        question.update(clip=None, seconds=0)
        saved["remove_clips"] = [clip]
        def save():
            return self.api.post(LIB, files={"manifest": (None, json.dumps(saved))})
        self.assertEqual(save().status_code, 422)
        saved["active"] = False
        paused = save().json()
        self.assertEqual(paused["prompts"][0]["text"], "Hello")
        self.assertFalse(paused["active"])
        self.assertEqual(self.api.get(LIB + "/questions/" + clip).status_code, 404)
        invite = dict(action="invite", template_id=saved["id"], template_revision=paused["revision"], revision=0)
        self.assertEqual(self.api.post(self.staff, json=invite).status_code, 409)

    def test_cross_account_deletion_keeps_candidate_answers(self):
        client = self.api
        clip = synthetic_clip()
        template = dict(
            id=str(uuid4()), title="Two questions", revision=0, vacancy_id=str(self.job),
            prompts=[dict(text="First?", seconds=2), dict(text="Second?", seconds=2)],
        )
        created = client.post(LIB, files={
            "manifest": (None, json.dumps(template)),
            "clip0": ("first.webm", clip, "video/webm"),
            "clip1": ("second.webm", clip, "video/webm"),
        }).json()
        first, second = [p["clip"] for p in created["prompts"]]
        info = client.post(self.staff, json={
            "action": "invite", "template_id": template["id"], "template_revision": 1, "revision": 0,
        }).json()
        headers = {"X-Interview": info["invite"]}
        client.post("/interviews/consent", headers={**headers, "X-Interview-Consent": api.VIEW_POLICY})
        answer = client.post("/interviews/0", headers={**headers, "Content-Type": "video/webm"}, content=clip)
        self.assertEqual(answer.status_code, 201)
        answer_id = client.get(self.staff).json()["clips"][0]

        owner = self.profile.id
        self.profile.id = uuid4()
        self.profile.page_access = ["hr_workspace", "hr_preview_employees"]
        path = LIB + "/" + template["id"]
        self.assertEqual(client.delete(path + "?revision=1").status_code, 403)
        self.profile.page_access = ["hr_workspace", "hr_preview_recruitment"]
        self.assertEqual(client.get(LIB).json()[0]["prompts"], created["prompts"])
        self.assertIn("no-store", client.get(LIB).headers["cache-control"])

        def edit(remove):
            payload = {**created, "remove_clips": [remove]}
            return client.post(LIB, files={"manifest": (None, json.dumps(payload))})

        self.assertEqual(edit(first).status_code, 409)  # still linked by this editor
        created["prompts"][0].update(clip=None, seconds=0)
        self.assertEqual(edit(answer_id).status_code, 409)  # not a question in this template
        self.assertEqual(edit(first).status_code, 200)
        self.assertEqual(client.delete(path + "?revision=1").status_code, 409)
        self.assertEqual(client.get("/interviews", headers=headers).json()["videos"], [False, True])
        self.assertEqual(client.get("/interviews/questions/0", headers=headers).status_code, 404)
        self.assertEqual(client.get("/interviews/questions/1", headers=headers).content, clip)
        self.assertEqual(client.delete(path + "?revision=2").status_code, 204)
        self.assertEqual(client.get(LIB).json(), [])

        self.profile.id = owner
        self.assertEqual(client.get(LIB).json(), [])
        self.assertEqual(client.delete(path + "?revision=2").status_code, 404)
        self.assertEqual(edit(first).status_code, 409)  # stale open editor cannot recreate the draft
        for key in (first, second):
            self.assertEqual(client.get(LIB + "/questions/" + key).status_code, 404)
            self.assertEqual(client.get(LIB + "/clips/" + key).status_code, 404)
            self.assertEqual(client.post(LIB + "/clips/" + key + "/retry").status_code, 404)
            self.assertFalse(media.clip_path(None, key).exists())
        session = client.get("/interviews", headers=headers).json()
        self.assertEqual(session["videos"], [False, False])
        self.assertEqual(session["questions"], ["First?", "Second?"])
        self.assertEqual(session["answered"], 1)
        self.assertIsNone(client.get(LIB + "/sessions").json()["items"][0]["template_id"])
        self.assertEqual(client.get(self.staff + "/0").content, clip)
        self.assertEqual(client.get(LIB + "/clips/" + answer_id).status_code, 200)

    def test_confirmed_take_has_transcript_before_summary_and_reuses_audio(self):
        client = self.api
        form = dict(id=str(uuid4()), revision=0, title="", vacancy_id=str(self.job),
                    active=False, draft=True, transcribe=True, prompts=[dict(text="", seconds=2)])
        result = client.post(LIB, files={
            "manifest": (None, json.dumps(form)),
            "clip0": ("test.webm", synthetic_clip(), "video/webm"),
        }).json()
        self.assertNotIn("transcribe", result)
        clip = result["prompts"][0]["clip"]
        url = LIB + "/clips/" + clip
        self.assertEqual(client.get(url).json()["state"], "queued")
        self.assertEqual(client.post(url + "/retry").status_code, 409)
        calls, snapshots = [], []
        quote = "Which tools did you use?"

        async def provider(request):
            calls.append(request.url.path.rsplit("/", 1)[-1])
            if calls[-1] == "transcriptions":
                self.assertIn(b"RIFF", request.content)
                return httpx.Response(200, json={"language": "English", "segments": [
                    {"start": 0, "end": 0.6, "text": "First question."},
                    {"start": 0.7, "end": 1.9, "text": quote},
                ]})
            async with media.AsyncSessionLocal.begin() as db:
                job = await db.get(api.VideoClip, api.UUID(clip))
                snapshots.append((job.state, job.transcript))
            if len(calls) == 2:
                return httpx.Response(400, text="private provider message")
            if len(calls) == 3:
                return httpx.Response(429, headers={"Retry-After":"70"})
            points = [
                {"quote": quote, "ru": "Какие инструменты?", "en": "Which tools?"},
                {"quote": "This was never said.", "ru": "Ошибка", "en": "Invalid"},
            ]
            return httpx.Response(200, json={"choices": [
                {"message": {"content": json.dumps({"points": points})}}
            ]})

        factory = httpx.AsyncClient
        with patch.object(media.httpx, "AsyncClient", lambda **kw: factory(
            transport=httpx.MockTransport(provider), **kw
        )):
            self.assertTrue(client.portal.call(media.process_one))
            response = client.get(url)
            self.assertIn("no-store", response.headers["Cache-Control"])
            first = response.json()
            self.assertEqual(first["state"], "failed")
            self.assertEqual(first["reason"], "summary")
            self.assertEqual(snapshots[0], ("processing", first["transcript"]))
            self.assertEqual(first["transcript"]["segments"][1]["end"], 1.9)
            self.assertNotIn("private provider message", response.text)
            self.assertEqual(client.post(url + "/retry").status_code, 200)
            self.assertTrue(client.portal.call(media.process_one))
            delayed = client.get(url).json()
            self.assertEqual((delayed["state"], delayed["reason"]), ("queued","rate_limit"))
            self.assertEqual(delayed["transcript"], first["transcript"])
            self.assertFalse(client.portal.call(media.process_one))
            from datetime import timedelta
            with patch.object(media,"now",return_value=media.now()+timedelta(seconds=75)):
                self.assertTrue(client.portal.call(media.process_one))
            result.update(title="Design", active=True, draft=False)
            result["prompts"][0]["text"] = "Which tools?"
            self.assertEqual(client.post(LIB, files={"manifest": (None, json.dumps(result))}).status_code, 200)
            self.assertFalse(client.portal.call(media.process_one))
        self.assertEqual(calls, ["transcriptions"] + ["completions"] * 3)
        ready = client.get(url).json()
        self.assertEqual(ready["state"], "ready")
        self.assertEqual(ready["transcript"], first["transcript"])
        self.assertEqual([p["start"] for p in ready["summary"]["points"]], [0.7])
        self.assertEqual(client.post(url + "/retry").status_code, 409)

        corrected = {"revision": 0, "lines": ["Edited.", quote]}
        edit_url = url + "/transcript"
        self.assertEqual(client.post(edit_url, json={"revision":0,"lines":["Wrong length"]}).status_code, 409)
        self.assertEqual(client.post(edit_url, json=corrected).status_code, 200)
        self.assertEqual(client.post(edit_url, json=corrected).status_code, 409)
        updated = client.get(url).json()
        self.assertEqual(updated["transcript"]["segments"][0], {"start":0,"end":0.6,"text":"Edited."})
        self.assertEqual(updated["transcript"]["revision"], 1)
        self.assertIsNone(updated["summary"])
        self.assertEqual(updated["state"], "queued")

    def test_legacy_take_requires_action_and_reports_no_speech(self):
        form = dict(id=str(uuid4()), revision=0, title="", vacancy_id=str(self.job),
                    active=False, draft=True, prompts=[dict(text="", seconds=2)])
        item = self.api.post(LIB, files={
            "manifest": (None, json.dumps(form)),
            "clip0": ("test.webm", synthetic_clip(), "video/webm"),
        }).json()
        url = LIB + "/clips/" + item["prompts"][0]["clip"]
        self.assertEqual(self.api.get(url).json()["state"], "draft")
        self.assertFalse(self.api.portal.call(media.process_one))
        with patch.object(api.settings, "GROQ_API_KEY", ""):
            self.assertEqual(self.api.get(url).json()["state"], "disabled")
            self.assertEqual(self.api.post(url + "/retry").status_code, 503)
        self.assertEqual(self.api.post(url + "/retry").json()["state"], "queued")
        factory = httpx.AsyncClient
        silence = httpx.MockTransport(lambda _: httpx.Response(200, json={"segments": []}))
        with patch.object(media.httpx, "AsyncClient", lambda **kw: factory(transport=silence, **kw)):
            self.assertTrue(self.api.portal.call(media.process_one))
        self.assertEqual(self.api.get(url).json()["reason"], "no_speech")

    def test_template_and_answer(self):
        client = self.api
        clip = synthetic_clip()

        def save(record, upload=False):
            data = {"manifest": (None, json.dumps(record))}
            if upload:
                data["clip0"] = ("question.webm", clip, "video/webm")
            return client.post(LIB, files=data)

        t = {
            "id": str(uuid4()),
            "title": "Pilot",
            "revision": 0,
            "vacancy_id": str(self.job),
            "prompts": [{"text": "What did you design?", "seconds": 2}],
        }
        result = save(t, True)
        self.assertEqual(result.status_code, 200, result.text)
        template = result.json()
        self.assertEqual(save(t).status_code, 409)
        self.profile.is_active = False
        self.assertEqual(client.get(LIB).status_code, 403)
        self.profile.is_active = True
        question = template["prompts"][0]["clip"]
        invite = {
            "action": "invite",
            "template_id": t["id"],
            "template_revision": 1,
            "revision": 0,
        }
        self.assertEqual(
            client.post(
                f"/hr/candidates/{self.other}/interview", json=invite
            ).status_code,
            409,
        )
        info = client.post(self.staff, json=invite).json()
        headers = {"X-Interview": info["invite"]}
        path = "/hr/recruitment/mail/" + str(self.person)
        message = {
            "subject": "Video interview",
            "body": "Please open https://example.org/i#" + info["invite"],
            "recipient": "qa@example.org",
            "version": 1,
        }
        with (
            patch.object(api.settings, "HR_SMTP_PASSWORD", "synthetic"),
            patch.object(mail, "transport") as smtp,
            patch.object(mail.gmail, "deliver") as gmail,
        ):
            sent = client.post(path, json=message)
            self.assertEqual(sent.status_code, 200, sent.text)
            self.assertEqual(client.post(path, json=message).status_code, 409)
            smtp.assert_called_once()
            gmail.assert_not_called()
            self.assertIn(info["invite"], client.get(path).text)
            self.profile.is_active = False
            history = client.get(path)
            self.assertEqual(history.status_code, 200)
            self.assertNotIn(info["invite"], history.text)
            self.profile.is_active = True
        self.assertEqual(client.get(LIB).json()[0]["sent"], 1)
        template.update(title="New title", prompts=[{"text": "Updated?"}])
        self.assertEqual(save(template).status_code, 200)
        self.assertEqual(client.post(self.staff, json=invite).status_code, 409)
        response = client.get("/interviews", headers=headers)
        self.assertNotIn(question, response.text)
        self.assertEqual(response.json()["title"], "Pilot")
        self.assertEqual(
            client.get("/interviews/questions/0", headers=headers).content, clip
        )
        self.assertEqual(client.get("/interviews/questions/0").status_code, 404)

        def submit():
            return client.post(
                "/interviews/0",
                headers={**headers, "Content-Type": "video/webm"},
                content=clip,
            )

        self.assertEqual(submit().status_code, 403)
        self.assertEqual(
            client.post(
                "/interviews/consent",
                headers={**headers, "X-Interview-Consent": api.VIEW_POLICY},
            ).status_code,
            204,
        )
        self.assertEqual(submit().status_code, 201)
        self.assertEqual(submit().status_code, 409)
        self.assertEqual(client.get(LIB).json()[0]["completed"], 1)
        entry = client.get(LIB + "/sessions?pending=true").json()["items"][0]
        self.assertEqual(entry["title"], "Pilot")
        self.assertTrue(
            entry["opened_at"] and entry["started_at"] and entry["completed_at"]
        )
        self.profile.is_active = False
        self.assertEqual(client.get(self.staff + "/0").status_code, 403)
        self.assertEqual(client.get(self.staff).status_code, 403)
        self.assertEqual(client.get(LIB + "/clips/" + question).status_code, 403)
        self.profile.is_active = True
        self.assertEqual(client.get(self.staff + "/0").content, clip)
        self.assertEqual(client.get(LIB + "/badge").json()["pending"], 1)
        self.assertEqual(client.post(self.staff + "/reviewed").status_code, 204)
        self.assertEqual(client.get(LIB + "/badge").json()["pending"], 0)
        self.assertIsNotNone(client.get(self.staff).json()["reviewed_at"])
        with patch.object(self.profile, "id", uuid4()):
            self.profile.page_access = ["hr_workspace", "hr_preview_recruitment"]
            self.assertIsNone(client.get(self.staff).json()["reviewed_at"])
            self.assertEqual(client.get(LIB + "/badge").json()["pending"], 1)
            self.assertEqual(len(client.get(LIB + "/sessions?pending=true").json()["items"]), 1)
            self.assertEqual(client.post(self.staff + "/reviewed").status_code, 204)
            self.assertEqual(client.get(LIB + "/badge").json()["pending"], 0)
        answer = client.get(self.staff).json()["clips"][0]
        self.assertEqual(client.post(LIB + "/clips/" + answer + "/transcript",
                                     json={"revision":0,"lines":["Changed."]}).status_code, 404)
        self.assertEqual(client.get(LIB + "/questions/" + answer).status_code, 404)
        calls = []
        statement = "I designed three store layouts last year."

        def mock(req):
            calls.append(req.url.path)
            if req.url.path.endswith("/audio/transcriptions"):
                self.assertIn(b"RIFF", req.content)
                self.assertNotIn(str(self.person).encode(), req.content)
                return httpx.Response(
                    200,
                    json={
                        "language": "english",
                        "segments": [{"start": 0.5, "text": statement}],
                    },
                )
            content = json.dumps(
                {
                    "points": [
                        {
                            "en": "Designed layouts",
                            "ru": "Разрабатывал планировки",
                            "quote": statement,
                        },
                        {
                            "en": "Invalid",
                            "ru": "Ошибка",
                            "quote": "Made up information",
                        },
                    ]
                }
            )
            return httpx.Response(
                200, json={"choices": [{"message": {"content": content}}]}
            )

        async_client = httpx.AsyncClient
        with patch.object(
            media.httpx,
            "AsyncClient",
            lambda **kwargs: async_client(
                transport=httpx.MockTransport(mock), **kwargs
            ),
        ):
            for expected in (True, True, False):
                self.assertEqual(client.portal.call(media.process_one), expected)
        self.assertEqual(len(calls), 4)
        data = client.get(LIB + "/clips/" + answer).json()
        self.assertEqual(data["state"], "ready")
        self.assertEqual(data["transcript"]["segments"][0]["start"], 0.5)
        self.assertEqual(len(data["summary"]["points"]), 1)
        self.assertEqual(client.get(LIB + "/clips/" + question).json()["summary"]["points"][0]["start"], 0.5)

        # The now-transcribed answer can be removed without touching the question.
        entry, = client.get(LIB + "/sessions").json()["items"]
        self.assertTrue(entry["can_delete"])
        path = LIB + "/sessions/" + entry["id"]
        params = {k: entry[k] for k in ("invited_at", "revision")}
        self.assertEqual(client.delete(path, params=params).status_code, 204)
        self.assertEqual(client.get(LIB + "/clips/" + answer).status_code, 404)
        # The template was edited after inviting. Its current text and the recruiter
        # file are untouched. Only the issued invitation referenced the old question.
        self.assertTrue(media.clip_path(None, question).is_file())
        self.assertEqual(client.get(LIB).json()[0]["title"], "New title")
        self.assertEqual(client.get(LIB).json()[0]["completed"], 0)
        self.assertEqual(client.get(self.staff).json()["answered"], 0)
        self.assertFalse(api.media_path(self.person, answer).exists())
