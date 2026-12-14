"""Exercise the production SPA handler without application/database startup."""
import ast
from pathlib import Path
import re
from types import SimpleNamespace
import tempfile
import unittest
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.testclient import TestClient


class FrontendEntryCacheTests(unittest.TestCase):
    def test_only_hashed_build_assets_get_immutable_policy(self):
        from fastapi import Request
        source = ast.parse(Path('apps/backend/app/main.py').read_text())
        parts = [n for n in source.body if
                 (isinstance(n, ast.Assign) and getattr(n.targets[0], 'id', '') == '_VERSIONED_ASSET')
                 or (isinstance(n, ast.AsyncFunctionDef) and n.name == 'frame_policy')]
        app = FastAPI()
        namespace = dict(app=app, Request=Request, re=re,
                         settings=SimpleNamespace(PORTAL_AUTH_ENABLED=False, PORTAL_EMBED_ENABLED=False))
        exec(compile(ast.Module(body=parts, type_ignores=[]), '<cache-policy>', 'exec'), namespace)
        @app.get('/{path:path}')
        async def serve(path: str):
            if 'missing' in path:
                raise HTTPException(404)
            return {}
        with TestClient(app) as client:
            for asset in ['index-7_Aa90-b.js', 'HRPreview-ZQwAX9g0.css', 'font-12345678.woff2']:
                self.assertIn('immutable', client.get('/assets/'+asset).headers['cache-control'])
            for path in ['/', '/assets/index.js', '/api/v1/index-7_Aa90-b.js', '/assets/missing-12345678.js', '/index.html']:
                self.assertNotIn('immutable', client.get(path).headers.get('cache-control',''))
            self.assertEqual(client.get('/api/v1/sales').headers['cache-control'], 'no-store')

    def test_routes_and_direct_html_revalidate_without_disabling_asset_cache(self):
        source = Path('apps/backend/app/main.py').read_text()
        handler = next(n for n in ast.walk(ast.parse(source)) if isinstance(n, ast.AsyncFunctionDef) and n.name == 'frontend')
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            (root / 'index.html').write_text('<html>current build</html>')
            (root / 'logo.svg').write_text('<svg/>')
            app = FastAPI()
            namespace = dict(app=app, frontend_dist=root, FileResponse=FileResponse, HTTPException=HTTPException)
            exec(compile(ast.Module(body=[handler], type_ignores=[]), '<spa-handler>', 'exec'), namespace)
            with TestClient(app) as client:
                for path in ['/', '/hr/staff', '/portal-embed?module=hr', '/index.html']:
                    response = client.get(path)
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.headers['cache-control'], 'no-cache')
                self.assertNotIn('cache-control', client.get('/logo.svg').headers)
                self.assertEqual(client.get('/api/not-found').status_code, 404)


if __name__ == '__main__':
    unittest.main()
