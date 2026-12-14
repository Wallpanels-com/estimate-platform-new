#!/usr/bin/env python3
"""Publish bounded, authenticated Google Drive reads to the private Estimate HR pilot."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import ssl
import urllib.error
import urllib.request

import certifi

BASE = 'https://estimate-platform-production.up.railway.app'


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def read_private(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_mode & 0o077:
        raise ValueError('Private file required')
    return json.loads(path.read_text(encoding='utf-8'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--session', required=True, type=Path, help='Path to an existing private Estimate owner session')
    parser.add_argument('--readings', type=Path, help='Private connector JSON. Omit to list required spreadsheet IDs only.')
    args = parser.parse_args()
    session = read_private(args.session)
    if session['base'].rstrip('/') != BASE:
        raise ValueError('Session is for another host.')
    opener = urllib.request.build_opener(NoRedirect(), urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=certifi.where())))

    def api(route, data=None):
        headers = {'Authorization': 'Bearer ' + session['owner'], 'Content-Type': 'application/json'}
        request = urllib.request.Request(BASE + '/api/v1/' + route, data=data, headers=headers)
        with opener.open(request, timeout=45) as response:
            return json.load(response)

    def private():
        data = api('hr-preview/settings')
        return {s['id']: s for s in data['sources'] if s.get('sync_mode') == 'manual'}

    if args.readings is None:
        print(json.dumps(list(private())))
        return
    if args.readings.stat().st_size > 4 * 1024 * 1024:
        raise ValueError('Oversize connector input.')
    payload = read_private(args.readings)
    ids = {s['id'] for s in payload['sources']}
    if not ids or not ids <= private().keys():
        raise ValueError('Not a private connector source.')
    result = api('operations/hr-preview-connector', json.dumps(payload, ensure_ascii=False, allow_nan=False).encode())
    confirmed = private()
    stamp = datetime.fromisoformat(payload['read_at'])
    if (result['source_writes'] is not False or result['sources'] != len(ids)
            or any(confirmed[sid]['state'] != 'ready' or datetime.fromisoformat(confirmed[sid]['last_success_at']) < stamp
                   for sid in ids)):
        raise RuntimeError('Post-refresh validation failed.')
    print(json.dumps({'confirmed_books': len(ids), 'read_at': result['read_at'], 'google_writes': False}))


if __name__ == '__main__':
    try:
        main()
    except urllib.error.HTTPError as exc:
        raise SystemExit(f'Estimate rejected the request (HTTP {exc.code}). Check the owner session and input.') from None
    except (OSError, TypeError, KeyError, ValueError, RuntimeError) as exc:
        raise SystemExit(f'Private HR refresh stopped ({type(exc).__name__}). Check the session, input and connection.') from None
