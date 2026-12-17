"""Read-only register, real projection and a simulated Google OAuth/Sheets server."""
from copy import deepcopy
from datetime import datetime, timezone, timedelta
import json
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx
from fastapi import HTTPException

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'apps/backend'), str(ROOT)]
os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused')
os.environ.setdefault('SECRET_KEY', 'isolated-tests')
from app.services import hr_roster_google as roster
from app.services.hr_preview import get_section
from app.api.v1.hr_preview import section_response
from scripts import hr_preview_sync as worker


def register():
    return {'id': roster.EMPLOYEES_ID, 'title': 'Employees', 'state': 'stale', 'error': 'http_401',
            'last_success_at': '2026-01-01T00:00:00+00:00',
            'tabs': [{'title': 'Main', 'sheet_id': 0, 'read': True,
                      'values': [['Name', 'Status', 'Date'], ['Before', 'Active']]}]}


def google_rows():
    return [{'properties': {'title': 'Main', 'sheetId': 0}, 'data': [{'rowData': [
        {'values': [{'formattedValue': x} for x in ('Name', 'Status', 'Date')]},
        {'values': [{'formattedValue': 'After', 'hyperlink': 'https://example.test'},
                    {'formattedValue': 'Active'},
                    {'effectiveFormat': {'numberFormat': {'type': 'DATE'}},
                     'effectiveValue': {'numberValue': 45292}}]}]}]}]


class RosterTest(IsolatedAsyncioTestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.enterContext(patch.dict(os.environ, STORAGE_PATH=temp.name))
        self.path = Path(temp.name) / 'snapshot.json'
        self.actor = SimpleNamespace(id=uuid4(), is_active=True, deleted_at=None, token_version=1,
                                     email='MARIANA', studio_pilot=True, page_access=['hr_workspace', 'hr_preview_employees'])
        self.db = SimpleNamespace(get=AsyncMock(return_value=self.actor))
        self.enterContext(patch.multiple(roster.settings, STORAGE_PATH=temp.name, HR_PREVIEW_SYNC_ENABLED=True,
                                         HR_GOOGLE_CLIENT_ID='fixture', HR_GOOGLE_CLIENT_SECRET='unused'))
        self.enterContext(patch.object(roster.google, '_client', lambda: httpx.AsyncClient(
            transport=httpx.MockTransport(self.google))))
        self.user = roster.google.SENDER
        self.denied = False

    def google(self, req):
        url = str(req.url).split('?')[0]
        if url == roster.google.TOKEN:
            self.assertEqual(req.method, 'POST')
            return httpx.Response(200, json={'access_token':'access', 'scope':roster.SCOPE,
                                             'refresh_token':'private-fixture'})
        self.assertEqual(req.method, 'GET')
        self.assertEqual(req.headers['Authorization'], 'Bearer access')
        if url == roster.google.INFO:
            return httpx.Response(200, json={'email_verified':True, 'email':self.user})
        self.assertEqual(url, roster.ENDPOINT)
        if self.denied:
            return httpx.Response(403)
        return httpx.Response(200, json={'spreadsheetId':roster.EMPLOYEES_ID, 'sheets':google_rows()})

    def begin(self):
        params = parse_qs(urlsplit(roster.start(self.actor)).query)
        self.assertEqual(params['scope'][0].split(), ['openid', 'email', roster.SCOPE])
        self.assertEqual(params['login_hint'], ['hr@wallpanels.com'])
        self.assertEqual(params['code_challenge_method'], ['S256'])
        return params['state'][0]

    async def test_google_login_is_bound_to_operator_and_single_use(self):
        state = self.begin()
        self.assertEqual(await roster.finish(self.db, state+'bad', 'ok'), 'expired')
        self.assertEqual(await roster.finish(self.db, state, 'ok'), 'connected')
        self.assertEqual(await roster.finish(self.db, state, 'ok'), 'expired')
        grant = roster.private('grant')
        self.assertEqual(grant.stat().st_mode & 0o777, 0o600)
        original = grant.read_bytes()
        self.assertNotIn(b'private-fixture', original)
        self.user = 'other@example.test'
        self.assertEqual(await roster.finish(self.db, self.begin(), 'ok'), 'wrong')
        self.user = roster.google.SENDER
        self.denied = True
        self.assertEqual(await roster.finish(self.db, self.begin(), 'ok'), 'access')
        self.assertEqual(original, grant.read_bytes())

    async def test_permission_revocation_and_different_portal_login(self):
        state = self.begin()
        self.actor.page_access = []
        self.assertEqual(await roster.finish(self.db, state, 'ok'), 'expired')
        self.actor._portal_profile = {'login':'other', 'pages':['hr_workspace', 'hr_preview_employees']}
        with self.assertRaises(HTTPException) as denied:
            roster.start(self.actor)
        self.assertEqual(denied.exception.status_code, 403)
        self.actor._portal_profile.update(login=roster.google.SENDER, sub='test', version='1')
        self.assertFalse(roster.operator(self.actor))
        self.actor._portal_profile.update(login='mariana')
        self.assertFalse(roster.operator(self.actor))

    async def test_actual_worker_publishes_success_then_preserves_snapshot_on_denial(self):
        self.assertEqual(await roster.finish(self.db, self.begin(), 'ok'), 'connected')
        raw = {'sources':[register()], 'captured_at':worker.now()}
        self.assertFalse(worker.select_sources(raw, {'employees'}))
        self.assertEqual(worker.select_sources(raw, {'employees'}, roster=True), [roster.EMPLOYEES_ID])
        directory = self.path.parent
        worker.atomic_json(directory / 'raw.json', raw)
        def run():
            worker.pending_groups(directory, True, {'employees'})
            worker.run_group(directory, {'employees'}, True, None)
            return get_section(self.path, 'employees')
        data = run()
        self.assertEqual(data['rows'][0]['name'], 'After')
        self.assertEqual(data['rows'][0]['start_date'], '2024-01-01')
        self.assertTrue(roster.status(self.path, data['sources'])['fresh'])
        self.assertNotIn('roster_sync', json.loads(section_response(self.path, 'employees', False).body))
        self.assertTrue(json.loads(section_response(self.path, 'employees', False, show_sync=True).body)['roster_sync']['fresh'])
        self.denied = True
        with patch.object(worker, 'CHECK_TTL', 0):
            failed = run()
        self.assertEqual(data['rows'], failed['rows'])
        status = roster.status(self.path, failed['sources'])
        self.assertFalse(status['fresh'])
        self.assertEqual(status['reason'], 'access')
        self.assertEqual(status['last'], data['sources'][0]['last_success_at'])
        self.assertFalse((directory/'employees.pending').exists())

    async def test_readiness_probe_is_read_only(self):
        await roster.finish(self.db, self.begin(), 'ok')
        self.path.write_text('{}')
        with patch.object(roster, 'request_check') as check:
            report = roster.status(self.path, [], request_refresh=False)
        self.assertTrue(report['connected'])
        self.assertFalse(report['fresh'])
        check.assert_not_called()

    def test_no_false_success_from_old_read_or_check_ticket(self):
        now = datetime.now(timezone.utc)
        for dt in (now - timedelta(minutes=9), now + timedelta(minutes=1)):
            meta = dict(id=roster.EMPLOYEES_ID, state='ready', checked_at=now.isoformat(),
                        sync_mode='automatic', last_success_at=dt.isoformat())
            self.assertFalse(roster.status(self.path, [meta])['fresh'])

    def test_invalid_sheets_cannot_replace_register(self):
        before = register()
        for mutation in ('empty', 'columns', 'sheet', 'error'):
            tabs = google_rows()
            rows = tabs[0]['data'][0]['rowData']
            if mutation == 'empty':
                rows.pop()
            if mutation == 'columns':
                rows[0]['values'].reverse()
            if mutation == 'sheet':
                tabs[0]['properties']['sheetId'] = 2
            if mutation == 'error':
                rows[1]['values'][1]['effectiveValue'] = {'errorValue': {'type':'REF'}}
            with self.assertRaises(ValueError):
                worker.roster_source(before, tabs)
            self.assertEqual(before, register())
        other = deepcopy(before)
        other['id'] = worker.VACATIONS_ID
        with self.assertRaises(ValueError):
            worker.roster_source(other, google_rows())
