"""A connector may update only inaccessible recruitment tabs, never the originals."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused')
os.environ.setdefault('SECRET_KEY', 'unit-tests-only')
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.api.deps import get_current_user
from app.api.v1 import hr_preview_seed as api
from app.services.hr_preview import get_section
from app.services.hr_preview_refresh import (atomic_json, complete_groups, pending_groups,
                                             publish_automatic, refresh_private, request_check)
from app.services.hr_preview_seed import SeedError, rebuild_snapshot
from app.services.hr_preview_sources import SOURCE_ALLOWLIST, EMPLOYEES_ID, VACATIONS_ID

SID = next(i for i in SOURCE_ALLOWLIST if i not in {EMPLOYEES_ID, VACATIONS_ID})


class PrivateReadingTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'snapshot.json'
        self.clock = datetime.now(timezone.utc)
        stamp = (self.clock - timedelta(days=2)).isoformat()
        sources = [{'id': ident, 'title': title, 'last_success_at': stamp, 'updated_at': stamp, 'state': 'ready',
                    'tabs': [{'title': 'Data', 'sheet_id': 0, 'rows': 10, 'columns': 5, 'values': []}]}
                   for ident, title in SOURCE_ALLOWLIST.items()]
        self.raw = {'schema_version': 1, 'captured_at': stamp, 'sources': sources}
        source = next(s for s in sources if s['id'] == SID)
        source.update(state='stale', error='http_401')
        source['tabs'][0]['values'] = [['Name', 'Phone'], ['Old', '11111111']]
        self.body = {'read_at': self.clock.isoformat(), 'sources': [{'id': SID, 'updated_at': stamp, 'tabs': [
            {'title': 'Data', 'sheet_id': 0, 'values': [['Name', 'Phone'], ['New', '11111111']]}]}]}
        atomic_json(self.path.parent / 'raw.json', self.raw)
        atomic_json(self.path, rebuild_snapshot(self.raw))

    def source(self, clock):
        return next(s for s in get_section(self.path, 'overview', now=clock)['sources'] if s['id'] == SID)

    def test_manual_read_keeps_real_date_without_daily_failure(self):
        self.assertEqual(self.source(self.clock)['error_code'], 'access')
        refresh_private(self.path, self.body)
        self.assertEqual(self.source(self.clock)['sync_mode'], 'manual')
        self.assertEqual(self.source(self.clock)['state'], 'ready')
        pending = deepcopy(self.raw)
        pending['sources'][-1]['last_success_at'] = self.clock.isoformat()
        published = publish_automatic(self.path.parent, self.raw, pending, rebuild_snapshot)
        self.assertEqual(published['sources'][-1]['last_success_at'], self.clock.isoformat())
        self.assertEqual(get_section(self.path, 'recruitment')['rows'][0]['name'], 'New')
        later = self.source(self.clock + timedelta(days=2))
        self.assertEqual(later['state'], 'ready')
        self.assertIsNone(later['error_code'])
        self.assertEqual(later['last_success_at'], self.source(self.clock)['last_success_at'])
        self.assertEqual(later['sync_mode'], 'manual')
        with self.assertRaises(SeedError):
            refresh_private(self.path, self.body)

    def test_no_data_loss_on_invalid_inputs(self):
        original = self.path.read_bytes()
        for change in ({'id': EMPLOYEES_ID}, {'id': VACATIONS_ID}, {'id': 'unlisted'},
                       {'id': list(SOURCE_ALLOWLIST)[1]}, {'tabs': []}, {'state': 'ready'},
                       {'updated_at': (self.clock - timedelta(days=3)).isoformat()}):
            body = deepcopy(self.body)
            body['sources'][0].update(change)
            with self.assertRaises(ValueError):
                refresh_private(self.path, body)
        for change in ({'sheet_id': 42}, {'title': 'Fake'}, {'values': []}, {'values': [['Name', 'Phone']]},
                       {'values': [['Name', 'Phone'], [42, {}]]}, {'links': {}}):
            body = deepcopy(self.body)
            body['sources'][0]['tabs'][0].update(change)
            with self.assertRaises(ValueError):
                refresh_private(self.path, body)
        self.assertEqual(self.path.read_bytes(), original)
        self.assertEqual(json.loads((self.path.parent / 'raw.json').read_text()), self.raw)

    def test_owner_only_when_private_sync_enabled(self):
        user = SimpleNamespace(id=uuid4(), is_active=True, deleted_at=None)
        app = FastAPI()
        app.include_router(api.router, prefix='/api/v1')
        app.dependency_overrides[get_current_user] = lambda: user
        client = TestClient(app)
        route = '/api/v1/operations/hr-preview-connector'
        with (patch.object(api.settings, 'HR_PREVIEW_SYNC_ENABLED', True),
              patch.object(api.settings, 'HR_PREVIEW_TEAM_ENABLED', False),
              patch.object(api.settings, 'HR_PREVIEW_SNAPSHOT_PATH', str(self.path)),
              patch.object(api.settings, 'ACCESS_MANAGER_USER_ID', user.id)):
            with patch.object(api.settings, 'HR_PREVIEW_TEAM_ENABLED', True):
                self.assertEqual(client.post(route, json=self.body).status_code, 404)
            with patch.object(user, 'id', uuid4()):
                self.assertEqual(client.post(route, json=self.body).status_code, 403)
                self.assertEqual(client.post('/api/v1/operations/hr-preview-check', json={'section':'leave'}).status_code, 403)
            check_route = '/api/v1/operations/hr-preview-check'
            self.assertEqual(client.post(check_route, json={'section':'../leave'}).status_code, 422)
            self.assertEqual(client.post(check_route, json={'section':'leave', 'checkOnly': 'true'}).status_code, 422)
            poll = client.post(check_route, json={'section':'leave', 'checkOnly': True})
            self.assertFalse(poll.json()['running'])
            self.assertTrue(client.post(check_route, json={'section':'leave'}).json()['running'])
            with patch.object(api, 'CONNECTOR_LIMIT', 5):
                self.assertEqual(client.post(route, json=self.body).status_code, 413)
            response = client.post(route, json=self.body)
            self.assertEqual(response.status_code, 200)
            self.assertFalse(response.json()['source_writes'])
            self.assertNotIn('New', response.text)
            self.assertEqual(client.post(route, json=self.body).status_code, 409)

    def test_check_coalesces_overlapping_views_and_followup_does_not_reschedule(self):
        directory = self.path.parent
        request_check(self.path, 'documents')
        request_check(self.path, 'employees')
        request_check(self.path, 'recruitment', True)
        self.assertEqual(pending_groups(directory, False), {'employees'})
        complete_groups(directory, {'employees'})
        self.assertFalse(request_check(self.path, 'employees')['running'])
        request_check(self.path, 'overview')
        self.assertEqual(pending_groups(directory, False), {'leave', 'recruitment'})
        self.assertTrue(request_check(self.path, 'leave', True)['running'])
        self.assertFalse(request_check(self.path, 'compensation')['running'])

    def test_lightweight_version_tracks_content_status_and_private_reads_not_repeated_public_checks(self):
        directory = self.path.parent
        publish_automatic(directory, self.raw, self.raw, rebuild_snapshot)
        before = request_check(self.path, 'recruitment', True)
        refresh_private(self.path, self.body)
        advertised = request_check(self.path, 'recruitment', True)
        self.assertNotEqual(advertised['version'], before['version'])
        self.assertEqual(advertised['version'], get_section(self.path, 'recruitment')['version'])
        current = json.loads((directory / 'raw.json').read_text())
        newer = deepcopy(current)
        public = next(s for s in newer['sources'] if s['id'] not in {SID, EMPLOYEES_ID, VACATIONS_ID})
        public.update(checked_at=self.clock.isoformat(), last_success_at=self.clock.isoformat())
        publish_automatic(directory, current, newer, rebuild_snapshot)
        fresh = request_check(self.path, 'recruitment', True)
        self.assertNotEqual(fresh['version'], advertised['version'])  # Old source is now fresh.
        again = deepcopy(newer)
        updated = next(s for s in again['sources'] if s['id'] == public['id'])
        updated.update(checked_at=(self.clock + timedelta(seconds=30)).isoformat(),
                       last_success_at=(self.clock + timedelta(seconds=30)).isoformat())
        publish_automatic(directory, newer, again, rebuild_snapshot)
        reread = request_check(self.path, 'recruitment', True)
        self.assertEqual(reread['version'], fresh['version'])
        self.assertNotEqual(reread['checked_at'], fresh['checked_at'])
        self.assertEqual(reread['readings'][public['id']], updated['last_success_at'])
        self.assertNotIn(EMPLOYEES_ID, reread['readings'])
