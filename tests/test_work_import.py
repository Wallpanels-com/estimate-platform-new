"""Offline tests, no connection to Work.ua or production."""
from hashlib import sha256
from io import BytesIO
import errno
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
os.environ.setdefault("DATABASE_URL", "postgresql+asyncpg://localhost/unused")
os.environ.setdefault("SECRET_KEY", "local-test")

from fastapi import HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from app.core.database import Base
from app.api.v1 import hr, work_import as wi
from app.services.hr_intake import fields_for, IntakeUpdate, update_custom
from app.models.hr import Vacancy, Candidate, CandidateAttachment, ImportBatch


def package(bad=False, provider="work", job="123"):
    rows = []
    out = BytesIO()
    with ZipFile(out, "w") as z:
        for i in (1, 2):
            body = ("SMM content creator with experience in strategy, analytics and video editing " + str(i)).encode()
            name = f"Test {i}.txt"
            z.writestr(name, body)
            rows.append(dict(file=name, sha256="0"*64 if i==2 and bad else sha256(body).hexdigest(),
                             response=str(i), applicant=str(i if provider=="djinni" else i*10), applied="2026-12-23", name=f"Example {i}",
                             email=f"test{i}@example.org", telegram_username=f"@example{i}",
                             original=body.decode(), custom={"field_format":"Remote"}))
        z.writestr("manifest.json", json.dumps(dict(vacancy="SMM", job=job, rows=rows, **({"provider":provider} if provider!="work" else {}))))
    return out.getvalue()


class WorkData(unittest.TestCase):
    def test_checksum_contacts(self):
        with self.assertRaises(ValueError):
            wi.unpack(package(True))
        m, _ = wi.unpack(package())
        self.assertEqual(m.rows[0].telegram_username, "example1")
        self.assertTrue(wi.contact_keys({"phone":"050 123 45 67"}) & wi.contact_keys({"phone":"+380501234567"}))

    def test_config(self):
        job = Vacancy(name="SMM")
        original = fields_for(job)
        self.assertNotIn("drawings", [f["key"] for f in original])
        self.assertIn("drawings", [f["key"] for f in fields_for(Vacancy(name="CAD"))])
        fields = [dict(f, hidden=True) if f["key"]=="field_pay" else f for f in original]
        config = IntakeUpdate(expected=original, fields=fields)
        job.intake_fields = config.stored(config.fields)
        before = {"field_pay":"old"}
        update_custom(job,before,{"field_format":"remote"})
        self.assertEqual(before["field_pay"],"old")
        with self.assertRaises(HTTPException):
            update_custom(job,before,{"field_pay":"new"})
        with self.assertRaises(ValueError):
            IntakeUpdate(expected=original, fields=original+[original[0]])


@unittest.skipUnless(importlib.util.find_spec("aiosqlite"), "optional isolated SQLite test driver")
class ImportFlow(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.engine = create_async_engine("sqlite+aiosqlite://")
        async with self.engine.begin() as c:
            await c.run_sync(lambda conn: Base.metadata.create_all(conn, tables=[
                m.__table__ for m in [Vacancy, Candidate, ImportBatch, CandidateAttachment]]))
        self.session = async_sessionmaker(self.engine, expire_on_commit=False)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.patch = patch.object(wi.settings, "STORAGE_PATH", self.tmp.name)
        self.patch.start()
        self.addCleanup(self.patch.stop)
        async with self.session.begin() as db:
            job = Vacancy(name="SMM")
            db.add(job)
        self.job = job.id

    async def asyncTearDown(self):
        await self.engine.dispose()

    async def send(self, data, confirm="", provider="work"):
        async with self.session() as db:
            return await wi.work_import(self.job, UploadFile(BytesIO(data)), confirm, db, SimpleNamespace(name="Recruiter"),provider)

    async def flow(self, data, n):
        preview = await self.send(data)
        self.assertEqual([e["status"] for e in preview["items"]], ["new"]*n)
        with self.assertRaises(HTTPException):
            await self.send(data, "stale")
        result = await self.send(data, preview["token"])
        self.assertEqual([e["status"] for e in result["items"]], ["added"]*n)
        again = await self.send(data)
        self.assertEqual([e["status"] for e in again["items"]], ["imported"]*n)
        async with self.session() as db:
            for model in (Candidate, CandidateAttachment):
                self.assertEqual(len(list(await db.scalars(select(model)))), n)
            for c in await db.scalars(select(Candidate)):
                self.assertTrue(c.cv_facts and c.answers.get("Исходная анкета"))
                self.assertEqual((c.status,c.channel), ("new","work"))
                self.assertTrue(hr.candidate_out(c, await db.get(Vacancy, self.job))["source"].startswith("https://www.work.ua/"))

    async def test_djinni_preview_confirm_isolation_and_contact_conflicts(self):
        data = package(provider="djinni")
        with self.assertRaises(HTTPException):
            await self.send(data)
        preview = await self.send(data, provider="djinni")
        self.assertEqual([i["status"] for i in preview["items"]], ["new"]*2)
        result = await self.send(data, preview["token"], "djinni")
        self.assertTrue(all(i["status"]=="added" for i in result["items"]))
        async with self.session() as db:
            self.assertIsNone((await db.get(Vacancy,self.job)).work_job_id)
            self.assertEqual(len(list(await db.scalars(select(CandidateAttachment)))),2)
            for c in await db.scalars(select(Candidate)):
                self.assertEqual(c.channel,"djinni")
                self.assertRegex(c.source, r"^https://djinni.co/home/inbox/[12]/$")
        replay = await self.send(data, provider="djinni")
        self.assertEqual([i["status"] for i in replay["items"]], ["imported"]*2)
        cross = await self.send(package())
        self.assertEqual([i["status"] for i in cross["items"]], ["conflict"]*2)
        with self.assertRaises(HTTPException):
            await self.send(package(provider="djinni",job="999"),provider="djinni")

    async def test_import(self):
        await self.flow(package(), 2)

    async def test_field_history(self):
        from app.services.hr_intake import labeled_answers
        from app.services.hr_ai import source_data
        from app.services.recruitment_export import candidate_workbook
        from openpyxl import load_workbook

        await self.flow(package(), 2)
        async with self.session.begin() as db:
            job = await db.get(Vacancy, self.job)
            before = fields_for(job)
            first = await db.scalar(select(Candidate))
            source = source_data(first, job)
            changes = [dict(f, hidden=True) if f["key"] == "field_format" else
                       dict(f, label="Ставка") if f["key"] == "field_pay" else f for f in before[::-1]]
            changes.append({"key": "field_hours", "label": "График"})
            body = IntakeUpdate(expected=before, fields=changes)
            await hr.change_intake(self.job, body, db, SimpleNamespace())
            self.assertEqual(hr.candidate_out(first, job)["intake_fields"], before)
            self.assertEqual(source_data(first, job), source)
            self.assertEqual(fields_for(job), changes)
            preserved = dict(first.answers)
            update_custom(job, preserved, {"field_format": "Office"}, first)
            self.assertEqual(labeled_answers(job, preserved, first)["Формат работы"], "Office")
            with self.assertRaises(HTTPException):
                update_custom(job, preserved, {"field_hours": "Day"}, first)
            with self.assertRaises(HTTPException):
                update_custom(job, {}, {"field_format": "Office"})
            with self.assertRaises(HTTPException):
                await hr.change_intake(self.job, body, db, SimpleNamespace())
            exported = candidate_workbook("SMM", [first], {}, intake_fields=changes)
            sheet = load_workbook(BytesIO(exported))["Анкеты"]
            self.assertIn("Формат работы", [c.value for c in sheet["C"]])
        # A later edit cannot relabel even previously hidden fields.
        async with self.session.begin() as db:
            job = await db.get(Vacancy, self.job)
            next_fields = [dict(f, label="Другой формат", hidden=False) if f["key"] == "field_format" else f for f in changes]
            await hr.change_intake(self.job, IntakeUpdate(expected=changes, fields=next_fields), db, SimpleNamespace())
            self.assertEqual(fields_for(job, await db.scalar(select(Candidate))), before)

    async def test_rollback(self):
        data = package()
        preview = await self.send(data)
        with patch.object(wi,"source",side_effect=wi.AIUnavailable("no text")):
            with self.assertRaises(HTTPException):
                await self.send(data,preview["token"])
        self.assertFalse(any((Path(self.tmp.name) / "hr-files").iterdir()))
        await self.flow(data, 2)

    async def test_insufficient_space_before_import(self):
        data = package()
        preview = await self.send(data)
        with patch.object(wi.shutil, "disk_usage", return_value=SimpleNamespace(free=0)):
            with self.assertRaises(HTTPException) as error:
                await self.send(data, preview["token"])
        self.assertEqual(error.exception.status_code, 507)
        self.assertFalse(any(Path(self.tmp.name).iterdir()))
        await self.flow(data, 2)

    async def test_space_runs_out_after_first_attachment(self):
        data = package()
        preview = await self.send(data)
        original = Path.open
        writes = 0

        def limited_open(path, mode="r", *args, **kwargs):
            nonlocal writes
            if mode == "xb":
                writes += 1
                if writes == 2:
                    raise OSError(errno.ENOSPC, "disk full")
            return original(path, mode, *args, **kwargs)

        with patch.object(Path, "open", limited_open):
            with self.assertRaises(HTTPException) as error:
                await self.send(data, preview["token"])
        self.assertEqual(error.exception.status_code, 507)
        self.assertFalse(any((Path(self.tmp.name) / "hr-files").iterdir()))
        await self.flow(data, 2)
