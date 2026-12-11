"""Initial local HR data provisioning; synthetic fixtures, no upstream or DB calls."""
import copy
import json
import os
import stat
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.services.hr_preview_seed import SeedError, provision_seed, rebuild_snapshot, rename_new_directory, validate_bundle
from app.services.hr_preview_sources import SOURCE_ALLOWLIST


def fixture():
    stamp = '2026-12-11T15:00:00+00:00'
    manifest = [{'id': sid, 'title': title, 'updated_at': stamp,
                 'tabs': [{'title': 'Main', 'sheet_id': 0, 'rows': 1000, 'columns': 30}]}
                for sid, title in SOURCE_ALLOWLIST.items()]
    sources = copy.deepcopy(manifest)
    for source in sources:
        source.update(state='ready', last_success_at=stamp, checked_at=stamp)
        source['tabs'][0].update(values=[], read=True, read_at=stamp)
    raw = {'schema_version': 1, 'captured_at': stamp, 'sources': sources}
    return {'manifest': manifest, 'raw': raw, 'snapshot': rebuild_snapshot(raw)}


class SeedServiceTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.path = self.root / 'hr-preview' / 'snapshot.json'

    def test_atomic_private_one_time_seed_rebuilds_instead_of_trusting_projection(self):
        bundle = fixture()
        bundle['snapshot']['sections']['employees']['summary'] = 'Forged upload projection'
        with patch('urllib.request.urlopen', side_effect=AssertionError('No network during seed')):
            result = provision_seed(self.path, bundle)
        self.assertEqual(result['sources'], 34)
        self.assertFalse(result['source_writes'])
        self.assertEqual(stat.S_IMODE(self.path.parent.stat().st_mode), 0o700)
        for file in self.path.parent.iterdir():
            self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o600)
        self.assertNotIn('Forged upload projection', self.path.read_text())
        original = self.path.read_bytes()
        with self.assertRaises(SeedError) as caught:
            provision_seed(self.path, bundle)
        self.assertEqual(caught.exception.status, 409)
        self.assertEqual(self.path.read_bytes(), original)

    def test_empty_existing_directory_and_symlink_are_never_replaced(self):
        self.path.parent.mkdir()
        with self.assertRaises(SeedError):
            provision_seed(self.path, fixture())
        self.path.parent.rmdir()
        self.path.parent.symlink_to(self.root / 'missing')
        with self.assertRaises(SeedError):
            provision_seed(self.path, fixture())
        self.assertTrue(self.path.parent.is_symlink())

    def test_atomic_rename_refuses_racing_empty_directory(self):
        source, target = self.root / 'source', self.root / 'target'
        source.mkdir()
        (source / 'marker').write_text('private')
        target.mkdir()
        with self.assertRaises(SeedError) as caught:
            rename_new_directory(source, target)
        self.assertEqual(caught.exception.status, 409)
        self.assertTrue((source / 'marker').exists())
        self.assertEqual(list(target.iterdir()), [])

    def test_invalid_bundle_never_creates_destination(self):
        mutations = [
            lambda b: b['raw']['sources'][0].update(id='unapproved'),
            lambda b: b['raw']['sources'][0].update(url='https://arbitrary.invalid'),
            lambda b: b['raw']['sources'].pop(),
            lambda b: b['raw']['sources'][0]['tabs'][0].update(title='Changed tab'),
            lambda b: b['raw']['sources'][0]['tabs'][0].update(values=[['x', {'object': 'invalid'}]]),
            lambda b: b['snapshot']['sections'].update(arbitrary={}),
            lambda b: b['snapshot']['sections']['employees']['rows'].append({'source_id': 'unapproved', 'name': 'x'}),
            lambda b: b['snapshot']['sections']['employees']['rows'].append({'source_id': next(iter(SOURCE_ALLOWLIST)), 'bank_account': 'secret'}),
        ]
        for mutate in mutations:
            with self.subTest(mutation=mutate):
                bundle = fixture()
                mutate(bundle)
                with self.assertRaises(SeedError):
                    provision_seed(self.path, bundle)
                self.assertFalse(self.path.parent.exists())
                self.assertEqual(list(self.root.iterdir()), [])

    def test_failed_atomic_commit_removes_staging_and_leaves_no_partial_data(self):
        with patch('app.services.hr_preview_seed.rename_new_directory', side_effect=SeedError(503, 'Unavailable')):
            with self.assertRaises(SeedError):
                provision_seed(self.path, fixture())
        self.assertEqual(list(self.root.iterdir()), [])


class SeedApiTests(unittest.TestCase):
    def setUp(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from app.api.v1 import hr_preview_seed as api
        self.api = api
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'private' / 'snapshot.json'
        self.owner = uuid.uuid4()
        self.user = SimpleNamespace(id=self.owner, is_active=True, deleted_at=None)
        for name, value in {'ACCESS_MANAGER_USER_ID': self.owner, 'HR_PREVIEW_SEED_ENABLED': True,
                            'HR_PREVIEW_SYNC_ENABLED': False, 'HR_PREVIEW_SNAPSHOT_PATH': str(self.path)}.items():
            patcher = patch.object(api.settings, name, value)
            patcher.start()
            self.addCleanup(patcher.stop)
        app = FastAPI()
        app.include_router(api.router, prefix='/api/v1')
        app.dependency_overrides[api.get_current_user] = lambda: self.user
        self.client = TestClient(app)
        self.url = '/api/v1/operations/hr-preview-seed'

    def test_owner_seed_and_repeat_conflict(self):
        result = self.client.post(self.url, json=fixture())
        self.assertEqual(result.status_code, 201, result.text)
        self.assertEqual(result.headers['cache-control'], 'private, no-store')
        self.assertEqual(self.client.post(self.url, json=fixture()).status_code, 409)
        self.assertEqual(self.client.get(self.url).status_code, 405)

    def test_denied_disabled_and_active_sync_before_parsing_or_writing(self):
        self.user.id = uuid.uuid4()
        self.assertEqual(self.client.post(self.url, content='bad').status_code, 403)
        self.user.id = self.owner
        self.user.deleted_at = 'deleted'
        self.assertEqual(self.client.post(self.url, content='bad').status_code, 403)
        self.user.deleted_at = None
        self.api.settings.HR_PREVIEW_SEED_ENABLED = False
        self.assertEqual(self.client.post(self.url, content='bad').status_code, 404)
        self.api.settings.HR_PREVIEW_SEED_ENABLED = True
        self.api.settings.HR_PREVIEW_SYNC_ENABLED = True
        self.assertEqual(self.client.post(self.url, content='bad').status_code, 409)
        self.assertFalse(self.path.parent.exists())

    def test_content_and_stream_bounds_and_invalid_json(self):
        self.assertEqual(self.client.post(self.url, content='{}').status_code, 415)
        for body in ('{"raw":{},"raw":{}}', '{"bad":NaN}', '{'):
            response = self.client.post(self.url, content=body, headers={'content-type': 'application/json'})
            self.assertEqual(response.status_code, 422)
        with patch.object(self.api, 'MAX_UPLOAD_BYTES', 10):
            response = self.client.post(self.url, content='{}', headers={'content-type': 'application/json', 'content-length': '11'})
            self.assertEqual(response.status_code, 413)
            response = self.client.post(self.url, content=iter([b'123456', b'789012']), headers={'content-type': 'application/json'})
            self.assertEqual(response.status_code, 413)
        self.assertFalse(self.path.parent.exists())


if __name__ == '__main__':
    unittest.main()
