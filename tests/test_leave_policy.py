"""Accrual, approval and reversal against disposable PostgreSQL schemas."""

import os
import sys
from datetime import date
from decimal import Decimal
from pathlib import Path
from unittest import IsolatedAsyncioTestCase, TestCase, skipUnless
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_employee_pilot as fixtures
from fastapi import HTTPException, Response
from app.api.v1 import employee_pilot as api
from app.models.user import User
from app.schemas.employee_pilot import Revoke
from app.services import employee_pilot as service, leave_policy as leave


class Accounting(TestCase):
    def setUp(self):
        self.p = leave.Policy(published=True, holidays=["2027-09-13"])
        self.t = leave.Terms(hired="2027-01-01", contract="fixed")
        self.plans = {2027: (self.p, self.t, [1, 1])}

    def apply(self, start, end, kind="annual", prior=(), half=False):
        item = dict(id="A", start_date=start, end_date=end, type=kind, status="pending", half_day=half)
        return leave.evaluate(item, self.plans, prior, date(2027, 4, 1), validate=True)

    def test_accrual(self):
        balance = lambda at: leave.balance(2027, self.p, self.t, [], date.fromisoformat(at))
        self.assertEqual(balance("2027-06-30")["annual"]["available"], 0)
        self.assertEqual(balance("2027-07-01")["annual"]["available"], Decimal("7.02"))
        self.assertEqual(balance("2027-12-31")["annual"]["available"], 14)
        self.assertEqual(self.apply("2027-07-01", "2027-07-09")["days"], 7)
        for span in [
            ("2027-06-30", "2027-06-30"),
            ("2027-07-01", "2027-07-12"),
            ("2027-09-11", "2027-09-13"),
        ]:
            with self.assertRaises(HTTPException):
                self.apply(*span)
        self.assertEqual(self.apply("2027-09-10", "2027-09-13")["return_to_work"], "2027-09-14")
        self.p.month_limit = Decimal(1)
        with self.assertRaises(HTTPException):
            self.apply("2027-09-10", "2027-09-14")
        self.assertIsNone(leave.balance(2027, leave.Policy(), self.t, [], date.today()))
        self.assertIsNone(leave.balance(2027, self.p, leave.Terms(), [], date.today()))

    def test_reservations_and_partial_days(self):
        prior = [
            dict(id="B", start_date="2027-07-05", end_date="2027-07-13", type="annual", status="approved")
        ]
        with self.assertRaises(HTTPException):
            self.apply("2027-07-01", "2027-07-01", prior=prior)
        with self.assertRaises(HTTPException):
            self.apply("2027-07-01", "2027-07-01", half=True)
        self.p.half_days = True
        self.assertEqual(self.apply("2027-07-01", "2027-07-01", half=True)["days"], 0.5)
        sick = self.apply("2027-07-01", "2027-07-08", "sick")
        self.assertEqual(len(sick["policy_notes"]), 2)
        self.assertFalse(sick["manager_required"])
        self.assertTrue(self.apply("2027-04-02", "2027-04-02", "unpaid")["exceptions"])

    def test_sick_excess_counts_only_days_in_this_request(self):
        prior = [
            dict(id="B", start_date="2027-07-01", end_date="2027-07-09", type="sick", status="approved")
        ]
        result = self.apply("2027-07-12", "2027-07-12", "sick", prior=prior)
        self.assertEqual(result["policy_notes"], ["2027 г. Без оплаты по этой заявке — 1 дн."])
        self.assertEqual(self.apply("2027-07-12", "2027-07-14", "sick")["policy_notes"], [])

    def test_notice_and_additional_approval(self):
        self.t.contract = "hourly"
        self.assertTrue(self.apply("2027-04-05", "2027-04-06")["exceptions"])
        self.assertFalse(self.apply("2027-04-06", "2027-04-07")["exceptions"])
        self.assertTrue(self.apply("2027-04-14", "2027-04-16")["exceptions"])
        self.assertFalse(self.apply("2027-04-15", "2027-04-21")["exceptions"])
        self.assertTrue(self.apply("2027-04-30", "2027-05-07")["exceptions"])
        self.assertFalse(self.apply("2027-05-03", "2027-05-14")["exceptions"])
        self.assertIn("отдельное согласование", self.apply("2027-05-03", "2027-05-17")["exceptions"][0])

    def test_year_boundary(self):
        self.t.contract = "hourly"
        with self.assertRaises(HTTPException):
            self.apply("2027-12-31", "2028-01-03")
        self.plans[2028] = (leave.Policy(published=True), self.t, [2, 1])
        result = self.apply("2027-12-31", "2028-01-03")
        self.assertEqual(result["work_dates"], ["2027-12-31", "2028-01-03"])
        self.assertEqual(result["return_to_work"], "2028-01-04")
        self.assertTrue(self.apply("2027-07-01", "2027-07-01", "sick")["policy_notes"])
        for y in [2027, 2028]:
            item = dict(
                start_date="2027-12-31", end_date="2028-01-03", type="annual", status="approved", **result
            )
            b = leave.balance(y, self.plans[y][0], self.t, [item], date(2027, 12, 31))
            self.assertEqual(b["annual"]["left"], 13)
            self.assertFalse(b["paid"])


@skipUnless(os.environ.get("TEST_EMPLOYEE_PILOT_DATABASE_URL"), "Local PostgreSQL required")
class LeaveFlow(IsolatedAsyncioTestCase):
    asyncSetUp = fixtures.EmployeePilotPostgresTests.asyncSetUp
    asyncTearDown = fixtures.EmployeePilotPostgresTests.asyncTearDown

    async def test_employee_limits_from_hr_and_scope(self):
        async with self.sessions.begin() as db:
            hr = await db.get(User, self.owner)
            worker = await db.get(User, self.other)
            hr.page_access = ["hr_workspace", "hr_preview_leave"]
            worker.page_access = ["employee_pilot", "employee_pilot_leave"]
            settings = leave.Update(
                year=2027, version=0, reason="Personal days", person=self.other,
                data={"contract": "hourly", "hired": "2026-01-01", "vacation": "18", "sick": "4"},
            )
            with self.assertRaises(HTTPException) as denied:
                await api.save_policy(settings, worker, db)
            self.assertEqual(denied.exception.status_code, 403)
            await api.save_policy(settings, hr, db)
            self.assertIsNone((await api.leave_account(Response(), 2027, worker, db))["balance"])
            with self.assertRaises(HTTPException) as conflict:
                await api.save_policy(settings, hr, db)
            self.assertEqual(conflict.exception.status_code, 409)
            await api.save_policy(
                leave.Update(year=2027, version=0, reason="Publish", data={"published": True}),
                hr, db,
            )
            with patch.object(leave, "today", return_value=date(2027, 7, 1)):
                profile = await api.leave_account(Response(), 2027, worker, db)
            self.assertEqual(profile["balance"]["annual"]["available"], 18)
            self.assertEqual(profile["balance"]["sick"]["total"], 4)
            self.assertFalse(profile["balance"]["paid"])
            self.assertEqual((await api.leave_team(Response(), 2027, hr, db))["history"][0]["author"], str(hr.id))
            worker.is_active = False
            with self.assertRaises(HTTPException) as inactive:
                await api.save_policy(settings.model_copy(update={"version": 1}), hr, db)
            self.assertEqual(inactive.exception.status_code, 404)

    async def test_approval_and_reversal(self):
        self.enterContext(patch.object(fixtures.access.settings, "ACCESS_MANAGER_USER_ID", self.owner))
        async with self.sessions.begin() as db:
            hr = await db.get(User, self.owner)
            worker = await db.get(User, self.other)
            hr.page_access = ["hr_workspace", "hr_preview_leave"]
            worker.page_access = [
                "employee_pilot",
                "employee_pilot_leave",
                "hr_workspace",
                "hr_preview_overview",
            ]
            update = leave.Update(
                year=2027,
                version=0,
                reason="Annual plan",
                data={"published": True, "holidays": ["2027-09-13"]},
            )
            with self.assertRaises(HTTPException):
                await api.save_policy(update, worker, db)
            with self.assertRaises(HTTPException):
                await api.leave_team(Response(), 2027, worker, db)
            await api.save_policy(update, hr, db)
            with self.assertRaises(HTTPException) as conflict:
                await api.save_policy(update, hr, db)
            self.assertEqual(conflict.exception.status_code, 409)
            await api.save_policy(
                leave.Update(
                    year=2027,
                    version=0,
                    reason="Contract",
                    person=self.owner,
                    data={"contract": "fixed", "hired": "2026-01-01"},
                ),
                hr,
                db,
            )
            created = await api.act(
                fixtures.command(
                    "request_create",
                    type="annual",
                    start_date="2027-09-10",
                    end_date="2027-09-14",
                    handover="Project to M.",
                ),
                Response(),
                hr,
                db,
            )
            item = created["requests"][0]
            self.assertEqual(item["days"], 2)
            self.assertEqual((await leave.profile(db, hr, 2027))["balance"]["annual"]["left"], 14)
        async with self.sessions.begin() as db:
            hr = await db.get(User, self.owner)
            cmd = fixtures.command("request_review", revision=1, request_id=item["id"], decision="approved")
            worker = await db.get(User, self.other)
            worker.page_access = ["hr_workspace","hr_preview_leave"]
            self.assertEqual(len((await api.team(Response(), worker, db))["requests"]),1)
            self.assertEqual(
                (await api.team(Response(), worker, db, pending_only=True))["pending_count"], 1
            )
            with self.assertRaises(HTTPException):
                await api.review(self.owner, cmd, worker, db)
            with self.assertRaises(HTTPException):
                await api.review(self.owner, cmd, hr, db)
            await api.review(
                self.owner,
                cmd.model_copy(update={"approval": "Confirmed by M.", "exception": True}),
                hr,
                db,
            )
        async with self.sessions.begin() as db:
            hr = await db.get(User, self.owner)
            await api.save_policy(
                leave.Update(year=2027, version=1, reason="Edited holidays", data={"published": True}),
                hr,
                db,
            )
            with patch.object(leave, "today", return_value=date(2027, 7, 1)):
                report = await api.leave_team(Response(), 2027, hr, db)
            self.assertEqual(len(report["history"]), 3)
            b = next(p for p in report["people"] if p["id"] == str(self.owner))["balance"]["annual"]
            self.assertEqual((b["left"], b["planned"]), (12, 2))
            await api.review(
                self.owner,
                Revoke(action="revoke", revision=2, request_id=item["id"], comment="Cancelled"),
                hr,
                db,
            )
            worker = await db.get(User, self.other)
            self.assertEqual(
                (await api.leave_account(Response(), 2027, hr, db))["balance"]["annual"]["left"], 14
            )
            self.assertEqual((await service.read_state(db, self.owner))["requests"][0]["status"], "revoked")
