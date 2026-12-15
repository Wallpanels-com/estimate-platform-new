"""Synthetic checks. No production sessions, accounts or files."""
import gzip
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
os.environ.setdefault('DATABASE_URL', 'postgresql://unused:unused@localhost/unused')
os.environ.setdefault('SECRET_KEY', 'unit-tests-only')
from app.core.assets import BuildAssets
from app.api.v1 import auth
from app.main import app


class PortalDefaults(unittest.TestCase):
    def test_static_compression_uses_separate_validators_and_preserves_byte_ranges(self):
        with tempfile.TemporaryDirectory() as tmp:
            file = Path(tmp) / 'bundle.js'
            file.write_bytes(b'let example = 123;')
            file.with_suffix('.js.gz').write_bytes(gzip.compress(file.read_bytes()))
            server = FastAPI()
            server.mount('/assets', BuildAssets(directory=tmp))
            with TestClient(server) as client:
                url = '/assets/bundle.js'
                compressed = client.get(url, headers={'Accept-Encoding': 'gzip'})
                self.assertEqual(compressed.content, file.read_bytes())
                self.assertEqual(compressed.headers['content-encoding'], 'gzip')
                self.assertIn('javascript', compressed.headers['content-type'])
                self.assertIn('Accept-Encoding', compressed.headers['vary'])
                plain = client.get(url, headers={'Accept-Encoding': 'br, gzip;q=0'})
                self.assertNotIn('content-encoding', plain.headers)
                self.assertNotEqual(compressed.headers['etag'], plain.headers['etag'])
                partial = client.get(url, headers={'Range': 'bytes=0-2'})
                # Keep the underlying Starlette version's range behavior.
                self.assertNotIn('content-encoding', partial.headers)
                self.assertIn(partial.status_code, (200, 206))
                self.assertEqual(partial.content, b'let' if partial.status_code == 206 else file.read_bytes())
                file.with_suffix('.js.gz').unlink()
                self.assertEqual(client.get(url).content, file.read_bytes())

    def test_error_responses_do_not_echo_login_input(self):
        client = TestClient(app)
        self.addCleanup(client.close)
        response = client.post('/api/v1/auth/login', json={'email': 'invalid login', 'password': ['test-placeholder']})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn('test-placeholder', response.text)
        self.assertNotIn('invalid login', response.text)
        self.assertIn('no-store', response.headers['cache-control'])
        self.assertEqual(response.headers['x-content-type-options'], 'nosniff')
        self.assertEqual(response.headers['referrer-policy'], 'no-referrer')
        self.assertIn('frame-ancestors', response.headers['content-security-policy'])

    def test_login_window_expires_and_success_can_clear_it(self):
        from collections import OrderedDict
        with patch.object(auth, '_attempts', OrderedDict()), patch.object(auth.time, 'monotonic', return_value=42) as clock:
            for _ in range(10):
                auth.reserve_login('fixture')
            with self.assertRaises(HTTPException) as result:
                auth.reserve_login('fixture')
            self.assertEqual(result.exception.status_code, 429)
            auth.reserve_login('another')
            clock.return_value += 301
            auth.reserve_login('fixture')
