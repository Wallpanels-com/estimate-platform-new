"""Interview integration test. Uses a private PostgreSQL schema and synthetic media only."""

import json
import os
import shutil
import subprocess
import sys
from contextlib import asynccontextmanager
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
        self.assertEqual(store({**record, "draft": False}).status_code, 422)
        self.assertEqual(store({**record, "active": True}).status_code, 422)
        altered = store(record, True).json()
        self.assertNotEqual(altered["prompts"][0]["clip"], first)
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
            "body": "Please open https://example.org/interview#" + info["invite"],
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
                headers={**headers, "X-Interview-Consent": "video-v1"},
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
        answer = client.get(self.staff).json()["clips"][0]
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
        self.assertEqual(len(calls), 3)
        data = client.get(LIB + "/clips/" + answer).json()
        self.assertEqual(data["state"], "ready")
        self.assertEqual(data["transcript"]["segments"][0]["start"], 0.5)
        self.assertEqual(len(data["summary"]["points"]), 1)
        self.assertIsNone(client.get(LIB + "/clips/" + question).json()["summary"])
