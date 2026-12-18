"""Synthetic CRM evidence only. No production storage or network."""

import json
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch
from uuid import uuid4

from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
from app.api.v1.crm_reports import require_preview
from app.services.sales import report_brief as brief
from app.services.sales import report_data
from app.services.sales.report_engine import Ledger
from app.services.sales.store import loc, now


class Evidence(IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(
            patch.object(brief.settings, "SALES_GHL_LOCATION_ID", "fixture")
        )
        self.enterContext(
            patch.object(brief.settings, "SALES_GHL_TOKEN", "only-synthetic-tests")
        )
        brief._RECENT.clear()
        brief._VERIFIED.clear()
        self.book = Ledger(now(), now(), preview=True)
        self.book.meta = {"location": loc()}
        self.book.threads["c"] = ("thread", None)
        self.book.pipes["p"] = "PIPELINE"
        self.book.stage_names["s"] = "NEW LEAD — VERIFIED"
        self.book.stage_options["p"] = [
            "NEW LEAD — VERIFIED",
            "DESIGN SOLD",
            "Recruiting",
        ]
        self.deal = {
            "id": "o",
            "cid": "c",
            "name": "Synthetic",
            "owner": "manual",
            "source": "web",
            "stage_id": "s",
            "pipeline_id": "p",
            "status": "open",
            "stage_at": None,
            "created": now(),
        }
        self.book.deal(self.deal)
        self.message = {
            "id": "m",
            "contactId": "c",
            "conversationId": "thread",
            "dateAdded": now().isoformat(),
            "messageType": "TYPE_SMS",
            "direction": "inbound",
            "body": "I paid for the library design. When can I get the preview?",
        }
        self.result = {
            "summary": [
                {"text": "Клиент оплатил дизайн библиотеки.", "id": 1},
                {"text": "Уточните дату отправки макета.", "id": 1},
            ],
            "stage": "DESIGN SOLD",
            "reason": "Оплата дизайна подтверждена.",
            "proof": 1,
        }
        self.groq = {"choices": [{"message": {"content": json.dumps(self.result)}}]}

    async def test_crm_reports_grant_includes_history(self):
        owner = uuid4()
        with patch.object(brief.settings, "ACCESS_MANAGER_USER_ID", owner):
            await require_preview(SimpleNamespace(id=owner, is_active=True))
            await require_preview(SimpleNamespace(id=uuid4(), is_active=True, page_access=["crm_reports"]))
            with self.assertRaises(HTTPException) as denied:
                await require_preview(SimpleNamespace(id=uuid4(), is_active=True, page_access=["sales_control"]))
            self.assertEqual(denied.exception.status_code, 403)
        self.book.preview = False
        with self.assertRaises(HTTPException) as denied:
            await brief.brief(self.book, "c", "thread", "ru")
        self.assertEqual(denied.exception.status_code, 403)
        self.assertEqual(
            self.book.stage_key("Design Sold (Cheap Lead)"), "DESIGN SOLD (CHEAP LEAD)"
        )

    async def test_cache_does_not_cross_owner_boundary(self):
        day = now().date()
        with (
            patch.object(report_data, "load", side_effect=["new", "old"]) as loader,
            patch.object(report_data, "_snapshot", None),
            patch.object(report_data, "_expiry", None),
        ):
            self.assertEqual(
                await report_data.snapshot(None, day, day, "", (), preview=True), "new"
            )
            self.assertEqual(
                await report_data.snapshot(None, day, day, "", (), preview=True), "new"
            )
            self.assertEqual(
                await report_data.snapshot(None, day, day, "", (), preview=False), "old"
            )
            self.assertEqual(loader.await_count, 2)
            report_data._expiry.cancel()

    def test_stage_requires_correct_evidence_and_language(self):
        def validate(text, lang="ru"):
            return brief._validate(
                self.result,
                [{"text": text}],
                {"DESIGN SOLD"},
                "NEW LEAD — VERIFIED",
                lang,
            )

        self.assertEqual(validate(self.message["body"])["stage"], "DESIGN SOLD")
        for evidence in (
            "Could I have paid for the design?",
            "I paid for installation.",
            "I never paid for the design.",
        ):
            self.assertNotIn("stage", validate(evidence))
        self.assertFalse(validate(self.message["body"], "en"))
        self.result["summary"][0]["text"] = "Клиент оплатил 5000 долларов."
        self.assertFalse(validate(self.message["body"]))
        self.result["summary"][0] = {"text": "Клиент оплатил дизайн.", "id": 5}
        self.assertFalse(validate(self.message["body"]))

    async def test_unavailable_or_ambiguous_stage(self):
        with (
            patch.object(
                brief.GhlClient,
                "get",
                return_value={"messages": {"messages": [self.message]}},
            ),
            patch.object(brief, "_groq", return_value=self.groq) as model,
        ):
            self.assertEqual(
                (await brief.brief(self.book, "c", "thread", "ru"))["stage"],
                "DESIGN SOLD",
            )
            await brief.brief(self.book, "c", "thread", "ru")
            self.assertEqual(model.await_count, 1)
            self.book.deal({**self.deal, "id": "other"})
            self.assertNotIn("stage", await brief.brief(self.book, "c", "thread", "ru"))
            self.assertEqual(model.await_count, 2)
            self.assertNotIn("Recruiting", str(model.await_args_list))

    async def test_missing_context_no_provider_call(self):
        with (
            patch.object(brief, "_groq") as model,
            patch.object(
                brief.GhlClient, "get", return_value={"messages": {"messages": []}}
            ) as request,
        ):
            for cid, thread in (("c", "bad"), ("not-c", "thread"), ("c", "../")):
                with self.assertRaises(HTTPException):
                    await brief.brief(self.book, cid, thread, "en")
            request.assert_not_awaited()
            self.assertEqual(
                (await brief.brief(self.book, "c", "thread", "en"))["status"],
                "insufficient",
            )
            model.assert_not_awaited()

    async def test_audio_is_bounded_and_context_isolated(self):
        items = [
            self.message,
            {**self.message, "id": "bad", "contactId": "else"},
            {**self.message, "id": "note", "messageType": "TYPE_INTERNAL_COMMENT"},
            {
                **self.message,
                "id": "auto",
                "direction": "outbound",
                "source": "workflow",
            },
        ]
        for id in ["call1", "call2", "call3"]:
            items.append(
                {
                    **self.message,
                    "messageType": "TYPE_CALL",
                    "status": "completed",
                    "id": id,
                }
            )
        items.append(
            {
                **self.message,
                "id": "voice",
                "attachments": ["https://storage.googleapis.com/synthetic/test.mp3"],
            }
        )
        with (
            patch.object(
                brief.GhlClient, "get", return_value={"messages": {"messages": items}}
            ),
            patch.object(brief, "_speech", return_value="Recording sample") as speech,
            patch.object(brief, "_groq", return_value=self.groq),
        ):
            result = await brief.brief(self.book, "c", "thread", "ru")
            self.assertEqual(len(result["events"]), 5)
            self.assertEqual(speech.await_count, 2)
            self.assertEqual(sum(e.get("missing", False) for e in result["events"]), 2)
        for path in (
            "http://storage.googleapis.com/sample.mp3",
            "https://storage.googleapis.com@fake.test/x.mp3",
            "https://fake.test/x.mp3",
            "https://127.0.0.1/x.mp3",
        ):
            self.assertIsNone(brief._voice([path]))

    async def test_unheard_later_call_or_optout_prevents_stage_proposal(self):
        items = [
            {
                "role": "client",
                "at": "2026-01-01",
                "text": self.message["body"] + " a@example.test +12125550100",
            }
        ]
        with patch.object(brief, "_groq", return_value=self.groq) as model:
            for last in [
                {"role": "client", "text": "STOP"},
                {"role": "recording", "text": "", "missing": True},
            ]:
                response = await brief._analyze(
                    items + [dict(at="2026-01-02", **last)],
                    "NEW LEAD",
                    {"DESIGN SOLD": "sold"},
                    "ru",
                )
                self.assertNotIn("stage", response)
            self.assertNotIn("example.test", str(model.await_args_list))
            self.assertNotIn("12125550100", str(model.await_args_list))

    async def test_history_is_scoped_paginated_and_has_no_automatic_ai(self):
        rows = [
            self.message,
            {**self.message, "id": "notice", "direction": "outbound",
             "source": "workflow", "body": "We received the request."},
            {**self.message, "id": "seller", "direction": "outbound",
             "source": "app", "userId": "agent", "attachments": [
                 "https://storage.googleapis.com/photo.jpg",
                 "https://example.com/test.png", "javascript:alert(1)",
             ]},
            {**self.message, "id": "elsewhere", "contactId": "wrong"},
            {**self.message, "id": "private", "messageType": "TYPE_INTERNAL_COMMENT"},
        ]
        page = {"messages": {"messages": rows, "nextPage": True, "lastMessageId": "cursor"}}
        with (
            patch.object(brief.GhlClient, "get", return_value=page) as get,
            patch.object(brief, "_speech") as audio,
            patch.object(brief, "_groq") as model,
        ):
            result = await brief.history(self.book, "c", "thread")
            self.assertEqual(result["before"], "cursor")
            events = result["events"]
            self.assertEqual([e["role"] for e in events], ["client", "automation", "sales", "note"])
            self.assertEqual(events[2]["actor"], "agent")
            self.assertEqual(events[2]["files"], ["https://storage.googleapis.com/photo.jpg"])
            prev = await brief.history(self.book, "c", "thread", "cursor")
            self.assertIsNone(prev["before"])
            self.assertEqual(get.await_args.args[1]["lastMessageId"], "cursor")
            model.assert_not_awaited()
            audio.assert_not_awaited()
            for args in (("c", "thread", "../"), ("other", "thread", ""), ("c", "wrong", "")):
                with self.assertRaises(HTTPException):
                    await brief.history(self.book, *args)
            self.book.preview = False
            with self.assertRaises(HTTPException):
                await brief.history(self.book, "c", "thread")
            self.assertEqual(get.await_count, 2)

    async def test_internal_notes_follow_calls_but_never_enter_ai_or_delivery_status(self):
        note = dict(self.message, id="staff1", messageType="TYPE_INTERNAL_COMMENT",
                    type=37, userId="writer", direction="outbound", source="app",
                    status="delivered", body="Итог звонка\nСвязаться в пятницу.")
        call = dict(note, id="call", type=1, messageType="TYPE_CALL",
                    dateAdded="2025-01-01T12:45:00Z", status="completed", body="")
        rows = [
            note, call, dict(note, id="draft", status="draft"),
            dict(note, id="other", conversationId="other"),
            dict(note, id="wrong", contactId="other"),
            dict(note, id="wrongloc", locationId="other"),
            dict(note, id="scheduled", status="scheduled"),
        ]
        with patch.object(brief.GhlClient, "get", return_value={"messages": {"messages": rows}}):
            events = (await brief.history(self.book, "c", "thread"))["events"]
        self.assertEqual([e["role"] for e in events], ["recording", "note"])
        self.assertEqual(events[-1]["actor"], "writer")
        self.assertEqual(events[-1]["text"], note["body"])
        self.assertNotIn("delivery", events[-1])
        self.assertNotIn("outbound", events[-1])
        self.assertNotIn("Итог", str(brief._events(rows, "c", "thread", set())))
        for kind, code in (("", "37"), ("TYPE_INTERNAL_NOTE", None), ("TYPE_NOTE", None)):
            row = dict(note, messageType=kind, type=code, userId=None, contentType="text/html",
                       body="<p>Текст<br>заметки</p><script>hidden()</script>")
            event, = brief._events([row], "c", "thread", set(), history=True)
            self.assertEqual(event["text"], "Текст\nзаметки")
            self.assertNotIn("actor", event)
            self.assertEqual(brief._events([row], "c", "thread", set()), [])

    async def test_contact_activity_and_reactions_are_timeline_only(self):
        base = {**self.message, "status": "delivered", "body": ""}
        reaction = {**base, "messageType": "", "type": 45, "id": "heart", "body": "❤️ to “Hello”"}
        stage = {**base, "messageType": "TYPE_ACTIVITY_OPPORTUNITY", "id": "move",
                 "activity": {"type": "opportunity_stage_updated", "data": {
                     "name": "Kitchen", "id": "deal1", "pipeline": "Sales",
                     "stage": {"oldStageName": "NEW", "newStageName": "VERIFIED"},
                     "status": "open", "members": ["private"]}}}
        dnd = {**base, "messageType": "TYPE_ACTIVITY_CONTACT", "id": "mute",
               "activity": {"type": "contact_dnd_enabled", "data": {"channel": ["RCS", "SMS"]}}}
        rows = [reaction, stage, dnd, {**stage, "id": "cross", "contactId": "elsewhere"},
                {**stage, "id": "cross2", "locationId": "elsewhere"},
                {**stage, "id": "cross3", "conversationId": "elsewhere"}]
        self.assertFalse(brief._events(rows, "c", "thread", set()))
        events = brief._events(rows, "c", "thread", set(), history=True)
        self.assertEqual(len(events), 3)
        self.assertTrue(events[0]["reaction"])
        self.assertEqual(events[0]["text"], reaction["body"])
        self.assertEqual(events[1]["activity"], dict(kind="opportunity_stage_updated",
                         deal="deal1", name="Kitchen", pipeline="Sales", previous="NEW", stage="VERIFIED", status="open"))
        self.assertEqual(events[2]["activity"]["channels"], "RCS, SMS")

    async def test_history_retains_prior_year_and_reports_cursor_failure(self):
        prior = {**self.message, "dateAdded": "2025-01-01T03:00:00Z", "body": "a" * 3000 + "\nEnd"}
        data = {"messages": {"messages": [prior], "nextPage": True, "lastMessageId": "loop"}}
        with patch.object(brief.GhlClient, "get", return_value=data):
            result = await brief.history(self.book,"c","thread","loop")
        self.assertTrue(result["incomplete"])
        self.assertIsNone(result["before"])
        self.assertEqual(result["events"][0]["text"],prior["body"])

    async def test_older_call_must_be_verified_and_transcript_reused(self):
        from app.services.sales.report_transcript import _require_call
        call = {**self.message, "id": "old", "messageType": "TYPE_CALL",
                "status": "completed", "meta": {"call": {"duration": 49}}}
        pages = [{"messages": {"messages": rows}} for rows in ([call], [self.message])]
        with (
            patch.object(brief.GhlClient, "get", side_effect=pages),
            patch.object(brief, "_speech") as transcribe,
            patch.object(brief, "_groq", return_value=self.groq),
        ):
            with self.assertRaises(HTTPException):
                await brief.brief(self.book, "c", "thread", "ru", "old")
            with self.assertRaises(HTTPException):
                _require_call(self.book, "old", "c")
            history = await brief.history(self.book, "c", "thread", "prior")
            self.assertEqual(history["events"][0]["seconds"], 49)
            _require_call(self.book, "old", "c")
            with self.assertRaises(HTTPException):
                _require_call(self.book, "old", "wrong")
            brief._remember((loc(), "audio", "old"), "I paid for the library design.")
            result = await brief.brief(self.book, "c", "thread", "ru", "old")
            transcribe.assert_not_awaited()
            self.assertEqual(len(result["events"]), 2)
            self.assertNotIn("stage", result)
            self.book.preview = False
            with self.assertRaises(HTTPException):
                _require_call(self.book, "old", "c")
