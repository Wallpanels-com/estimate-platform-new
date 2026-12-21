"""ASGI security, file integrity and signing against a migrated, disposable local PostgreSQL database.

Run with TEST_HR_RELEASE_DATABASE_URL set to a fresh local Alembic database.
Each test rolls back the outer transaction, including simulated SMTP deliveries.
"""

import base64
import hashlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch
from uuid import uuid4, UUID

os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused")
os.environ.setdefault("SECRET_KEY", "unit-tests-only")
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))

import httpx
from fastapi import FastAPI
from PIL import Image, ImageDraw
from pypdf import PdfReader
from reportlab.pdfgen.canvas import Canvas
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.v1 import recruitment, corporate, hr_reports, employee_pilot
from app.core.config import settings
from app.core.database import get_db
from app.core.security import create_access_token
from app.models.corporate import Document
from app.models.user import User
from app.services.page_access import PAGES


def drawing(blank=False):
    image = Image.new("RGBA", (220, 60), (255, 255, 255, 0))
    if not blank:
        ImageDraw.Draw(image).line([(5, 54), (190, 12), (30, 36), (200, 46)], fill="black", width=3)
    tmp = io.BytesIO()
    image.save(tmp, format="PNG")
    return "data:image/png;base64," + base64.b64encode(tmp.getvalue()).decode("ascii")


class ReleaseCase(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = os.getenv("TEST_HR_RELEASE_DATABASE_URL")
        if not url:
            self.skipTest("Use a migrated local PostgreSQL with TEST_HR_RELEASE_DATABASE_URL")
        url = make_url(url)
        if url.host not in ("127.0.0.1", "localhost", "::1") or url.query:
            raise RuntimeError("Only local databases are supported")
        engine = create_async_engine(url.set(drivername="postgresql+asyncpg"))
        self.addAsyncCleanup(engine.dispose)
        conn = await engine.connect()
        self.addAsyncCleanup(conn.close)
        tx = await conn.begin()
        self.addAsyncCleanup(tx.rollback)
        self.sessions = async_sessionmaker(
            bind=conn, join_transaction_mode="create_savepoint", expire_on_commit=False
        )
        self.owner, self.other = uuid4(), uuid4()
        self.folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.enterContext(
            patch.multiple(
                settings,
                ACCESS_MANAGER_USER_ID=self.owner,
                STORAGE_PATH=str(self.folder),
                SECRET_KEY="synthetic-only",
                PORTAL_AUTH_ENABLED=False,
                PORTAL_EMBED_ENABLED=False,
            )
        )
        self.enterContext(patch.object(corporate, "directory_entries", return_value={}))
        if not settings.CORPORATE_LIBRARY_KEY:
            # CI uses blank pages only. Never publish internal agreements in test fixtures.
            buf = io.BytesIO()
            canvas = Canvas(buf)
            for _ in range(3):
                canvas.showPage()
            canvas.save()
            self.enterContext(patch.object(corporate.pdf, "library", return_value={
                key + ".pdf": buf.getvalue() for key in corporate.pdf.DEFAULTS
            }))
        self.enterContext(
            patch.object(recruitment, "password", new=AsyncMock(return_value="synthetic-only"))
        )
        self.enterContext(patch.object(recruitment.gmail, "refresh_token", return_value=None))
        self.gmail = self.enterContext(patch.object(recruitment.gmail, "deliver", new=AsyncMock()))
        self.smtp = self.enterContext(patch.object(recruitment, "transport"))
        async with self.sessions.begin() as db:
            db.add_all(
                [
                    User(
                        id=u,
                        name="Test Person",
                        email=f"{u}@example.test",
                        password_hash="unused",
                        page_access=list(PAGES),
                    )
                    for u in (self.owner, self.other)
                ]
            )

        # Production get_db supports an explicit commit by the mail action.
        async def request_session():
            async with self.sessions() as db:
                try:
                    yield db
                    await db.commit()
                except Exception:
                    await db.rollback()
                    raise

        app = FastAPI()
        for router in (corporate.router, hr_reports.router, employee_pilot.router):
            app.include_router(router, prefix="/api/v1")
        app.dependency_overrides[get_db] = request_session
        self.http = httpx.AsyncClient(
            base_url="http://release.test/api/v1/", transport=httpx.ASGITransport(app=app)
        )
        self.addAsyncCleanup(self.http.aclose)

    async def call(self, path, body=None, code=200, account=None, **kwargs):
        uid = account or self.owner
        headers = (
            {"Authorization": "Bearer " + create_access_token({"sub": str(uid)})}
            if account is not False
            else {}
        )
        if body is not None:
            kwargs["json"] = body
        resp = await self.http.request(
            "POST" if body is not None or "files" in kwargs else "GET", path, headers=headers, **kwargs
        )
        self.assertEqual(resp.status_code, code, (path, resp.status_code, resp.content[:400]))
        return resp.json() if "application/json" in resp.headers.get("content-type", "") else resp.content


class CorporateTests(ReleaseCase):
    async def doc(self, path, *args, **kw):
        return await self.call("corporate/" + path, *args, **kw)

    def batch(self, templates, recipient=None):
        return dict(
            templates=templates,
            recipients=[str(recipient or self.owner)],
            values=dict(
                name="Test Person", date="2027-01-04", role="Designer", start="2027-02-01", trialUSD="2500", monthlyUSD="3000"
            ),
        )

    async def test_library_security_and_batch(self):
        library = await self.doc("hr/list")
        self.assertEqual({x["family"] for x in library["items"]}, set(corporate.pdf.DEFAULTS))
        self.assertEqual({p["id"] for p in library["people"]}, {str(self.owner), str(self.other)})
        async with self.sessions.begin() as db:
            (await db.get(User, self.other)).page_access = ["hr_workspace", "hr_preview_recruitment"]
        for path in (
            "hr/list",
            "hr/portraits",
            "mine/list",
            "mine/badge",
            "hr/item/Offer/file/original",
            "hr/item/Offer/page/1",
        ):
            await self.doc(path, account=self.other, code=403)
        await self.doc("hr/prepare", self.batch(["NDA"], self.other), 403)
        await self.doc("hr/prepare", self.batch(["W-8BEN"]), 422)
        await self.doc("hr/prepare", self.batch(["Offer"]) | {"values": {"monthlyUSD":"2x"}}, 422)
        rows = await self.doc("hr/prepare", self.batch(["NDA", "Offer", "Non-solicitation", "NDA"]))
        self.assertEqual(len(rows), 3)
        ids = [r["id"] for r in rows]
        await self.doc(f"mine/item/{ids[0]}", code=404)
        self.assertEqual((await self.doc("hr/assign", {"ids": ids + ids}))["count"], 3)
        await self.doc("hr/assign", {"ids": ids}, 409)
        other = (await self.doc("hr/prepare", self.batch(["NDA"])))[0]
        await self.doc("hr/assign", {"ids": [other["id"]]}, 409)
        self.assertEqual((await self.doc("mine/badge"))["count"], 3)
        self.assertEqual((await self.doc("hr/item/" + other["id"]))["status"], "draft")
        for row in rows:
            path = "mine/item/" + row["id"]
            await self.doc(path + "/file/original", account=self.other, code=403)
            raw = await self.doc(path + "/file/original")
            self.assertEqual(hashlib.sha256(raw).hexdigest(), row["sha"])
            self.assertIn("Test Person", PdfReader(io.BytesIO(raw)).pages[0].extract_text())
        self.smtp.assert_not_called()
        self.gmail.assert_not_called()

    async def test_optional_values_preview_and_assignment(self):
        batch = self.batch(["Offer"])
        batch["values"] = {"name":" ", "date":"", "role":"", "monthlyUSD":""}
        (blank,) = await self.doc("hr/prepare", batch)
        self.assertEqual(blank["name"], "Test Person")
        await self.doc("hr/assign", {"ids": [blank["id"]]})
        file = await self.doc("mine/item/" + blank["id"] + "/file/original")
        self.assertNotIn("Test Person", PdfReader(io.BytesIO(file)).pages[0].extract_text())
        image = await self.doc("hr/item/Offer/preview/1", {"values":batch["values"]})
        self.assertEqual(image, corporate.pdf.preview(file, 1))
        batch["values"] = {"name": "Дмитро Олександрович Тестовий-Довгопрізвищенко"}
        (filled,) = await self.doc("hr/prepare", batch)
        file = await self.doc("hr/item/" + filled["id"] + "/file/original")
        self.assertGreater(next(f for f in filled["fields"] if f["key"]=="name")["maxWidth"], 350)
        for index in (1,3):
            text = PdfReader(io.BytesIO(file)).pages[index-1].extract_text()
            if index == 1:
                self.assertIn(batch["values"]["name"], text)
            else:
                # The signature beside the name limits the final page to two lines.
                self.assertIn(batch["values"]["name"], " ".join(text.split()))
            image = await self.doc("hr/item/Offer/preview/" + str(index), {"values":batch["values"]})
            self.assertEqual(image, corporate.pdf.preview(file, index))

    async def test_uploaded_space_ends_before_ink_and_signature(self):
        out = io.BytesIO()
        doc = Canvas(out)
        doc.drawString(270, 500, "Existing label")
        doc.save()
        tpl = await self.doc("hr/upload", files={"document": ("Form.pdf", out.getvalue(), "application/pdf")})
        fields = [
            dict(key="name", page=1, x=100, y=500, width=50, height=12),
            dict(key="role", page=1, x=100, y=200, width=50, height=12),
            dict(key="signature", page=1, x=200, y=200, width=120, height=26),
        ]
        revision = await self.doc("hr/item/" + tpl["id"] + "/revision",
                                  dict(title="Form", category="HR", fields=fields))
        name, role, _ = revision["fields"]
        self.assertTrue(125 < name["maxWidth"] < 170)
        self.assertTrue(80 < role["maxWidth"] < 100)

    async def test_recipients_only_portraits(self):
        async with self.sessions.begin() as db:
            (await db.get(User, self.other)).page_access = []
        with patch.object(corporate, "colleague_handles",return_value={str(self.owner): "handle"}) as roster, \
             patch.object(corporate, "colleague_photos", return_value={str(self.owner): "thumbnail"}):
            self.assertEqual(await self.doc("hr/portraits"), {str(self.owner): "thumbnail"})
            self.assertEqual([u[0] for u in roster.call_args.args[0]], [self.owner])

    async def test_hr_preview_private_revisions_and_drafts(self):
        async with self.sessions.begin() as db:
            pilot = await db.get(User, self.other)
            pilot.email = "mariana"
            pilot.studio_pilot = True
        self.assertIn(str(self.other), [p["id"] for p in (await self.doc("hr/list", account=self.other))["people"]])
        self.assertEqual((await self.doc("mine/list", account=self.other))["items"], [])
        tpl = await self.doc("hr/item/Offer")
        revision = {k: tpl[k] for k in ("title", "category", "fields")}
        owner = await self.doc("hr/item/Offer/revision", revision)
        private = await self.doc("hr/item/Offer/revision", revision, account=self.other)
        await self.doc("hr/item/" + private["id"], code=404)
        await self.doc("hr/item/" + owner["id"], account=self.other, code=404)
        batch = self.batch([private["id"]], self.other)
        batch["values"].update(date="2032-02-30")
        await self.doc("hr/prepare", batch, account=self.other, code=422)
        batch["values"].update(date="2032-02-29", name="Alexandra Example-Surname", role="Senior Interior Architect")
        preview = "hr/item/" + private["id"] + "/preview/1"
        payload = {"values": batch["values"]}
        await self.doc(preview, payload, code=404)
        image = await self.doc(preview, payload, account=self.other)
        self.assertTrue(image.startswith(b"\x89PNG"))
        self.assertTrue(all(row["status"] == "template" for row in
                            (await self.doc("hr/list", account=self.other))["items"]))
        (draft,) = await self.doc("hr/prepare", batch, account=self.other)
        path = "hr/item/" + draft["id"]
        raw = await self.doc(path + "/file/original", account=self.other)
        self.assertEqual(image, corporate.pdf.preview(raw, 1))
        text = " ".join(page.extract_text() for page in PdfReader(io.BytesIO(raw)).pages)
        for token in ("Alexandra", "Example-Surname", "Senior", "Architect", "2032-02-29", "2500", "3000"):
            self.assertIn(token, text)
        await self.doc(path, code=404)
        await self.doc(path + "/action", {"action":"email"}, account=self.other, code=403)
        await self.doc("hr/assign", {"ids":[draft["id"]]}, account=self.other)
        self.assertEqual((await self.doc("mine/badge", account=self.other))["count"],1)
        self.assertEqual((await self.doc("mine/badge"))["count"],0)
        self.smtp.assert_not_called()
        self.gmail.assert_not_called()

    async def test_send_for_reading_and_return_to_hr(self):
        async with self.sessions.begin() as db:
            (await db.get(User, self.other)).page_access = ["employee_pilot", "employee_pilot_documents"]
        (draft,) = await self.doc("hr/prepare", self.batch(["NDA"], self.other) | {"purpose": "read"})
        uid = draft["id"]
        await self.doc("hr/assign", {"ids": [uid]})
        path = "mine/item/" + uid
        await self.doc(path, code=404)
        await self.doc("hr/item/" + uid, account=self.other, code=403)
        self.assertEqual((await self.doc("mine/badge", account=self.other))["count"], 1)
        self.assertEqual((await self.doc("mine/badge", account=self.other))["reading"], 1)
        viewed = await self.doc(path + "/action", {"action":"view"}, account=self.other)
        self.assertEqual(viewed["purpose"], "read")
        await self.doc(path + "/action", {"action":"sign"}, account=self.other, code=409)
        await self.doc(path + "/action", {"action":"read", "sha":draft["sha"]}, account=self.other)
        self.assertEqual((await self.doc("mine/badge", account=self.other))["count"], 0)
        self.assertEqual((await self.doc("hr/item/" + uid))["status"], "read")
        self.assertEqual((await self.doc("hr/badge"))["count"], 1)
        self.smtp.assert_not_called()
        self.gmail.assert_not_called()

    async def test_other_employee_signs_and_both_hr_reviewers_can_open(self):
        (draft,) = await self.doc("hr/prepare", self.batch(["NDA"], self.other))
        key = draft["id"]
        await self.doc("hr/item/" + key, account=self.other, code=404)
        await self.doc("hr/assign", {"ids": [key]})
        mine = "mine/item/" + key
        await self.doc(mine, code=404)
        await self.doc(mine + "/action", {"action":"view"}, account=self.other)
        await self.doc(mine + "/action", dict(action="sign", consent=True, sha=draft["sha"], png=drawing()),
                       account=self.other)
        path = "hr/item/" + key + "/file/signed"
        raw = await self.doc(path)
        self.assertEqual(raw, await self.doc(path, account=self.other))
        self.assertEqual(raw, await self.doc(mine + "/file/signed", account=self.other))
        self.assertEqual((await self.doc("mine/badge", account=self.other))["count"], 0)

    async def test_assign_onboarding_steps_and_material_once(self):
        out = io.BytesIO()
        doc = Canvas(out)
        doc.drawString(30, 500, "Welcome")
        doc.save()
        tpl = await self.doc("hr/upload", files={"document": ("Welcome.pdf", out.getvalue(), "application/pdf")})
        self.assertTrue(tpl["material"])
        await self.doc("hr/item/" + tpl["id"], account=self.other)
        async with self.sessions.begin() as db:
            (await db.get(User, self.other)).page_access = [
                "employee_pilot", "employee_pilot_documents", "employee_pilot_onboarding"]
        plan = dict(key=str(uuid4()), account=str(self.other), steps=["Meet HR", "Read welcome"], material=tpl["id"])
        send = "employee-pilot/onboarding"
        await self.call(send, plan, account=self.other, code=403)
        self.assertEqual(await self.call(send, plan), {"count": 2})
        await self.call(send, plan)
        await self.call(send, plan | {"key":str(uuid4())}, code=409)
        self.assertEqual((await self.doc("mine/badge", account=self.other))["count"], 1)
        state = await self.call("employee-pilot", account=self.other)
        self.assertEqual([t["title"] for t in state["tasks"][-2:]],plan["steps"])
        updated = await self.call("employee-pilot/actions", dict(action="task_set", completed=True,
                                 task_id=state["tasks"][-1]["id"],revision=state["revision"]), account=self.other)
        self.assertTrue(updated["tasks"][-1]["completed"])
        team = await self.call("employee-pilot/team")
        self.assertTrue(next(p for p in team["people"] if p["id"] == str(self.other))["steps"][-1]["completed"])

    async def test_signature_and_evidence(self):
        (row,) = await self.doc("hr/prepare", self.batch(["NDA"]))
        uid = row["id"]
        await self.doc("hr/assign", {"ids": [uid]})
        mine = f"mine/item/{uid}"
        hr = f"hr/item/{uid}"
        sign = dict(action="sign", consent=True, sha=row["sha"], png=drawing())
        await self.doc(mine + "/action", sign, 409)
        self.assertTrue((await self.doc(mine + "/page/1")).startswith(b"\x89PNG"))
        await self.doc(mine + "/action", {"action": "view"})
        await self.doc(mine + "/action", {"action": "view"})
        for bad in ({"sha": "wrong"}, {"consent": False}, {"png": drawing(True)}, {"png": "invalid"}):
            await self.doc(mine + "/action", sign | bad, 422)
        await self.doc(hr + "/action", sign, 409)
        await self.doc(mine + "/action", sign, 404, account=self.other)
        signed = await self.doc(mine + "/action", sign)
        self.assertEqual(signed["status"], "signed")
        self.assertEqual([e["action"] for e in signed["history"]], ["prepare", "assign", "view", "sign"])
        self.assertEqual(signed["history"][-1]["consent"], corporate.CONSENT)
        await self.doc(mine + "/action", sign, 409)
        self.assertEqual((await self.doc("mine/badge"))["count"], 0)
        self.assertEqual((await self.doc("hr/badge"))["count"], 1)
        await self.doc(hr + "/action", {"action": "ack"})
        self.assertEqual((await self.doc("hr/badge"))["count"], 0)
        original = await self.doc(mine + "/file/original")
        raw = await self.doc(mine + "/file/signed")
        self.assertEqual(raw, await self.doc(hr + "/file/signed"))
        self.assertEqual(hashlib.sha256(original).hexdigest(), row["sha"])
        self.assertEqual(hashlib.sha256(raw).hexdigest(), signed["signedSha"])
        pages = PdfReader(io.BytesIO(raw)).pages
        self.assertEqual(len(pages), len(PdfReader(io.BytesIO(original)).pages) + 1)
        self.assertTrue(pages[-2].images)
        evidence = pages[-1].extract_text()
        for text in (str(self.owner), uid, row["sha"], signed["signedAt"], corporate.CONSENT):
            self.assertIn(text, evidence)
        await self.doc(hr + "/action", {"action": "email"})
        await self.doc(hr + "/action", {"action": "email"}, 429)
        self.smtp.assert_called_once()
        self.gmail.assert_not_called()
        msg = self.smtp.call_args.args[1]
        self.assertEqual(str(msg["To"]), f"{self.owner}@example.test")
        self.assertEqual(next(msg.iter_attachments()).get_payload(decode=True), raw)
        path = self.folder / "corporate" / signed["signedSha"]
        path.write_bytes(raw + b"changed")
        await self.doc(hr + "/file/signed", code=409)
        path.write_bytes(raw)
        async with self.sessions.begin() as db:
            item = await db.get(Document, UUID(uid))
            item.meta = {**item.meta, "signedAt": "2000-01-01"}
        await self.doc(hr + "/file/signed", code=409)

    async def test_reorder_and_change_text_without_overwriting_the_source(self):
        out = io.BytesIO()
        doc = Canvas(out, pagesize=(595, 842))
        doc.showPage()
        doc.setPageSize((842, 595))
        doc.drawString(50, 310, "Landscape")
        doc.save()
        tpl = await self.doc("hr/upload", files={"document":("Pages.pdf",out.getvalue(),"application/pdf")})
        field = dict(key="text-one", page=1, width=180, height=12, x=30, y=120, literal="First draft")
        data = dict(title="Pages", category="HR", fields=[field], order=[2,1])
        path = "hr/item/"+tpl["id"]
        await self.doc(path + "/revision", data | {"order":[1,1]}, 422)
        revised = await self.doc(path + "/revision", data)
        self.assertGreater(revised["sizes"][0][0], revised["sizes"][0][1])
        field["literal"]="Team guide"
        final = await self.doc("hr/item/"+revised["id"]+"/revision", data | {"order":[1,2]})
        raw = await self.doc("hr/item/"+final["id"]+"/file/original")
        text = PdfReader(io.BytesIO(raw)).pages[0].extract_text()
        self.assertIn("Team guide", text)
        self.assertNotIn("First draft", text)
        self.assertEqual(await self.doc(path+"/file/source"), out.getvalue())
        row, = await self.doc("hr/prepare", self.batch([final["id"]]) | {"purpose":"read"})
        self.assertEqual(raw, await self.doc("hr/item/"+row["id"]+"/file/original"))

    async def test_revision_decline_and_retry(self):
        out = io.BytesIO()
        doc = Canvas(out)
        doc.drawString(55, 500, "Synthetic agreement")
        doc.save()
        upload = {"document": ("Agreement.pdf", out.getvalue(), "application/pdf")}
        await self.doc("hr/upload", files={"document": ("bad.pdf", b"X")}, code=422)
        tpl = await self.doc("hr/upload", files=upload)
        await self.doc("hr/upload", files=upload, code=409)
        uid = tpl["id"]
        self.assertEqual(await self.doc("hr/item/" + uid + "/file/source"), out.getvalue())
        await self.doc("hr/prepare", self.batch([uid]), 422)
        rev = {
            "title": "Synthetic",
            "category": "Policy",
            "fields": [dict(key="signature", x=20, y=16, width=110, height=30, page=1)],
        }
        base = "hr/item/" + uid + "/revision"
        await self.doc(base, rev | {"fields": [rev["fields"][0] | {"page": 2}]}, 422)
        edited = await self.doc(base, rev)
        await self.doc(base, rev, 409)
        self.assertEqual(edited["revision"], 2)
        (row,) = await self.doc("hr/prepare", self.batch([edited["id"]]))
        await self.doc("hr/assign", {"ids": [row["id"]]})
        action = "/item/" + row["id"] + "/action"
        await self.doc("hr" + action, {"action": "remind"})
        await self.doc("hr" + action, {"action": "remind"}, 429)
        await self.doc("mine" + action, {"action": "view"})
        await self.doc("mine" + action, {"action": "decline"}, 422)
        self.assertEqual(
            (await self.doc("mine" + action, {"action": "decline", "reason": "Incorrect name"}))["status"],
            "declined",
        )
        await self.doc("hr" + action, {"action": "email"}, 409)
        self.smtp.assert_not_called()

    async def test_recipient_autofill_and_no_draft_email(self):
        with patch.object(corporate, "directory_entries", return_value={
            self.other: {"display_name": "QA Employee", "title": "Engineer",
                         "start_date": "2031-02-01", "phone": "private-field"}
        }) as lookup:
            entry = next(p for p in (await self.doc("hr/list"))["people"] if p["id"] == str(self.other))
            lookup.assert_called_once()
            self.assertEqual((entry["name"], entry["role"], entry["start"]),
                             ("QA Employee", "Engineer", "2031-02-01"))
            self.assertNotIn("phone", entry)
        (draft,) = await self.doc("hr/prepare", self.batch(["NDA"], self.other))
        await self.doc("hr/item/" + draft["id"] + "/action", {"action": "email"}, 403)
        self.smtp.assert_not_called()
        self.gmail.assert_not_called()

    async def test_mail_failure_and_recipient_change(self):
        # A transport timeout could be a successful delivery. Never immediately resend.
        (row,) = await self.doc("hr/prepare", self.batch(["NDA"]))
        hr = "hr/item/" + row["id"]
        await self.doc("hr/assign", {"ids": [row["id"]]})
        self.smtp.side_effect = TimeoutError("synthetic timeout")
        await self.doc(hr + "/action", {"action": "email"}, 502)
        await self.doc(hr + "/action", {"action": "email"}, 429)
        self.smtp.assert_called_once()
        self.gmail.assert_not_called()
        updated = await self.doc(hr)
        self.assertEqual(updated["status"], "pending")
        self.assertNotIn("email", [event["action"] for event in updated["history"]])
        (row,) = await self.doc("hr/prepare", self.batch(["Offer"]))
        async with self.sessions.begin() as db:
            owner = await db.get(User, self.owner)
            owner.email = "new-address@example.test"
        await self.doc("hr/assign", {"ids": [row["id"]]}, 409)
        self.smtp.assert_called_once()

    async def test_foreign_envelope_and_atomic_assignment(self):
        recipient = uuid4()
        async with self.sessions.begin() as db:
            db.add(
                Document(
                    id=recipient, family="NDA", revision=1, status="pending", recipient=self.other, meta={}
                )
            )
        # Even the administrator's personal inbox must only show their own assignments.
        self.assertEqual((await self.doc("mine/list"))["items"], [])
        self.assertEqual((await self.doc("mine/badge"))["count"], 0)
        await self.doc(f"mine/item/{recipient}", code=404)
        await self.doc(f"mine/item/{recipient}/file/original", code=404)
        await self.doc(f"mine/item/{recipient}/action", {"action": "view"}, 404)
        (row,) = await self.doc("hr/prepare", self.batch(["NDA"]))
        await self.doc("hr/assign", {"ids": [row["id"], str(UUID(int=2**128 - 1))]}, 404)
        self.assertEqual((await self.doc("hr/item/" + row["id"]))["status"], "draft")
        # Lost or changed originals block assignment, signing and delivery.
        path = self.folder / "corporate" / row["sha"]
        path.write_bytes(b"changed")
        await self.doc("hr/assign", {"ids": [row["id"]]}, 409)
        self.assertEqual((await self.doc("mine/badge"))["count"], 0)
        self.smtp.assert_not_called()
        self.gmail.assert_not_called()
