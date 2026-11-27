"""Whole-library retrieval, validated remote images and one visual decision per zone."""
import io
import json
import sys
import tempfile
from pathlib import Path
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch, AsyncMock

import httpx
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.services.sales import photo_library as p
from app.services.sales.preestimates import ProviderError
from app.core.config import settings


def jpeg():
    out = io.BytesIO()
    Image.new('RGB', (10, 20), 'blue').save(out, 'JPEG')
    return out.getvalue()


class WholeLibrary(TestCase):
    def test_full_inventory_has_no_duplicates_and_all_visual_vectors(self):
        data, concepts = p.library()
        self.assertEqual(data['photo_count'], 3508)
        self.assertEqual(data['folder_count'], 116)
        self.assertEqual(data['excluded_non_images'], 4)
        self.assertEqual(len({x['id'] for x in data['photos']}), 3508)
        self.assertTrue(any(x['category'].count('/') >= 3 for x in data['photos']))
        for photo in data['photos']:
            self.assertEqual(len(photo['scores']), len(concepts))
            self.assertTrue(photo['description'])

    def test_candidates_include_images_outside_pilot(self):
        old = {x['id'] for x in json.loads((p.ASSETS / 'catalog.json').read_text())}
        for scope in ['Kitchen island', 'Home bar cabinetry', 'Dining table base', 'TV wall', 'Kids bunk bed']:
            candidates = p.ranked_photos(scope, 6)
            self.assertTrue(any(x['id'] not in old for x in candidates), scope)
            self.assertEqual(len({x['sha256'] for x in candidates}), len(candidates))

    def test_russian_concepts_and_english_word_boundaries(self):
        self.assertTrue(p.matches('кухон', 'кухонные шкафы'))
        self.assertTrue(p.matches('bar', 'home bar cabinetry'))
        self.assertFalse(p.matches('bar', 'barn bathroom'))
        english = p.ranked_photos('kitchen island', 4)
        russian = p.ranked_photos('кухонный остров', 4)
        self.assertTrue({x['id'] for x in english} & {x['id'] for x in russian})

    def test_allowed_hosts_do_not_accept_host_suffix_tricks(self):
        for url in ['https://drive.google.com/thumbnail', 'https://lh3.googleusercontent.com/file']:
            self.assertTrue(p.allowed_image_url(url))
        for url in ['http://drive.google.com/x', 'https://drive.google.com.evil.test/x',
                    'https://127.0.0.1/x', 'https://evilgoogleusercontent.com/x',
                    'https://u:p@drive.google.com/x', 'https://drive.google.com:8443/x']:
            self.assertFalse(p.allowed_image_url(url), url)


class RemoteImages(IsolatedAsyncioTestCase):
    async def test_valid_image_redirect_is_normalized_and_bad_redirect_not_followed(self):
        seen = []
        def handler(request):
            seen.append(request.url.host)
            if request.url.host == 'drive.google.com':
                return httpx.Response(302, headers={'location': 'https://lh3.googleusercontent.com/image'})
            return httpx.Response(200, headers={'content-type': 'image/jpeg'}, content=jpeg())
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
            data = await p.download_image(client, 'valid_drive_id')
        with Image.open(io.BytesIO(data)) as image:
            self.assertEqual(image.size, (10, 20))
        self.assertEqual(seen, ['drive.google.com', 'lh3.googleusercontent.com'])
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(302, headers={'location': 'https://127.0.0.1/secret'}))) as client:
            with self.assertRaises(ValueError):
                await p.download_image(client, 'valid_drive_id')

    async def test_html_oversized_and_corrupt_images_are_rejected(self):
        for headers, body in [({'content-type': 'text/html'}, b'login'),
                              ({'content-type': 'image/jpeg', 'content-length': str(p.MAX_BYTES + 1)}, b''),
                              ({'content-type': 'image/jpeg'}, b'not an image')]:
            async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200, headers=headers, content=body))) as client:
                with self.assertRaises((ValueError, OSError)):
                    await p.download_image(client, 'valid_drive_id')

    async def test_unknown_id_never_causes_a_request(self):
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: self.fail('must not fetch'))) as client:
            with self.assertRaises(ValueError):
                await p.photo_file({'id': '../outside'}, client)

    async def test_remote_photo_is_cached_and_reused(self):
        photo = next(x for x in p.photo_catalog() if not (p.ASSETS / (x['id'] + '.jpg')).exists())
        with tempfile.TemporaryDirectory() as directory, patch.object(settings, 'STORAGE_PATH', directory), patch.object(p, 'download_image', AsyncMock(return_value=jpeg())) as fetch:
            path = await p.photo_file(photo, None)
            self.assertEqual(path.read_bytes(), jpeg())
            self.assertEqual(await p.photo_file(photo, None), path)
            fetch.assert_awaited_once()


class VisualSelection(IsolatedAsyncioTestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory();self.addCleanup(directory.cleanup)
        patcher=patch.object(settings,'STORAGE_PATH',directory.name);patcher.start();self.addCleanup(patcher.stop)

    async def select(self, decisions=None, status=200):
        photo = next(x for x in p.photo_catalog() if (p.ASSETS / (x['id'] + '.jpg')).exists())
        path = p.ASSETS / (photo['id'] + '.jpg')
        rows = [{'zone': 'Kitchen', 'name': 'Kitchen cabinets', 'material': None},
                {'zone': 'Kitchen', 'name': 'Glass doors', 'material': None},
                {'zone': 'Table', 'name': 'Table base', 'material': None}]
        request = httpx.Request('POST', 'https://api.groq.com/openai/v1/chat/completions')
        responses = [httpx.Response(status, request=request, headers={'retry-after': '120'}, json={
            'choices': [{'message': {'content': json.dumps({'choices': batch})}}]}) for batch in (decisions or [[]])]
        with patch.object(p, 'ranked_photos', return_value=[photo]), patch.object(p, 'photo_file', AsyncMock(return_value=path)), patch.object(httpx.AsyncClient, 'post', AsyncMock(side_effect=responses)) as send:
            await p.assign_photos(rows, [])
            self.assertEqual(send.await_count, 2)
        return rows

    async def test_each_zone_chooses_once_and_can_decline_a_mismatch(self):
        rows = await self.select([[{'zone': 0, 'candidate': 0}], [{'zone': 0, 'candidate': None}]])
        self.assertEqual(rows[0]['photo_id'], rows[1]['photo_id'])
        self.assertIsNone(rows[2]['photo_id'])
        self.assertTrue(Path(rows[0]['photo_path']).exists())

    async def test_same_scope_reuses_verified_photo_without_ai_or_search(self):
        rows = await self.select([[{'zone': 0, 'candidate': 0}], [{'zone': 0, 'candidate': None}]])
        original = [r['photo_id'] for r in rows]
        with patch.object(httpx.AsyncClient, 'post', AsyncMock(side_effect=AssertionError('Unnecessary AI call'))), patch.object(p, 'ranked_photos') as search:
            await p.assign_photos(rows, [])
            search.assert_not_called()
        self.assertEqual([r['photo_id'] for r in rows], original)

    async def test_invented_duplicated_or_missing_decisions_rejected(self):
        for decisions in [[{'zone': 0, 'candidate': 99}],
                          [{'zone': 1, 'candidate': 0}],
                          [{'zone': 0, 'candidate': 0}, {'zone': 0, 'candidate': 0}], []]:
            with self.assertRaises(ValueError):
                await self.select([decisions])

    async def test_provider_limit_does_not_silently_attach_unverified_photos(self):
        with self.assertRaises(ProviderError) as error:
            await self.select(status=429)
        self.assertEqual(error.exception.delay, 120)

    async def test_short_vision_limit_retries_current_request(self):
        request = httpx.Request('POST', 'https://api.groq.com/openai/v1/chat/completions')
        client = AsyncMock()
        client.post.side_effect = [httpx.Response(429, request=request, headers={'retry-after': '30'}),
                                  httpx.Response(200, request=request, json={'ok': True})]
        with patch.object(p.asyncio, 'sleep', AsyncMock()) as sleep:
            response = await p.vision_request(client, {'model': 'test'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(client.post.await_count, 2)
        sleep.assert_awaited_once_with(30)
        self.assertEqual(client.post.call_args_list[0], client.post.call_args_list[1])
