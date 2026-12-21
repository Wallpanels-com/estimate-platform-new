"""Exercise the real Alembic tables and HTTP permission boundary, not a copy of the SQL."""

import sys
from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_corporate import ReleaseCase
from app.models.hr import PRACTICE_VACANCY, Candidate, Vacancy
from app.models.user import User
from app.models.governance import AuditEvent
from app.models.recruitment import Outgoing, Incoming
from app.models.interview import Interview


def utc(value):
    return datetime.fromisoformat(value + "Z")


class HRReportTests(ReleaseCase):
    period = {"start": "2025-03-30", "end": "2025-03-31"}

    async def report(self, **query):
        return await self.call("hr/reports", params=self.period | query)

    async def test_vacancy_picker_uses_recruitment_order(self):
        from app.models.hr import HiddenVacancy
        async with self.sessions.begin() as db:
            hidden = uuid4()
            db.add_all([
                Vacancy(name="PM 2026", listed_at=utc("2025-04-01T12:00:00")),
                Vacancy(name="Interior Architect", listed_at=utc("2025-04-03T12:00:00")),
                Vacancy(name="A legacy vacancy"),
                Vacancy(id=hidden, name="Muted", listed_at=utc("2025-04-04T12:00:00")),
                Vacancy(name="Archive", archived=True),
            ])
            await db.flush()
            db.add(HiddenVacancy(user_id=self.owner, vacancy_id=hidden))
        jobs = (await self.report())["jobs"]
        self.assertEqual([j["name"] for j in jobs], [
            "Interior Architect", "PM 2026", "A legacy vacancy", "Muted", "Archive"])
        self.assertTrue(jobs[-2]["muted"])
        self.assertTrue(all(j["count"] == 0 for j in jobs))

    async def test_practice_is_excluded_from_hiring_metrics(self):
        await self.seed()
        before = await self.report()
        async with self.sessions.begin() as db:
            db.add(Vacancy(id=PRACTICE_VACANCY, name="Practice", archived=True))
            await db.flush()
            db.add(Candidate(
                vacancy_id=PRACTICE_VACANCY, name="Practice", hidden=True,
                source="interview-practice", fingerprint=uuid4().hex,
                created_at=utc("2025-03-30T12:00:00"),
            ))
        after = await self.report()
        for field in ("totals", "daily", "jobs", "channels"):
            self.assertEqual(after[field], before[field], field)

    async def test_release_scope_and_ranges(self):
        await self.call("hr/reports", params=self.period, account=self.other)
        async with self.sessions.begin() as db:
            (await db.get(User, self.other)).page_access = ["hr_workspace", "hr_preview_overview", "hr"]
        await self.call("hr/reports/cards", account=self.other, code=403)
        await self.call("hr/reports/cards", {"stages": ["review"]}, account=self.other, code=403)
        await self.call("hr/reports", params=self.period, account=self.other, code=403)
        for start, end in [
            ("2025-01-02", "2025-01-01"),
            ("2024-01-01", "2025-01-01"),
            ("2199-12-01", "2199-12-03"),
        ]:
            await self.call("hr/reports", params=dict(start=start, end=end), code=422)
        result = await self.report(start="2024-01-01", end="2024-12-31")
        self.assertEqual(len(result["daily"]), 366)
        self.assertFalse(any(result["totals"].values()))
        self.assertEqual(result["daily"][59]["key"], "2024-02-29")

    async def test_multi_filters_intersect_and_do_not_double_count(self):
        await self.seed()
        r = await self.report(vacancy=[self.a, self.b], channel=["target", "workua"], stage=["new", "interview"])
        self.assertEqual(r["totals"]["new"], 3)
        r = await self.report(vacancy=[self.a, self.b], channel=["workua"], stage=["new"])
        self.assertEqual(r["totals"]["new"], 0)

    async def seed(self):
        # Kyiv jumps from UTC+2 to UTC+3 on March 30. Two local dates span just 47 hours.
        lo = utc("2025-03-29T22:00:00")
        prior = lo - timedelta(seconds=1)
        tomorrow = utc("2025-03-30T21:00:00")
        last = utc("2025-03-31T20:59:59")
        after = last + timedelta(seconds=1)
        async with self.sessions.begin() as db:
            a, b = uuid4(), uuid4()
            self.a, self.b = str(a), str(b)
            db.add_all([Vacancy(id=a, name="Design"), Vacancy(id=b, name="Development", archived=True)])
            await db.flush()

            def add(job, channel, stamp, status="new"):
                id = uuid4()
                db.add(
                    Candidate(
                        id=id,
                        vacancy_id=job,
                        name="Test",
                        email="same@example.test",
                        channel=channel,
                        status=status,
                        created_at=stamp,
                        fingerprint=id.hex,
                    )
                )
                return id

            sent = add(a, "target", lo)
            waiting = add(a, "target", tomorrow)
            handled = add(b, "workua", last, "interview")
            db.add(AuditEvent(entity="hr_candidates", entity_id=str(handled), actor_name="Test",
                action="create", created_at=last, changes={"status":{"before":None,"after":"interview"}}))
            older = add(b, "djinni", prior)
            add(b, "target", after)
            await db.flush()

            def outgoing(candidate, stamp, state="sent"):
                db.add(
                    Outgoing(
                        candidate_id=candidate,
                        digest=uuid4().hex,
                        created_at=stamp,
                        recipient="synthetic@example.test",
                        subject="Subject",
                        body="Body",
                        actor="Tester",
                        state=state,
                    )
                )

            def reply(candidate, stamp):
                db.add(
                    Incoming(
                        id=uuid4().hex,
                        candidate_id=candidate,
                        sender="synthetic@example.test",
                        subject="Answer",
                        body="Private",
                        files=[],
                        created_at=stamp,
                    )
                )

            for stamp in (lo, lo + timedelta(hours=2), tomorrow):
                outgoing(sent, stamp)
                reply(sent, stamp + timedelta(seconds=1))
            outgoing(waiting, last, "failed")
            outgoing(waiting, last, "sending")
            outgoing(handled, after)
            reply(older, last)
            reply(handled, after)
            reply(waiting, prior)
            db.add_all(
                [
                    Interview(candidate_id=sent, questions=[], answers=[], revision=1, completed_at=last),
                    Interview(candidate_id=older, questions=[], answers=[], revision=1, completed_at=prior),
                    Interview(candidate_id=handled, questions=[], answers=[], revision=1, opened_at=last),
                ]
            )

    async def test_legacy_answers_need_a_full_set_and_a_timestamp(self):
        async with self.sessions.begin() as db:
            job = Vacancy(name="Legacy")
            db.add(job)
            await db.flush()
            for count in (1, 2):
                person = Candidate(vacancy_id=job.id, name="Test", fingerprint=uuid4().hex)
                db.add(person)
                await db.flush()
                db.add(Interview(candidate_id=person.id, questions=["1","2"], revision=1,
                         answers=[{"at":"2025-03-30T01:00:00+00:00"}] * count))
        self.assertEqual((await self.report())["totals"]["interviews"], 1)

    async def test_distinct_per_day_and_period(self):
        await self.seed()
        result = await self.report()
        self.assertEqual(
            result["totals"], {"status:new": 2, "status:interview": 1} | dict(new=3, processed=2, waiting=1, sent=1, replied=2, interviews=1)
        )
        self.assertEqual(
            result["daily"],
            [
                {"status:new": 1} | dict(key="2025-03-30", new=1, processed=1, waiting=0, sent=1, replied=1, interviews=0),
                {"status:new": 1, "status:interview": 1} | dict(key="2025-03-31", new=2, processed=2, waiting=1, sent=1, replied=2, interviews=1),
            ],
        )
        for field in ("sources", "vacancies"):
            for metric, total in result["totals"].items():
                self.assertEqual(sum(bucket.get(metric, 0) for bucket in result[field]), total)
        self.assertNotIn("same@example.test", str(result))
        self.assertNotIn("Private", str(result))
        self.assertEqual({v["id"] for v in result["jobs"]}, {self.a, self.b})
        self.assertEqual(set(result["channels"]), {"target", "workua", "djinni"})

    async def test_filter_intersection_and_older_reply(self):
        await self.seed()
        self.assertEqual(
            (await self.report(vacancy=self.a, channel="target"))["totals"],
            {"status:new": 2} | dict(new=2, processed=1, waiting=1, sent=1, replied=1, interviews=1),
        )
        self.assertEqual(
            (await self.report(vacancy=self.b, channel="djinni"))["totals"],
            dict(new=0, processed=0, waiting=0, sent=0, replied=1, interviews=0),
        )
        self.assertFalse(any((await self.report(vacancy=self.a, channel="djinni"))["totals"].values()))
        self.assertEqual(
            (await self.report(vacancy=self.b))["totals"],
            {"status:interview": 1} | dict(new=1, processed=1, waiting=0, sent=0, replied=1, interviews=0),
        )

    async def test_fall_back_hidden_and_event_handling(self):
        # Both local 03:10 hours occur on Sunday 26 October. The following midnight
        # is outside the selection. Monday processing must not change Sunday.
        async with self.sessions.begin() as db:
            job = uuid4()
            db.add(Vacancy(id=job, name="PM"))
            await db.flush()
            first, second = uuid4(), uuid4()
            for ident, stamp in [(first, "2025-10-26T00:10:00"), (second, "2025-10-26T01:10:00")]:
                db.add(
                    Candidate(
                        id=ident,
                        name="Synthetic",
                        vacancy_id=job,
                        channel="manual",
                        status="sheet",
                        created_at=utc(stamp),
                        fingerprint=ident.hex,
                        hidden=True,
                    )
                )
            await db.flush()
            db.add(
                Outgoing(
                    candidate_id=first,
                    digest=uuid4().hex,
                    created_at=utc("2025-10-26T22:00:00"),
                    recipient="synthetic@example.test",
                    subject="Subject",
                    body="Body",
                    actor="Tester",
                    state="sent",
                )
            )
        sunday = await self.report(start="2025-10-26", end="2025-10-26")
        self.assertEqual(
            sunday["totals"], {"status:sheet": 2} | dict(new=2, processed=0, waiting=2, sent=0, replied=0, interviews=0)
        )
        monday = await self.report(start="2025-10-27", end="2025-10-27")
        self.assertEqual(
            monday["totals"], dict(new=0, processed=1, waiting=0, sent=1, replied=0, interviews=0)
        )

    async def test_saved_cards_are_personal_and_validated(self):
        path = "hr/reports/cards"
        self.assertEqual(await self.call(path), [])
        await self.call(path, {"stages":["review", "review", "interview"]})
        self.assertEqual(await self.call(path), ["review", "interview"])
        self.assertEqual(await self.call(path, account=self.other), [])
        await self.call(path, {"stages":["invalid"]}, code=422)
        self.assertEqual(await self.call(path), ["review", "interview"])
        await self.call(path, {"stages":["interview"]})
        self.assertEqual(await self.call(path), ["interview"])
        self.assertEqual(await self.call(path, {"stages":[]}), [])

    async def test_december_screening_uses_kyiv_change_date_not_arrival(self):
        async with self.sessions.begin() as db:
            job = Vacancy(name="Test")
            db.add(job)
            await db.flush()
            ident = uuid4()
            db.add(Candidate(id=ident, vacancy_id=job.id, name="Test", fingerprint=ident.hex,
                             status="offer", created_at=utc("2025-12-15T11:18:00")))
            def log(stamp, **changes):
                db.add(AuditEvent(entity="hr_candidates", entity_id=str(ident), actor_name="Test",
                    action="update", created_at=utc(stamp),
                    changes={k:dict(before=a, after=b) for k,(a,b) in changes.items()}))
            log("2025-12-16T22:00:00", status=("new","screening"))
            log("2025-12-17T10:00:00", notes=("a","b"))
            log("2025-12-17T10:01:00", extra_statuses=([],["review"]))
            log("2025-12-17T10:02:00", extra_statuses=(["review"],[]))
            log("2025-12-17T10:03:00", extra_statuses=([],["review"]))
            log("2025-12-18T09:00:00", status=("screening","offer"), extra_statuses=(["review"],[]))
        r = await self.report(start="2025-12-15", end="2025-12-18")
        for metric, expected in {"status:screening":[0,0,1,0],"status:review":[0,0,1,0],
                                 "new":[1,0,0,0],"processed":[0,0,1,1],"status:offer":[0,0,0,1]}.items():
            self.assertEqual([d.get(metric,0) for d in r["daily"]], expected)
            self.assertEqual(r["totals"][metric],1)
        early = await self.report(start="2025-12-15",end="2025-12-15",stage="screening")
        self.assertFalse(any(early["totals"].values()))
        exact = await self.report(start="2025-12-17",end="2025-12-17",stage="screening")
        self.assertEqual(exact["totals"]["new"],0)
        self.assertEqual(exact["totals"]["status:screening"],1)
        self.assertEqual(exact["stages"],[dict(key="screening",transitions=1)])

    async def test_undated_legacy_status_is_never_backdated(self):
        async with self.sessions.begin() as db:
            job = Vacancy(name="Imported")
            db.add(job)
            await db.flush()
            ident = uuid4()
            db.add(Candidate(id=ident, vacancy_id=job.id, name="Legacy", fingerprint=ident.hex,
                             status="offer", created_at=utc("2025-12-15T11:18:00")))
            db.add(AuditEvent(entity="hr_candidates", entity_id=str(ident), actor_name="Test",
                action="update", created_at=utc("2025-12-18T10:00:00"),
                changes={"status":{"before":"screening", "after":"offer"}}))
        report = await self.report(start="2025-12-15", end="2025-12-18")
        self.assertNotIn("status:screening", report["totals"])
        self.assertEqual(report["daily"][-1]["status:offer"], 1)

    async def test_board_counts_are_personal_versioned_and_separate(self):
        await self.seed()
        before = await self.report()
        path = "hr/reports/reviews"
        entry = dict(day=self.period["start"], vacancy_id=self.a, source=" WORK.ua ", quantity=20)
        self.assertEqual(await self.call(path, entry), {"version": 1})
        self.assertEqual(await self.call(path, entry | {"source": "workua"}), {"version": 1})
        await self.call(path, entry | {"quantity": 22}, code=409)
        await self.call(path, entry | {"quantity": 22, "version": 1}, account=self.other, code=409)
        await self.call(path, entry | {"quantity": 22, "version": 1})
        await self.call(path, entry | {"quantity": 25, "version": 1}, code=409)
        await self.call(path, entry | {"quantity": 6}, account=self.other)
        await self.call(path, entry | {"source": " City    Jobs ", "vacancy_id": self.b})
        result = await self.report()
        for metric in ("totals", "daily", "jobs", "channels", "sources", "vacancies", "stages"):
            self.assertEqual(before[metric], result[metric])
        self.assertEqual(result["reviews"], [
            dict(source="Work.ua", quantity=28), dict(source="City Jobs", quantity=20)
        ])
        self.assertEqual((await self.report(vacancy=self.a))["reviews"], result["reviews"][:1])
        self.assertEqual((await self.report(start=self.period["end"]))["reviews"], [])
        board = "hr/reports/boards"
        params = dict(day=entry["day"], vacancy=self.a)
        self.assertEqual(await self.call(board, params=params), [dict(source="Work.ua", quantity=22, version=2)])
        self.assertEqual(await self.call(board, params=params, account=self.other),
                         [dict(source="Work.ua", quantity=6, version=1)])
        self.assertEqual(await self.call(board, params=dict(day=self.period["end"], vacancy=self.b)),
                         [dict(source="City Jobs", quantity=None, version=None)])
        rows = (await self.call(path, params=self.period | {"vacancy": self.a}))["items"]
        self.assertEqual({r["mine"]: r["quantity"] for r in rows}, {True: 22, False: 6})
        self.assertTrue(all(r["author"] == "Test Person" for r in rows))
        await self.call(path, entry | {"quantity": 0, "version": 2})
        self.assertEqual((await self.report(vacancy=self.a))["reviews"][0]["quantity"], 6)
        for invalid in (dict(day="2199-12-01"), dict(source="   "), dict(quantity=-1),
                        dict(quantity=0), dict(quantity=1.3), dict(author_id=str(self.other))):
            await self.call(path, entry | invalid, code=422)
        await self.call(path, entry | {"vacancy_id": str(PRACTICE_VACANCY)}, code=404)
        async with self.sessions.begin() as db:
            (await db.get(User, self.other)).page_access = ["hr_workspace", "hr_preview_overview", "hr"]
        await self.call(board, params=params, account=self.other, code=403)
        await self.call(path, params=self.period, account=self.other, code=403)
        await self.call(path, entry, account=self.other, code=403)

    async def test_rejection_is_in_processed_and_overlaps_other_actions(self):
        async with self.sessions.begin() as db:
            job = Vacancy(name="PM")
            db.add(job)
            await db.flush()
            ident = uuid4()
            db.add(Candidate(id=ident, vacancy_id=job.id, name="Test", fingerprint=ident.hex,
                             status="rejected", created_at=utc("2025-03-30T11:00:00")))
            await db.flush()
            db.add(Outgoing(candidate_id=ident, digest=uuid4().hex, recipient="test@example.test",
                            actor="HR", subject="Update", body="Test", state="sent",
                            created_at=utc("2025-03-31T08:00:00")))
            db.add(AuditEvent(entity="hr_candidates", entity_id=str(ident), actor_name="HR",
                              action="update", created_at=utc("2025-03-31T08:10:00"),
                              changes={"status": {"before": "new", "after": "rejected"}}))
            db.add(Interview(candidate_id=ident, questions=["Test"], answers=[{"at": "2025-03-30T12:00:00Z"}],
                             revision=2, completed_at=utc("2025-03-31T07:00:00")))
        report = await self.report()
        for key in ("status:rejected", "interviews", "processed", "sent"):
            self.assertEqual(report["totals"][key], 1)
            self.assertEqual([row.get(key, 0) for row in report["daily"]], [0, 1])
        self.assertEqual(report["totals"]["waiting"], 0)
