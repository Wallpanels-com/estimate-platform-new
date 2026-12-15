"""Read-only diagnostics for the visible pre-estimate imports, without a DB."""

import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace as Obj
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
from app.api.v1 import sales_preestimates as api
from app.core.config import settings

AT = datetime(2026, 12, 15, 18, tzinfo=timezone.utc)
LATER = AT + timedelta(minutes=5)


class QueueDiagnostics(IsolatedAsyncioTestCase):
    def setUp(self):
        self.enterContext(patch.multiple(
            settings, SALES_GHL_LOCATION_ID="shop", SALES_GHL_TOKEN="test",
            SALES_PREESTIMATE_ENABLED=True, SALES_SYNC_ENABLED=True,
            SALES_PREESTIMATE_START_AT="2026-12-01T00:00:00Z",
            ACCESS_MANAGER_USER_ID=uuid.uuid4(), SALES_PREESTIMATE_GROQ_API_KEY="test",
            SALES_GROQ_API_KEY="",
        ))

    def test_independent_from_sales_reviews(self):
        self.assertEqual(api.automation_state(AT), "enabled")
        for key, value, expected in (
            ("SALES_PREESTIMATE_ENABLED", False, "disabled"),
            ("SALES_SYNC_ENABLED", False, "sync_paused"),
            ("SALES_PREESTIMATE_START_AT", "", "missing_start"),
            ("SALES_PREESTIMATE_START_AT", "2027-01-01T00:00:00Z", "scheduled"),
            ("SALES_PREESTIMATE_GROQ_API_KEY", "", "provider"),
        ):
            with self.subTest(key=key), patch.object(settings, key, value):
                self.assertEqual(api.automation_state(AT), expected)

    def test_wait_reason_and_effective_next_attempt(self):
        row = Obj(status="queued", payload={}, contact_id="cx", client_name=None)
        job = Obj(next_run=LATER, attempts=0, provider_until=LATER, provider_error="Groq HTTP 429")
        def state():
            return api.pending_state(row, job, "enabled", AT)
        self.assertEqual(state(), {"reason": "limited", "next_run": LATER})
        job.provider_error = "Daily AI token budget reached."
        self.assertEqual(state()["reason"], "budget")
        job.provider_until = LATER + timedelta(minutes=1)
        self.assertEqual(state()["reason"], "scheduled")
        job.attempts = 1
        self.assertEqual(state()["reason"], "retry")
        row.payload = {"error": "Waiting for CRM client name."}
        self.assertEqual(state()["reason"], "name")
        row.client_name = "Client"
        self.assertEqual(state()["reason"], "retry")
        row.client_name = None
        row.contact_id = None
        self.assertEqual(state()["reason"], "contact")
        job.next_run = AT - timedelta(seconds=1)
        row.payload = {}
        self.assertEqual(state(), {"reason": "due", "next_run": None})
        self.assertEqual(api.pending_state(row, None, "enabled", AT)["reason"], "no_job")
        self.assertEqual(api.pending_state(row, job, "disabled", AT)["reason"], "paused")
        row.status = "ready"
        self.assertIsNone(state())

    async def test_single_bounded_job_lookup_for_visible_pending_rows_only(self):
        job = Obj(key="preestimate:pending")
        db = Obj(execute=AsyncMock(return_value=Obj(all=lambda: [job])))
        rows = [Obj(fingerprint="done", status="ready")]
        self.assertEqual(await api.page_jobs(db, rows), {})
        db.execute.assert_not_awaited()
        rows.extend([Obj(fingerprint="pending", status="queued"), Obj(fingerprint="failure", status="error")])
        self.assertEqual(await api.page_jobs(db, rows), {job.key: job})
        db.execute.assert_awaited_once()
        sql = str(db.execute.await_args.args[0].compile(compile_kwargs={"literal_binds": True}))
        self.assertIn("sales_jobs.location_id = 'shop'", sql)
        self.assertIn("sales_jobs.kind = 'preestimate'", sql)
        self.assertIn("sales_jobs.key IN ('preestimate:pending', 'preestimate:failure')", sql)
        self.assertNotIn("preestimate:done", sql)
        self.assertIn("sales_sync.location_id = sales_jobs.location_id", sql)
        self.assertIn("LIMIT 30", sql)

    def test_list_does_not_write_usage_files(self):
        with TemporaryDirectory() as directory, patch.object(settings, "STORAGE_PATH", directory):
            self.assertEqual(api.usage_status()["tokens"], 0)
            self.assertEqual(list(Path(directory).iterdir()), [])
