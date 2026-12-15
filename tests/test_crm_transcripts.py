"""Offline CRM reports call evidence tests, no external network or database."""

import sys
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch

import httpx
from fastapi import FastAPI, HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
from app.api.v1 import crm_reports
from app.core.config import settings
from app.services.sales import report_transcript as evidence
from app.services.sales.client import GhlClient


class ReportTranscripts(IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.object(settings, "SALES_GHL_LOCATION_ID", "wall"))
        self.enterContext(patch.object(settings, "SALES_GHL_TOKEN", "test"))
        self.db = AsyncMock()
        self.db.get.return_value = None
        self.book = SimpleNamespace(
            meta={"location": "wall"},
            rows={"answered": [SimpleNamespace(ref="call", cid="contact")]},
        )
        self.request = (self.db, self.book, "call", "contact")
        self.logs = []
        self.response = httpx.Response(404)
        self.enterContext(
            patch.object(
                evidence,
                "GhlClient",
                side_effect=lambda: GhlClient(httpx.MockTransport(self.get)),
            )
        )

    def get(self, request):
        self.db.rollback.assert_awaited()
        self.assertEqual(request.method, "GET")
        self.assertEqual(request.url.host, "services.leadconnectorhq.com")
        self.assertEqual(request.headers["Version"], "v3")
        self.logs.append(request.url.path)
        return self.response

    async def test_router_requires_owner_even_with_sales_grant(self):
        app = FastAPI()
        app.include_router(crm_reports.router)
        user = SimpleNamespace(
            id=uuid.uuid4(), is_active=True, page_access=["sales_control"]
        )
        self.enterContext(
            patch.object(settings, "ACCESS_MANAGER_USER_ID", uuid.uuid4())
        )
        app.dependency_overrides[crm_reports.get_current_user] = lambda: user
        app.dependency_overrides[crm_reports.report] = lambda: self.book
        app.dependency_overrides[crm_reports.get_db] = lambda: self.db
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as c:
            query = {"message_id": "call", "contact_id": "contact"}
            for path in ("/crm-reports/transcript", "/crm-reports/recording"):
                self.assertEqual((await c.get(path, params=query)).status_code, 403)
                self.assertEqual((await c.post(path, params=query)).status_code, 405)
            self.assertFalse(self.logs)
            user.id = settings.ACCESS_MANAGER_USER_ID
            result = await c.get("/crm-reports/transcript", params=query)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.json()["status"], "unavailable")
            self.assertIn("no-store", result.headers["cache-control"])
            query["message_id"] = "../call"
            self.assertEqual(
                (await c.get("/crm-reports/recording", params=query)).status_code, 422
            )
            self.assertEqual(len(self.logs), 1)

    async def test_only_calls_from_the_same_report_contact_and_location(self):
        for fn in (evidence.transcript, evidence.recording):
            for ref, cid, location in (
                ("call", "other", "wall"),
                ("unknown", "contact", "wall"),
                ("call", "contact", "other"),
                ("../calls", "contact", "wall"),
            ):
                self.book.meta["location"] = location
                with self.assertRaises(HTTPException) as err:
                    await fn(self.db, self.book, ref, cid)
                self.assertEqual(err.exception.status_code, 404)
        self.db.get.assert_not_awaited()
        self.assertFalse(self.logs)

    async def test_existing_sales_control_text_needs_no_api(self):
        self.db.get.return_value = SimpleNamespace(
            contact_id="contact",
            active=True,
            payload={
                "contactId": "contact",
                "id": "call",
                "segments": [
                    {"text": "I need a quote."},
                    {"text": "I'll email it tomorrow."},
                ],
            },
        )
        result = await evidence.transcript(*self.request)
        self.assertEqual(
            self.db.get.await_args.args[1], ("wall", "transcripts", "call")
        )
        self.assertEqual(result["source"], "sales_control")
        self.assertEqual(result["summary"], "I need a quote. I'll email it tomorrow.")
        self.db.add.assert_not_called()
        self.db.commit.assert_not_awaited()
        self.assertFalse(self.logs)

    async def test_wrong_cached_contact_is_never_used(self):
        self.db.get.return_value = SimpleNamespace(
            contact_id="other",
            active=True,
            payload={"segments": [{"text": "wrong person"}]},
        )
        self.response = httpx.Response(
            200,
            json={
                "data": {
                    "transcriptions": [
                        {
                            "transcript": "Please send me the estimate.",
                            "startTime": "502",
                            "mediaChannel": 2,
                        },
                        {"transcript": "Hello", "startTime": 15, "mediaChannel": "1"},
                    ]
                }
            },
        )
        result = await evidence.transcript(*self.request)
        self.assertEqual(
            self.logs, ["/conversations/locations/wall/messages/call/transcription"]
        )
        self.assertEqual(result["source"], "highlevel")
        self.assertEqual(
            result["segments"][0], dict(text="Hello", start_ms=15, channel="1")
        )
        self.assertEqual(result["summary"], "Please send me the estimate.")

    async def test_missing_transcripts_and_scope_denial_are_distinct(self):
        for code, expected in (
            (400, "unavailable"),
            (404, "unavailable"),
            (403, "denied"),
            (429, "limited"),
            (503, "error"),
        ):
            self.response = httpx.Response(
                code, json={"message": "never echo upstream errors"}
            )
            result = await evidence.transcript(*self.request)
            self.assertEqual(result["status"], expected)
            self.assertFalse(result["summary"])
            self.assertFalse(result["segments"])

    def test_single_sentence_and_size_bound(self):
        result = evidence._normalize(
            {"transcript": "x" * (evidence.MAX_TEXT + 1)}, "highlevel"
        )
        self.assertTrue(result["truncated"])
        self.assertEqual(len(result["segments"][0]["text"]), evidence.MAX_TEXT)
        self.assertIsNone(result["segments"][0]["channel"])
        self.assertEqual(
            evidence._normalize({"unexpected": True}, "highlevel")["status"],
            "unavailable",
        )

    async def test_private_audio_stream_releases_resources(self):
        self.response = httpx.Response(
            200, headers={"Content-Type": "audio/x-wav"}, content=b"wave"
        )
        app = FastAPI()

        @app.get("/test")
        async def stream():
            return await evidence.recording(*self.request)

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as c:
            result = await c.get("/test")
        self.assertEqual(result.content, b"wave")
        self.assertEqual(result.headers["content-type"], "audio/x-wav")
        self.assertIn("no-store", result.headers["cache-control"])
        self.assertTrue(self.response.is_closed)
        self.assertEqual(
            self.logs, ["/conversations/messages/call/locations/wall/recording"]
        )

    async def test_upstream_redirect_oversize_and_bad_type_blocked(self):
        for code, headers, expected in (
            (302, {"Location": "https://example.org/"}, 502),
            (200, {"Content-Type": "text/html"}, 502),
            (
                200,
                {
                    "Content-Type": "audio/wav",
                    "Content-Length": str(evidence.MAX_AUDIO + 1),
                },
                413,
            ),
            (404, {}, 404),
            (429, {}, 429),
        ):
            self.response = httpx.Response(code, headers=headers)
            with self.assertRaises(HTTPException) as err:
                await evidence.recording(*self.request)
            self.assertEqual(err.exception.status_code, expected)
            self.assertTrue(self.response.is_closed)
