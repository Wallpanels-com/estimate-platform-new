"""Owner-only reports. No external requests or production databases."""

import sys
import tempfile
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import AsyncMock, patch

from fastapi import HTTPException
from starlette.requests import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
from app.api.v1.crm_reports import detail, owner, overview, page_of, report
from app.core.config import settings
from app.services.page_access import authorize_request
from app.services.sales import report_brief, report_data
from app.services.sales.report_archive import (
    archive,
    space_available,
    events,
    path,
    project,
    save_events,
)
from app.services.sales.report_engine import ZONE, Hit, Ledger
from app.services.sales.report_marketing import marketing, cents
from app.services.sales.report_rules import FORMS, missing, signal, topic
from app.services.sales.report_sync import fetch, progress, store_page

START = datetime(2026, 12, 1, tzinfo=ZONE)
END = START + timedelta(days=1)


class Boundary(IsolatedAsyncioTestCase):
    async def test_independent_read_grant(self):
        user = SimpleNamespace(id=uuid.uuid4(), is_active=True, page_access=["crm_reports"])
        for suffix in ("", "/marketing", "/items", "/export", "/transcript", "/recording", "/brief"):
            req = Request(dict(type="http", path="/api/v1/crm-reports"+suffix,method="GET", headers=[],query_string=b""))
            await authorize_request(user,None,req)
            await owner(user)
            with self.assertRaises(HTTPException):
                await authorize_request(user,None,Request({**req.scope, "method":"POST"}))
        for change in (dict(is_active=False),dict(deleted_at=START),dict(page_access=[]),
                       dict(_portal_profile={"module":"hr","pages":["crm_reports"]})):
            with self.assertRaises(HTTPException):
                await owner(SimpleNamespace(**{**vars(user), **change}))

    async def test_no_grant_requires_owner(self):
        uid = uuid.uuid4()
        user = SimpleNamespace(
            id=uid, is_active=True, page_access=["sales_control"], role="admin"
        )
        with patch.object(settings, "ACCESS_MANAGER_USER_ID", uid):
            for suffix in ("", "/items", "/export"):
                req = Request(
                    dict(
                        type="http",
                        path="/api/v1/crm-reports" + suffix,
                        method="GET",
                        headers=[],
                        query_string=b"",
                    )
                )
                await authorize_request(user, None, req)
                await owner(user)
                for wrong in (
                    dict(id=uuid.uuid4()),
                    dict(is_active=False),
                    dict(deleted_at=START),
                    dict(_portal_profile={"owner": False}),
                    dict(_portal_profile={"owner": True, "module": "hr"}),
                ):
                    other = SimpleNamespace(**{**vars(user), **wrong})
                    with self.assertRaises(HTTPException) as err:
                        await authorize_request(other, None, req)
                    self.assertEqual(err.exception.status_code, 403)
                    with self.assertRaises(HTTPException):
                        await owner(other)
                req.scope["method"] = "POST"
                with self.assertRaises(HTTPException) as err:
                    await authorize_request(user, None, req)
                self.assertEqual(err.exception.status_code, 405)


class Reports(TestCase):
    def setUp(self):
        self.b = Ledger(START, END)
        self.b.pipes = {"pipe": "PIPELINE"}
        self.b.stage_names = {"start": "NEW LEAD", "qual": "QUALIFIED LEAD"}
        self.deal()

    def test_inbox_matches_visible_deal_names_once_without_guessing_a_deal(self):
        self.b.preview = True
        self.deal(id="another", name="Second showroom")
        self.deal(id="third", name="Third showroom")
        self.msg(1, "SMS", "inbound", text="Example")
        self.b.finish()
        self.assertEqual(page_of(self.b, "dialogs", [], 1, "showroom")["total"], 1)
        self.assertEqual(page_of(self.b, "dialogs", [], 1, "not on this contact")["total"], 0)

    def test_card_sparklines_use_filtered_hits_and_new_york_dates(self):
        ledger = Ledger(START, START + timedelta(days=2), preview=True)
        keys = (
            "leads", "calls", "reached", "qualified", "booked", "messages",
            "design", "project", "lost", "cards", "checked", "missing",
            "skipped", "issues", "dialogs", "incoming", "waiting", "callback",
        )
        before = datetime.fromisoformat("2026-12-02T04:59:00+00:00")
        after = before + timedelta(minutes=2)
        for key in keys:
            ledger.add(key, Hit(before, "a", "one"))
            ledger.add(key, Hit(after, "b", "two"))
            ledger.add(key, Hit(after, "c", "excluded"))
        ledger.add("reached", Hit(after, "a", "two"))
        report = ledger.summary(["one", "two"])
        for key in keys:
            self.assertEqual(report["totals"][key], 2)
            self.assertEqual(report["trend"]["2026-12-01"][key], 1)
            self.assertEqual(report["trend"]["2026-12-02"][key], 1)
            self.assertEqual(report["hours"][23][key], 1)
            self.assertEqual(report["hours"][0][key], 1)

    def deal(self, **kw):
        self.b.deal(
            {
                **dict(
                    id="o",
                    cid="c",
                    name="contact",
                    owner="owner",
                    source="web",
                    fields=[{"id": "f2Zf2ZWmA8gJ78Gru5EK", "fieldValueString": "web"}],
                    status="open",
                    stage_id="start",
                    stage_at=None,
                    pipeline_id="pipe",
                    created=START,
                ),
                **kw,
            }
        )

    def msg(
        self,
        minutes,
        kind="CALL",
        direction="outbound",
        author="agent",
        source="app",
        text="",
        status="completed",
        activity=None,
    ):
        self.b.message(
            (
                str(minutes),
                "c",
                "thread",
                START + timedelta(minutes=minutes),
                "TYPE_" + kind,
                direction,
                author,
                source,
                status,
                61,
                text,
                activity,
            )
        )

    def qualify(self):
        self.msg(
            10,
            "ACTIVITY_OPPORTUNITY",
            author="rep",
            activity={
                "type": "opportunity_stage_updated",
                "data": {"id": "o", "stage": {"newStageName": "QUALIFIED LEAD"}},
            },
        )

    def test_dialogs_include_b2b_across_funnel_calls_and_inbox_without_crediting_bots(self):
        self.b.preview = True
        self.b.pipes["business"] = "B2B Sales Pipeline"
        self.deal(id="other", cid="b", name="Business", pipeline_id="business")
        self.msg(10, "SMS", "inbound", None, text="Please call me")
        self.msg(12, "SMS", source="workflow", text="We got your message.")
        for minute, kind in ((17, "CALL"), (20, "INTERNAL_COMMENT")):
            self.b.message((
                str(minute), "b", "t2", START + timedelta(minutes=minute),
                "TYPE_" + kind, "outbound", "seller", "app", "completed", 45,
                "Private note", None,
            ))
        self.b.finish()
        rows = page_of(self.b, "dialogs", [], 1, "")["items"]
        self.assertEqual([h["cid"] for h in rows], ["b", "c"])
        note, sms = rows
        self.assertEqual(note["kind"], "INTERNAL_COMMENT")
        self.assertFalse(note["delivery"])
        self.assertEqual(note["text"], "")
        self.assertIsNone(note["direction"])
        self.assertEqual(note["deals"][0]["pipeline"], "B2B Sales Pipeline")
        self.assertEqual(sms["direction"], "outbound")
        self.assertEqual(sms["basis"], "system")
        self.assertEqual(sms["text"], "We got your message.")
        self.assertTrue(self.b.can_read_thread("b", "t2"))
        self.assertFalse(self.b.can_read_thread("b", "thread"))
        self.assertFalse(self.b.can_read_thread("c", "t2"))
        self.assertEqual(page_of(self.b, "dialogs", [], 1, "business")["total"], 1)
        totals = self.b.summary()["totals"]
        self.assertEqual(totals["dialogs"], 2)
        self.assertEqual(totals["leads"], 2)
        self.assertEqual(totals["waiting"], 1)
        self.assertEqual(totals["calls"], 1)
        self.assertFalse(self.b.hits("messages"))
        self.assertEqual(self.b.hits("waiting")[0].text, "Please call me")

    def test_dynamic_pipelines_include_empty_and_keep_stages_scoped(self):
        self.b.preview = True
        self.b.pipes.update(other="Investors", empty="New pipeline", private="Recruiting")
        self.b.stage_names["investor"] = "NEW LEAD"
        self.b.stage_pipes.update(start="pipe", investor="other")
        self.deal(id="investment", cid="other", pipeline_id="other", stage_id="investor")
        self.deal(id="bad-link", cid="bad", pipeline_id="other", stage_id="start")
        self.b.finish()
        data = overview(self.b, [])
        self.assertEqual(set(data["pipelines"]), {"Investors", "PIPELINE", "New pipeline"})
        self.assertEqual(data["totals"]["leads"], 3)
        self.assertEqual(self.b.deals["bad-link"]["stage"], "")
        self.assertEqual({s["pipeline"] for s in data["stages"]}, {"Investors", "PIPELINE"})
        self.assertEqual(data["totals"]["stage_start"], 1)
        self.assertEqual(data["totals"]["stage_investor"], 1)

    def test_recruitment_stage_and_pipeline_need_separate_grant(self):
        for granted in (False, True):
            self.b = Ledger(START, END, preview=True, recruitment=granted)
            self.b.pipes.update(pipe="PIPELINE", hr="Recruiting", other="Investors")
            self.b.stage_names.update(start="New", hr_stage="Recruiting")
            self.deal(id="h", cid="c", pipeline_id="hr", source="Restricted source")
            self.deal(id="s", cid="s", stage_id="hr_stage", source="Private stage")
            self.msg(1, "SMS", "inbound", None, text="confidential")
            self.b.finish()
            data = overview(self.b, [])
            self.assertEqual("Recruiting" in data["pipelines"], granted)
            self.assertEqual("Restricted source" in data["sources"], granted)
            self.assertEqual("Private stage" in data["sources"], granted)
            self.assertEqual(len(self.b.hits("leads")), 2 if granted else 0)
            self.assertEqual(len(self.b.hits("dialogs")), int(granted))
            self.assertEqual(self.b.can_read_thread("c", "thread"), granted)
            self.assertEqual(page_of(self.b, "incoming", ["owner"], 1, "")["total"], int(granted))

    def test_selected_pipeline_scopes_calls_and_never_guesses_outbound_author(self):
        self.b = Ledger(START, END, "Investors", preview=True)
        self.b.pipes.update(pipe="PIPELINE", other="Investors")
        self.deal(id="regular", cid="other", source="hidden")
        self.deal(pipeline_id="other", source="visible")
        self.msg(1)
        self.msg(2, "SMS", author=None, source="uncertain", text="hello")
        self.b.finish()
        result = overview(self.b, [])
        self.assertEqual(result["sources"], ["visible"])
        self.assertEqual(result["totals"]["leads"], 1)
        self.assertEqual(result["totals"]["calls"], 1)
        self.assertFalse(self.b.hits("messages"))
        row = page_of(self.b, "dialogs", ["owner"], 1, "")["items"][0]
        self.assertEqual(row["basis"], "unknown")
        self.assertEqual(row["direction"], "outbound")

    def test_known_manager_is_not_claimed_as_author_of_automated_or_unknown_replies(self):
        self.b.pipes["business"] = "B2B Sales Pipeline"
        self.deal(id="business", cid="b", pipeline_id="business")
        for ident, source in (("auto", "workflow"), ("unattributed", None)):
            self.b.message((
                ident, "b", ident, START, "TYPE_SMS", "outbound", None,
                source, "sent", None, "hello", None,
            ))
        self.b.finish()
        rows = page_of(self.b, "dialogs", ["owner"], 1, "")["items"]
        self.assertEqual({h["basis"] for h in rows}, {"system", "unknown"})
        self.assertFalse(self.b.hits("messages"))
        self.assertFalse(self.b.hits("dialogs", "different-manager"))

    def test_hidden_mail_and_activity_never_reappear_from_untrusted_headers(self):
        header = dict(
            external_id="thread", contact_id="c", occurred_at=START, owner="agent",
            name="Client", direction="outbound", kind="TYPE_EMAIL",
            last_date=START.isoformat(), note="false", excerpt="Internal", opportunities=[],
        )
        report_data.merge_digests(self.b, [
            header, dict(header, kind="TYPE_SMS", excerpt="You have a new lead")
        ])
        self.assertFalse(self.b.inbox)
        self.assertFalse(report_brief._activity_visible(
            self.b, {"activity": {"previous": "Recruiting", "stage": "NEW LEAD"}}
        ))
        self.b.recruitment = True
        self.assertTrue(report_brief._activity_visible(
            self.b, {"activity": {"previous": "Recruiting", "stage": "NEW LEAD"}}
        ))
        self.assertFalse(report_brief._activity_visible(
            self.b, {"activity": {"name": "((VERONA)) Private"}}
        ))
        self.msg(2, "INTERNAL_COMMENT", text="Private note")
        self.b.finish()
        for metric in ("dialogs", "comments"):
            self.assertEqual(page_of(self.b, metric, "", 1, "")["items"][0]["text"], "")

    def test_inbox_mixed_contact_and_explicit_pipeline_are_not_widened(self):
        self.b.preview = True
        self.b.pipes["business"] = "B2B Sales Pipeline"
        self.deal(id="other", cid="b", pipeline_id="business")
        self.deal(id="other2", cid="b", source="Verona")
        self.b.pipeline = "PIPELINE"
        self.deal(id="other3", cid="d", pipeline_id="business")
        for cid in ["b", "d", "no-deal"]:
            self.b.message((
                cid, cid, "thread-" + cid, START, "TYPE_SMS", "inbound",
                None, "app", None, None, "hello", None,
            ))
            self.assertFalse(self.b.can_read_thread(cid, "thread-" + cid))
        self.b.finish()
        self.assertEqual(self.b.hits("dialogs"), [])

    def test_latest_activity_includes_calls_reactions_and_threads_without_deals(self):
        self.b.preview = True
        for i, channel in enumerate(["CALL", "VOICEMAIL", "TIKTOK", "SMS_REACTION", "SMS"]):
            self.b.message((
                str(i), "fresh", "t" + str(i), START + timedelta(minutes=i),
                "TYPE_" + channel, "outbound", None, "unverified", "sent", 35, "", None,
            ))
        self.b.message((
            "outside", "fresh", "t4", END, "TYPE_SMS", "inbound", None,
            None, None, None, "out of range", None,
        ))
        self.b.finish()
        rows = page_of(self.b, "dialogs", "", 1, "")["items"]
        self.assertEqual(
            [h["kind"] for h in rows], ["SMS", "REACTION", "TIKTOK", "VOICEMAIL", "CALL"]
        )
        self.assertEqual(rows[-1]["seconds"], 35)
        self.assertTrue(all(self.b.can_read_thread("fresh", h["thread"]) for h in rows))
        self.assertFalse(self.b.hits("messages"))
        self.assertEqual(len(self.b.hits("calls")), 1)
        self.assertEqual(len(self.b.hits("unverified")), 1)

    def test_fresh_headers_cover_queued_threads_but_never_fabricate_a_kpi(self):
        self.b.preview = True
        base = dict(
            external_id="t1", contact_id="fresh", occurred_at=START, name="Real Name",
            owner="a", direction="outbound", kind="TYPE_CALL", last_date=START.isoformat(),
            note="true", excerpt="Private note", opportunities=[],
        )
        headers = [
            base,
            dict(base, external_id="t2", contact_id="c", note="false", kind="TYPE_SMS",
                 occurred_at=START + timedelta(minutes=5), excerpt="Recent reply"),
            dict(base, external_id="t3", contact_id="excluded",
                 opportunities=[{"pipelineId": "unknown"}]),
        ]
        report_data.merge_threads(self.b, headers)
        report_data.merge_digests(self.b, headers)
        self.b.finish()
        rows = page_of(self.b, "dialogs", "", 1, "")["items"]
        self.assertEqual([h["thread"] for h in rows], ["t2", "t1"])
        self.assertEqual(rows[0]["text"], "Recent reply")
        self.assertEqual(rows[1]["name"], "Real Name")
        self.assertEqual(rows[1]["text"], "")
        self.assertEqual(rows[1]["kind"], "INTERNAL_COMMENT")
        self.assertTrue(self.b.can_read_thread("fresh", "t1"))
        for metric in ("messages", "calls", "waiting", "comments"):
            self.assertFalse(self.b.hits(metric))

    def test_latest_row_per_thread_with_stable_pagination_and_untrusted_digests(self):
        self.b.preview = True
        for i in range(45):
            self.b.message((
                "m" + str(i), "c", f"t{i:02}", START, "TYPE_SMS", "inbound", None,
                "app", "received", None, "Real", None,
            ))
        for seconds, source, text in [(0.2, None, "Stale"), (3, "workflow", "You have a new lead")]:
            self.b.inbox_event((
                "", "c", "t01", START + timedelta(seconds=seconds), "TYPE_SMS", "outbound",
                None, source, "", None, text, None,
            ), digest=True)
        self.b.finish()
        first, second = [page_of(self.b, "dialogs", "", p, "") for p in (1, 2)]
        self.assertEqual(first["total"], 45)
        self.assertEqual(len(first["items"]), 40)
        self.assertEqual(len(second["items"]), 5)
        self.assertEqual(len({e["thread"] for e in first["items"] + second["items"]}), 45)
        self.assertEqual(second["items"][-2]["text"], "Real")

    def test_preview_metrics_follow_period_and_ignore_automation(self):
        self.b.preview = True
        self.msg(1, "SMS", "inbound", text="Please send a quote")
        self.msg(2, "SMS", source="workflow", text="Message received")
        self.msg(4, "SMS", text="Of course")
        self.msg(5, "SMS", "inbound", text="Can I get a revised quote?")
        self.msg(12, "SMS", text="Sending it now")
        self.msg(13, "SMS", "inbound", text="What does it cost?")
        self.msg(15, "SMS", "inbound", text="How much for two?")
        self.msg(17, "SMS", source="workflow", text="Thanks")
        self.b.finish()
        totals = self.b.summary()["totals"]
        self.assertEqual(totals["median"], 300)
        self.assertEqual(totals["average"], 300)
        self.assertEqual(totals["waiting"], 1)
        self.assertEqual(totals["unanswered"], 2)
        self.assertEqual(totals["longest"], (1440-13)*60)
        self.assertEqual(totals["last_activity"], int((START+timedelta(minutes=12)).timestamp()))
        self.assertEqual(page_of(self.b, "unanswered", "", 1, "")["total"], 2)
        self.assertEqual(page_of(self.b, "longest", "", 1, "")["total"], 1)
        self.assertEqual(page_of(self.b, "last_activity", "agent", 1, "")["total"], 1)
        self.assertIsNone(self.b.summary("another")["totals"]["last_activity"])

    def test_preview_form_checklist_uses_matching_form(self):
        self.b.preview = True
        self.b.fields = {k: k for form in FORMS for k in form}
        self.b.labels = {k: k.title() for k in self.b.fields}
        self.b.deals["o"]["fields"] = {k: "x" for k in FORMS[1] if k != "budget"}
        self.qualify()
        self.b.finish()
        item = page_of(self.b, "missing", "", 1, "")["items"][0]
        self.assertEqual(len(item["checks"]), len(FORMS[1]))
        self.assertEqual([f["label"] for f in item["checks"] if not f["filled"]], ["Budget"])

    def test_chart_segments_match_new_york_dates_and_keep_the_manager(self):
        self.msg(1)
        self.msg(60, author="other")
        self.msg(1439)
        self.b.finish()
        stamp = START.date().isoformat()
        cases = [
            (stamp + "T00", "agent", 1),
            (stamp + "T01", "agent", 0),
            (stamp + "T23", "agent", 1),
            (stamp, "", 3),
            (stamp[:7], "agent", 2),
        ]
        for bucket, person, expected in cases:
            with self.subTest(bucket=bucket, person=person):
                page = page_of(self.b, "calls", person, 1, "contact", bucket)
                self.assertEqual(expected, page["total"])
                self.assertEqual(expected, len(page["items"]))

    def test_qualification_remainder_matches_team_and_each_caller(self):
        self.msg(1)
        self.msg(2)
        self.msg(3, author="other")
        self.qualify()
        self.b.finish()
        for person, expected in (("", 0), ("agent", 1), ("other", 0)):
            with self.subTest(person=person):
                t = self.b.summary(person)["totals"]
                result = page_of(self.b, "unconfirmed_qualification", person, 1, "")
                self.assertEqual(result["total"], expected)
                self.assertEqual(t["reached"] - t["converted"], expected)

    def test_missed_attempt_does_not_offer_another_calls_audio(self):
        self.msg(1, status="no-answer")
        self.msg(2)
        self.b.finish()
        attempt, connected = sorted(self.b.hits("calls"), key=lambda hit: hit.at)
        self.assertIsNone(detail(self.b, attempt)["call_ref"])
        self.assertIsNone(detail(self.b, attempt)["last_call"])
        self.assertEqual(detail(self.b, connected)["call_ref"], "2")

    def test_calls_and_cohort(self):
        self.msg(-1)
        self.msg(0)
        self.msg(1)
        self.msg(2, author="other")
        self.msg(3, status="voicemail")
        self.msg(5, source="workflow")
        self.qualify()
        self.msg(1440)
        self.b.transition(
            "o", "qualified", END - timedelta(minutes=1), None, "snapshot"
        )
        self.b.finish()
        t = self.b.summary()["totals"]
        self.assertEqual(
            [
                t[k]
                for k in (
                    "calls",
                    "connections",
                    "reached",
                    "converted",
                    "qualified",
                    "cohort_qualified",
                    "robot_calls",
                )
            ],
            [4, 3, 1, 1, 1, 1, 1],
        )
        self.assertEqual(len(self.b.hits("converted", "other")), 1)
        self.assertEqual(self.b.hits("qualified")[0].owner, "rep")
        for k, v in t.items():
            if k not in ("seconds", "median"):
                self.assertEqual(v, page_of(self.b, k, "", 1, "")["total"])

    def test_multiple_deals_no_double_count(self):
        self.deal(id="second")
        self.msg(1)
        self.qualify()
        self.b.finish()
        self.assertEqual(len(self.b.hits("calls")), 1)
        self.assertEqual(len(detail(self.b, self.b.hits("calls")[0])["deals"]), 2)
        self.assertFalse(self.b.hits("converted"))

    def test_current_owner_is_not_the_original_author(self):
        self.b.deals["o"]["owner"] = "current"
        self.b.contact_owners["c"] = "contact"
        self.b.handoffs["o"].append((START + timedelta(hours=1), None))
        self.msg(5, author="caller")
        self.b.finish()
        self.assertEqual(self.b.hits("calls")[0].owner, "caller")
        item = detail(self.b, self.b.hits("leads")[0])
        self.assertEqual((item["actor"], item["contact_owner"]), ("current", "contact"))
        self.assertEqual(item["basis"], "current")
        self.assertEqual(item["last_call"]["actor"], "caller")

    def test_opportunity_and_contact_names_and_creation_time_are_independent(self):
        self.deal(id="second", contact_name="Private Client", name="Living room",
                  created_at=(START + timedelta(hours=1)).isoformat(), created=END)
        self.deal(id="other", cid="other", contact_name="Client", name="((VERONA)) Test")
        self.b.finish()
        found = page_of(self.b, "leads", "", 1, "living ROOM")
        self.assertEqual(found["total"], 1)
        item = found["items"][0]
        self.assertEqual(item["name"], "Private Client")
        self.assertEqual(item["deals"][0]["name"], "Living room")
        self.assertEqual(item["at"], START + timedelta(hours=1))
        self.assertEqual(page_of(self.b, "leads", "", 1, "Private Client")["total"], 2)
        self.assertNotIn("other", self.b.deals)

    def test_dated_reentry_does_not_move_first_qualification_into_new_period(self):
        self.b.meta = {"errors": [], "complete": False}
        self.b.transition("o", "qualified", START + timedelta(hours=4), None, "snapshot")
        event = dict(opportunityId="o", before={"pipelineStageId": "start", "assignedTo": None},
                     after={"pipelineStageId": "qual", "assignedTo": "owner"},
                     stageAt=(START - timedelta(days=8)).isoformat())
        with tempfile.TemporaryDirectory() as tmp, patch.object(settings, "STORAGE_PATH", tmp):
            report_data.assemble(self.b, [], [], [(START, event)], [])
        self.assertFalse(self.b.hits("qualified"))

    def test_simultaneous_owner_updates_allow_unassigned(self):
        self.b.handoffs["o"].extend([(START, None), (START, "owner")])
        self.b.finish()
        self.assertEqual(len(self.b.hits("leads")), 1)

    def test_callback_direction_and_evidence(self):
        for stage in ("NEW LEAD", "FOLLOW UP CALL"):
            for offer in (
                "I tried to reach you but was unable to get through. We can also schedule a call at a",
                "We can schedule a call for tomorrow.",
                "I can call you at 3.",
                "Call me back at your convenience.",
                "Could we book a call for 3pm?",
            ):
                self.assertFalse(signal(offer, False, stage))
            self.assertEqual(signal("Could you call me now?", True, stage), "call_hint")
            self.assertEqual(
                signal("Please do not call me back.", True, stage), "optout"
            )
            self.assertEqual(
                signal("I’ll call you at 3pm", False, stage), "call_commitment"
            )
        self.msg(1, "SMS", text="We booked a call for tomorrow.")
        self.assertEqual(self.b.hints["o"].kind, "call_commitment")
        self.msg(2)
        self.assertFalse(self.b.hints)

    def test_callback_after_request_clears_alert_but_not_later_question(self):
        self.msg(1, "SMS", "inbound", None, text="Can call me Now")
        self.msg(2, status="no-answer")
        self.assertTrue(self.b.hints)
        self.assertTrue(self.b.pending)
        self.msg(3)
        self.assertFalse(self.b.hints)
        self.assertFalse(self.b.pending)
        self.msg(4, "SMS", "inbound", None, text="How much does it cost?")
        self.b.finish()
        self.assertEqual(len(self.b.hits("waiting")), 1)
        self.assertEqual(len(self.b.hits("signals")), 0)

    def test_lead_source_on_sales_pipelines_only_and_raw_visibility(self):
        self.b.pipes.update(cheap="Cheap Leads PIPELINE", b2b="B2B")
        fields = [{"id": "f2Zf2ZWmA8gJ78Gru5EK", "fieldValueString": " Brochure "}]
        self.deal(id="a", cid="a", fields=fields, source=None)
        self.deal(id="b", cid="b", fields=fields, source="Google", pipeline_id="cheap")
        self.deal(id="hidden", cid="h", source="VERONA", fields=fields)
        self.deal(id="company", cid="f", pipeline_id="b2b", fields=fields, source="Trade")
        self.assertEqual(self.b.sources, {"web": 1, "Brochure": 2, "Trade": 1})
        self.assertNotIn("hidden", self.b.deals)
        self.assertEqual(self.b.deals["b"]["source"], "Brochure")
        self.assertEqual(self.b.deals["company"]["source"], "Trade")

    def test_missing_lead_source_never_guesses_from_system_or_utm(self):
        self.b.source = frozenset(["—"])
        self.b.fields.update(lead="lead_source", campaign="utm_source")
        self.deal(id="a", cid="a", fields=None, source="Google")
        self.deal(id="b", cid="b", fields=[
            {"id": "lead", "fieldValueString": "  -  "},
            {"id": "campaign", "fieldValueString": "Meta"},
        ])
        self.deal(id="q", cid="q", fields=[{"id": "lead", "fieldValueString": "Quiz"}])
        self.assertEqual(self.b.sources["—"], 2)
        self.assertEqual(self.b.sources["Quiz"], 1)
        self.assertEqual(set(self.b.deals), {"o", "a", "b"})
        self.assertIsNone(self.b.deals["b"]["source"])

    def test_grouped_filters_and_first_unique_contact_bucket(self):
        self.b.source = frozenset(["web", "second"])
        self.b.fields["lead"] = "lead_source"
        self.deal(id="included", cid="c2", source=None,
                  fields=[{"id": "lead", "fieldValueString": "second"}])
        self.deal(id="excluded", cid="c3", source="web",
                  fields=[{"id": "lead", "fieldValueString": "unselected"}])
        self.assertEqual(set(self.b.deals), {"o", "included"})
        self.msg(1, author="outside")
        self.msg(62, author="a")
        self.msg(124, author="b")
        self.b.finish()
        group = ["a", "b"]
        summary = self.b.summary(group)
        self.assertEqual(summary["totals"]["calls"], 2)
        self.assertEqual(summary["totals"]["reached"], 1)
        self.assertEqual(sum(row["metrics"]["reached"] for row in summary["team"]), 2)
        self.assertEqual(summary["hours"][1]["reached"], 1)
        self.assertEqual(summary["hours"][2]["reached"], 0)
        self.assertEqual(
            page_of(self.b, "reached", group, 1, "", "2026-12-01T01")["total"], 1
        )
        self.assertEqual(
            page_of(self.b, "reached", group, 1, "", "2026-12-01T02")["total"], 0
        )

    def test_internal_mail_is_not_a_client_message(self):
        for i, recipients in enumerate(
            [
                ["inside@wallpanels.com"],
                ["outside@example.org", "inside@wallpanels.com"],
            ]
        ):
            m = project(
                dict(
                    id=str(i),
                    contactId="c",
                    direction="outbound",
                    conversationId="t",
                    userId="a",
                    messageType="TYPE_EMAIL",
                    to=recipients,
                    source="app",
                    body="Testing",
                    dateAdded=START.isoformat(),
                ),
                mail=True,
            )
            self.b.message((*m[:3], START, *m[4:12]))
        self.b.finish()
        self.assertEqual(len(self.b.hits("internal")), 1)
        self.assertEqual(len(self.b.hits("messages")), 1)

    def test_real_answer_not_automated(self):
        self.msg(1, "SMS", "inbound", None, text="My budget is $500")
        self.msg(2, "SMS", source="workflow")
        self.msg(3, "SMS", status="failed")
        self.msg(5, "SMS", text="Which wall?")
        self.msg(7, "SMS", "inbound", None, text="STOP")
        self.b.finish()
        self.assertEqual(self.b.summary()["totals"]["median"], 240)
        self.assertEqual(len(self.b.hits("automated")), 1)
        self.assertEqual(len(self.b.hits("messages", "agent")), 1)
        self.assertEqual(self.b.hits("signals")[0].kind, "optout")
        self.assertFalse(self.b.hits("waiting"))
        self.assertEqual(topic("Do you have pricing?"), "price")

    def test_stages_and_status_are_separate(self):
        self.deal(id="loss", status="lost", status_at=START.isoformat())
        self.deal(id="excluded", source="Verona", cid="x")
        self.b.finish()
        self.assertEqual(len(self.b.hits("lost")), 1)
        self.assertEqual(len(self.b.hits("leads")), 2)
        self.assertFalse(self.b.hits("qualified"))

    def test_cheap_design_sale_and_unknown_stage(self):
        self.b.preview=True
        self.b.pipes["cheap"] = "Cheap Leads PIPELINE"
        self.b.stage_names["sold"] = "DESIGN SOLD (Cheap Lead)"
        self.deal(id="other",cid="q",pipeline_id="cheap",stage_id="sold",stage_at=START.isoformat())
        self.deal(id="blank",cid="z",stage_id=None)
        self.b.finish()
        self.assertEqual(len(self.b.hits("design")),1)
        self.assertEqual(len(self.b.hits("cards")),3)

    def test_meeting_outcomes_do_not_require_a_creation_date(self):
        self.deal(id="second", cid="c")
        for index, status in enumerate([" Showed ", "NO-SHOW", "no_show", "No Show"]):
            self.b.bookings[str(index)] = dict(
                id=str(index), contactId="c", opportunityId="second", title="Zoom consultation",
                startTime=START.isoformat(), assignedUserId="host", appointmentStatus=status,
            )
        self.b.finish()
        self.assertEqual(len(self.b.hits("scheduled", "host")), 4)
        self.assertEqual(len(self.b.hits("noshow", "host")), 3)
        self.assertEqual([h.oid for h in self.b.hits("attended", "host")], ["second"])
        self.assertFalse(self.b.hits("booked"))
        self.assertFalse(self.b.hits("signals"))
        rows = {v["id"]: v for v in marketing(self.b)["rows"]}
        self.assertEqual((rows["second"]["held"], rows["second"]["booked"]), (1, 0))

    def test_calendar_accepts_dated_updates_and_preserves_creation(self):
        import json
        import sqlite3
        from contextlib import closing
        from app.services.sales.report_sync import calendar_batch
        with closing(sqlite3.connect(":memory:")) as db:
            db.execute("create table info(kind, id, body, primary key(kind,id))")
            event = dict(id="meeting", contactId="c", dateAdded=START.isoformat(),
                         createdBy={"userId": "original"}, appointmentStatus="confirmed")
            calendar_batch(db, [], [event])
            update = dict(id="meeting", contactId="c", dateUpdated=END.isoformat(),
                          createdBy={"userId": "editor"}, appointmentStatus="attended")
            calendar_batch(db, [], [update, dict(event, dateUpdated=START.isoformat())])
            row = json.loads(db.execute("select body from info").fetchone()[0])
            self.assertEqual(row["appointmentStatus"], "attended")
            self.assertEqual(row["creator"]["userId"], "original")
            self.assertEqual(row["dateAdded"], event["dateAdded"])

    def test_booking_does_not_hide_stop(self):
        self.b.preview=True
        self.msg(1,"SMS","inbound",text="STOP")
        self.b.bookings["a"]=dict(id="a",contactId="c",title="Zoom consultation",
            creator={"userId":"booker"}, assignedUserId="host",
            dateAdded=(START+timedelta(minutes=3)).isoformat(),
            startTime=(END-timedelta(hours=4)).isoformat(),appointmentStatus="showed")
        self.b.finish()
        self.assertEqual(self.b.hits("signals")[0].kind,"optout")

    def test_booker_not_host(self):
        self.b.bookings["a"] = dict(
            id="a",
            contactId="c",
            title="Zoom consultation",
            creator={"userId": "booker"},
            assignedUserId="host",
            dateAdded=START.isoformat(),
            startTime=(END - timedelta(hours=4)).isoformat(),
            appointmentStatus="showed",
        )
        self.msg(
            4,
            "ACTIVITY_APPOINTMENT",
            activity={"type": "appointment_created", "data": {"id": "a"}},
        )
        self.b.finish()
        self.assertEqual(len(self.b.hits("booked", "booker")), 1)
        self.assertEqual(len(self.b.hits("attended", "host")), 1)
        self.assertEqual(self.b.hits("signals")[0].kind, "meeting_hint")

    def test_marketing_fields_and_sale_evidence(self):
        self.b.fields.update({k: k for k in (
            "utm_source", "utm_campaign", "utm_content", "design_budget",
            "project_total_amount", "budget_range", "budget",
        )})
        self.b.reasons["r"] = "Timing"
        self.deal(id="sale", cid="s", status="lost", reason="r", status_at=START.isoformat(),
                  fields=[{"id": k, "fieldValueString": v} for k, v in {
                      "utm_source": "Meta", "utm_campaign": "Campaign", "utm_content": "Reel",
                      "budget_range": "34000", "design_budget": "$1,230.01",
                      "project_total_amount": "TBD",
                  }.items()])
        for step in ("qualified", "project", "design", "deposit"):
            self.b.transition("sale", step, START, None, "history")
        self.b.transition("sale", "design", START + timedelta(hours=2), None, "history")
        self.deal(id="hidden", cid="r", source="Verona")
        self.b.finish()
        rows = {x["id"]: x for x in marketing(self.b)["rows"]}
        self.assertEqual(set(rows), {"sale", "o"})
        row = rows["sale"]
        self.assertEqual(row["events"], ["leads", "qualified", "design", "project", "lost"])
        self.assertEqual(row["missing"], ["source", "budget", "project"])
        self.assertEqual([row[k] for k in ("source", "utm", "campaign", "content", "reason")],
                         [None, "Meta", "Campaign", "Reel", "Timing"])
        self.assertEqual(row["design"], 123001)
        self.assertIsNone(row["project"])
        self.assertEqual(rows["o"]["missing"], [])
        for bad in ("1,20", "20-50k", "1000 + 500", "NaN", "0", None):
            self.assertIsNone(cents(bad))

    def test_marketing_meetings_use_distinct_dates_outcomes_and_visible_deals(self):
        self.deal(id="x", cid="dup")
        self.deal(id="y", cid="dup")
        for i, status in enumerate(("showed", "no_show", "confirmed", "cancelled", "rescheduled",
                                    "deleted", "confirmed", "confirmed", "showed", "showed")):
            self.b.bookings[str(i)] = dict(
                id=str(i), contactId="dup" if i in (8, 9) else "c",
                opportunityId="x" if i == 9 else None, appointmentStatus=status,
                title="Phone call" if i == 6 else "Zoom consultation",
                dateAdded=(START - timedelta(days=int(i == 0))).isoformat(),
                startTime=(END if i == 7 else START).isoformat(),
            )
        self.b.finish()
        with patch("app.services.sales.report_marketing.now", return_value=END):
            report = marketing(self.b)
        rows = {x["id"]: x for x in report["rows"]}
        self.assertEqual(report["ambiguous"], 1)
        self.assertEqual(rows["x"]["held"], 1)
        self.assertEqual(rows["y"]["held"], 0)
        self.assertEqual(rows["o"]["booked"], 5)
        self.assertEqual(rows["o"]["held"], 1)
        self.assertEqual(rows["o"]["pending"], [START.isoformat()])
        self.assertEqual(rows["o"]["missing"], ["meeting"])

    def test_marketing_does_not_credit_current_sale_to_prior_period(self):
        self.b.stage_names["sold"] = "DESIGN SOLD"
        self.deal(id="later", cid="z", stage_id="sold", stage_at=END.isoformat())
        self.b.finish()
        row = next(r for r in marketing(self.b)["rows"] if r["id"] == "later")
        self.assertEqual(row["events"], ["leads"])

    def test_forms_and_evidence(self):
        for keys in FORMS:
            self.assertEqual(missing(dict.fromkeys(keys, "filled")), [])
        self.assertTrue(missing(dict.fromkeys(FORMS[0][:4] + FORMS[1][4:], "filled")))
        self.assertFalse(signal("Could we schedule a meeting?", True, "NEW LEAD"))
        self.assertEqual(
            signal("We received your deposit", False, "NEW LEAD"), "payment_hint"
        )


class Archive(IsolatedAsyncioTestCase):
    async def test_lost_reasons_read_only_and_location_scoped(self):
        client = AsyncMock()
        client.get.return_value = {"lostReasons": [
            {"_id": "a", "name": "Budget"},
            {"id": "b", "name": "Other", "locationId": "elsewhere"},
        ], "total": 3}
        with patch("app.services.sales.report_sync.loc", return_value="local"):
            state, delay, apply = await fetch(client, "lost_reasons", {}, END)
        client.get.assert_awaited_once_with(
            "/opportunities/lost-reason", {"locationId": "local", "limit": 100, "skip": 0}
        )
        self.assertEqual(state, {"skip": 2})
        import sqlite3
        with sqlite3.connect(":memory:") as db:
            db.execute("create table info(kind, id, body)")
            apply(db)
            self.assertEqual(db.execute("select id from info").fetchall(), [("a",)])
        db.close()

    async def test_manual_refresh_reads_mirror_and_coalesces_bursts(self):
        day = START.date()
        with (
            patch.object(report_data, "load", side_effect=["first", "next"]) as loader,
            patch.object(report_data, "_snapshot", None),
            patch.object(report_data, "_expiry", None),
            patch.object(report_data, "time") as clock,
        ):
            clock.monotonic.return_value = 100
            args = (None, day, day, "", ())
            self.assertEqual(await report_data.snapshot(*args, preview=True), "first")
            clock.monotonic.return_value = 103
            self.assertEqual(await report_data.snapshot(*args, preview=True), "first")
            self.assertEqual(await report_data.snapshot(*args, preview=True, refresh=True), "next")
            self.assertEqual(await report_data.snapshot(*args, preview=True, refresh=True), "next")
            self.assertEqual(loader.await_count, 2)
            report_data._expiry.cancel()

    async def test_recruitment_is_derived_from_grants_and_isolated_in_cache(self):
        uid = uuid.uuid4()
        day = START.date()
        with (
            patch.object(settings, "ACCESS_MANAGER_USER_ID", uid),
            patch.object(report_data, "load", side_effect=["limited", "full", "limited"]) as loader,
            patch.object(report_data, "_snapshot", None),
            patch.object(report_data, "_expiry", None),
            patch("app.api.v1.crm_reports.now", return_value=END),
        ):
            limited = SimpleNamespace(id=uuid.uuid4(), is_active=True, page_access=["crm_reports"])
            granted = SimpleNamespace(
                id=uuid.uuid4(), is_active=True,
                page_access=["crm_reports", "hr_workspace", "hr_preview_recruitment"],
            )
            account = SimpleNamespace(id=uid, is_active=True)
            for user, expected in [
                (limited, "limited"), (granted, "full"), (account, "full"), (limited, "limited")
            ]:
                result = await report(day, day, "Recruiting", [], db=None, user=user)
                self.assertEqual(result, expected)
            self.assertEqual(
                [c.kwargs["recruitment"] for c in loader.await_args_list], [False, True, False]
            )
            report_data._expiry.cancel()

    async def test_cached_report_checks_for_messages_deals_and_stage_moves_and_coalesces_followers(self):
        db = SimpleNamespace(scalar=AsyncMock(return_value=1))
        day = START.date()
        with (
            patch.object(report_data, "load", side_effect=[Ledger(START, START + timedelta(seconds=1)), "next"]) as loader,
            patch.object(report_data, "_snapshot", None),
            patch.object(report_data, "_expiry", None),
            patch.object(report_data, "now", return_value=START + timedelta(minutes=4)),
            patch.object(report_data, "time") as clock,
        ):
            args = (db, day, day, "", ())
            clock.monotonic.return_value = 100
            await report_data.snapshot(*args, preview=True)
            clock.monotonic.return_value = 105
            self.assertEqual(await report_data.snapshot(*args, preview=True), "next")
            self.assertEqual(await report_data.snapshot(*args, preview=True), "next")
            self.assertEqual(loader.await_count, 2)
            db.scalar.assert_awaited_once()
            probe, params = db.scalar.await_args.args
            for kind in ("messages", "conversations", "opportunities", "stage_events"):
                self.assertIn(f"'{kind}'", str(probe))
            self.assertEqual(params["start"], START + timedelta(seconds=1))
            self.assertEqual(params["end"], START + timedelta(minutes=4))
            report_data._expiry.cancel()

    def test_volume_guards_leave_headroom_for_live_calendars(self):
        mib = 1024**2
        disk = SimpleNamespace(total=1024 * mib, free=300 * mib)
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(settings, "STORAGE_PATH", tmp),
            patch(
                "app.services.sales.report_archive.shutil.disk_usage", return_value=disk
            ),
        ):
            self.assertTrue(space_available(bulk=True))
            disk.free = 230 * mib
            self.assertFalse(space_available(bulk=True))
            self.assertTrue(space_available())
            disk.free = 210 * mib
            self.assertFalse(space_available())
            disk.total = 16 * 1024 * mib
            disk.free = 1024 * mib
            self.assertFalse(space_available())

    async def test_replay_filter_and_disk_guard(self):
        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(settings, "STORAGE_PATH", tmp),
        ):
            m = dict(
                id="a",
                contactId="c",
                conversationId="t",
                messageType="TYPE_SMS",
                source="workflow",
                direction="outbound",
                body="Private copy",
                dateAdded=START.isoformat(),
            )
            c = SimpleNamespace(
                get=AsyncMock(return_value={"messages": [m, m], "total": 3})
            )
            result = await fetch(c, "archive_channels", {}, END)
            store_page("archive_channels", *result)
            self.assertEqual(progress("archive_channels")[0]["shortfall"], 1)
            with archive(True) as db:
                save_events(db, [project(m)])
            with archive() as db:
                data = list(events(db, START, END))
                self.assertEqual(len(data), 1)
                self.assertEqual(data[0][10], "")
            self.assertEqual(path().stat().st_mode & 0o777, 0o600)
            with patch(
                "app.services.sales.report_archive.space_available", return_value=False
            ):
                with self.assertRaises(OSError):
                    store_page("archive_channels", {}, 1)
                self.assertEqual(progress("archive_channels")[0]["shortfall"], 1)

    async def test_finished_call_replaces_provisional_without_duplication(self):
        from app.services.sales.report_data import assemble

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(settings, "STORAGE_PATH", tmp),
            patch("app.services.sales.report_data.now", return_value=END),
        ):
            m = dict(
                id="answered",
                contactId="c",
                conversationId="thread",
                userId="author",
                messageType="TYPE_CALL",
                direction="outbound",
                dateAdded=START.isoformat(),
                meta={"call": {"duration": 39, "status": "completed"}},
                source="app",
            )
            c = SimpleNamespace(get=AsyncMock(return_value={"messages": [m]}))
            result = await fetch(c, "recent_channels", {}, END)
            store_page("recent_channels", *result)
            live = [
                (
                    "answered",
                    "c",
                    "thread",
                    START,
                    "TYPE_CALL",
                    "outbound",
                    "author",
                    "app",
                    "ringing",
                    None,
                    "",
                    None,
                )
            ]
            b = Ledger(START, END)
            b.meta = {"errors": [], "complete": False}
            assemble(b, [], [], [], live)
            self.assertEqual(len(b.hits("calls")), 1)
            self.assertEqual(b.hits("reached")[0].seconds, 39)

    async def test_export_settles_pending_sms_and_preserves_newer_delivery(self):
        from app.services.sales.report_data import assemble

        with (
            tempfile.TemporaryDirectory() as tmp,
            patch.object(settings, "STORAGE_PATH", tmp),
            patch("app.services.sales.report_data.now", return_value=END),
        ):
            pairs = [
                ("a", "pending", "delivered"),
                ("b", "sending", "delivered"),
                ("c", "sent", "undelivered"),
                ("d", "delivered", "pending"),
                ("e", "queued", "pending"),
            ]
            messages = [
                dict(
                    id=key,
                    contactId=key,
                    conversationId=key,
                    userId="rep",
                    messageType="TYPE_SMS",
                    direction="outbound",
                    source="app",
                    dateAdded=START.isoformat(),
                    status=final,
                )
                for key, _, final in pairs
            ]
            client = SimpleNamespace(get=AsyncMock(return_value={"messages": messages}))
            store_page(
                "recent_channels", *await fetch(client, "recent_channels", {}, END)
            )
            live = [
                (
                    key,
                    key,
                    key,
                    START,
                    "TYPE_SMS",
                    "outbound",
                    "rep",
                    "app",
                    status,
                    None,
                    "",
                    None,
                )
                for key, status, _ in pairs
            ]
            b = Ledger(START, END)
            b.meta = {"errors": [], "complete": False}
            assemble(b, [], [], [], live)
            self.assertCountEqual([h.cid for h in b.hits("messages")], ["a", "b", "d"])
            self.assertCountEqual([h.cid for h in b.hits("unverified")], ["c", "e"])

    async def test_stalled_pagination(self):
        c = SimpleNamespace(
            get=AsyncMock(return_value={"messages": [{}], "nextCursor": "same"})
        )
        with self.assertRaises(ValueError):
            await fetch(c, "archive_email", {"cursor": "same"}, END)
