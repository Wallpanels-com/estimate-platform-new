"""Exercise the real Alembic tables and HTTP permission boundary, not a copy of the SQL."""

import sys
from datetime import datetime, timedelta
from pathlib import Path
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parent))
from test_corporate import ReleaseCase
from app.models.hr import Candidate, Vacancy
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

    async def test_private_scope_and_ranges(self):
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
            result["totals"], dict(new=3, processed=2, waiting=1, sent=1, replied=2, interviews=1)
        )
        self.assertEqual(
            result["daily"],
            [
                dict(key="2025-03-30", new=1, processed=1, waiting=0, sent=1, replied=1, interviews=0),
                dict(key="2025-03-31", new=2, processed=1, waiting=1, sent=1, replied=2, interviews=1),
            ],
        )
        for field in ("sources", "stages", "vacancies"):
            for metric, total in result["totals"].items():
                self.assertEqual(sum(bucket[metric] for bucket in result[field]), total)
        self.assertNotIn("same@example.test", str(result))
        self.assertNotIn("Private", str(result))
        self.assertEqual({v["id"] for v in result["jobs"]}, {self.a, self.b})
        self.assertEqual(set(result["channels"]), {"target", "workua", "djinni"})

    async def test_filter_intersection_and_older_reply(self):
        await self.seed()
        self.assertEqual(
            (await self.report(vacancy=self.a, channel="target"))["totals"],
            dict(new=2, processed=1, waiting=1, sent=1, replied=1, interviews=1),
        )
        self.assertEqual(
            (await self.report(vacancy=self.b, channel="djinni"))["totals"],
            dict(new=0, processed=0, waiting=0, sent=0, replied=1, interviews=0),
        )
        self.assertFalse(any((await self.report(vacancy=self.a, channel="djinni"))["totals"].values()))
        self.assertEqual(
            (await self.report(vacancy=self.b))["totals"],
            dict(new=1, processed=1, waiting=0, sent=0, replied=1, interviews=0),
        )

    async def test_fall_back_hidden_and_current_handling(self):
        # Both local 03:10 hours occur on Sunday 26 October. The following midnight
        # is outside the selection. Candidates handled since Sunday are processed
        # today, although that later message must not be counted on Sunday itself.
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
            sunday["totals"], dict(new=2, processed=1, waiting=1, sent=0, replied=0, interviews=0)
        )
        monday = await self.report(start="2025-10-27", end="2025-10-27")
        self.assertEqual(
            monday["totals"], dict(new=0, processed=0, waiting=0, sent=1, replied=0, interviews=0)
        )
