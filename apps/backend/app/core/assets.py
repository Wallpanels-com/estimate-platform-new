"""Serve compressed build artifacts with representation-specific ETags."""
from fastapi.staticfiles import StaticFiles
from starlette.datastructures import Headers
from starlette.exceptions import HTTPException


def accepts_gzip(header):
    for item in header.lower().split(','):
        coding, _, params = item.strip().partition(';')
        if coding.strip() == 'gzip':
            if not params:
                return True
            key, _, value = params.strip().partition('=')
            try:
                return key.strip() == 'q' and 0 < float(value) <= 1
            except ValueError:
                return False
    return False


class BuildAssets(StaticFiles):
    async def get_response(self, path, scope):
        if not path.endswith(('.js', '.mjs', '.css', '.wasm')):
            return await super().get_response(path, scope)
        headers = Headers(scope=scope)
        if 'range' not in headers and accepts_gzip(headers.get('accept-encoding', '')):
            try:
                response = await super().get_response(path + '.gz', scope)
            except HTTPException as error:
                if error.status_code != 404:
                    raise
            else:
                response.headers['Content-Encoding'] = 'gzip'
                response.headers['Content-Type'] = 'application/wasm' if path.endswith('.wasm') else ('text/javascript' if path.endswith(('.js', '.mjs')) else 'text/css') + '; charset=utf-8'
                response.headers.add_vary_header('Accept-Encoding')
                return response
        response = await super().get_response(path, scope)
        response.headers.add_vary_header('Accept-Encoding')
        return response
