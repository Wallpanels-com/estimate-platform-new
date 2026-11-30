"""Global fixed-page exports: both modes, brands, accounts and unchanged sources."""
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from hashlib import sha256
from pathlib import Path
from types import SimpleNamespace as O
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch, AsyncMock
import tempfile, uuid, sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'apps/backend'))
from PIL import ImageChops, ImageStat
from reportlab.pdfgen.canvas import Canvas
from pypdf import PdfReader, PdfWriter
from app.services import flattened_pdf as flat
from app.services.final_estimate_service import FinalEstimatePdfError
from app.api.v1 import pdf


def source_pdf(path):
    c=Canvas(str(path),pagesize=(360,200),invariant=1)
    for n in range(3):
        c.setFillColorRGB(.9,.8,.65);c.rect(0,0,360,200,fill=1,stroke=0)
        c.setFillColorRGB(0,0,0);c.setFont('Helvetica',12)
        c.drawString(22,150,f'Kitchen {n+1}: $43,770.00')
        c.setLineWidth(.5);c.line(20,130,340,130)
        c.linkURL('https://example.com',(20,140,220,165))
        c.showPage()
    c.save()
    return path


class FlattenedPDF(TestCase):
    def test_all_pages_are_one_image_with_no_fonts_text_or_links_and_same_pixels(self):
        import pypdfium2 as pdfium
        with tempfile.TemporaryDirectory() as folder:
            source=source_pdf(Path(folder)/'source.pdf')
            # Include a rotated/cropped page to guard page geometry and white borders.
            reader=PdfReader(source);writer=PdfWriter()
            for page in reader.pages:writer.add_page(page)
            writer.pages[1].rotate(90)
            writer.pages[2].cropbox.lower_left=(10,10)
            writer.pages[2].cropbox.upper_right=(350,190)
            writer.write(source);writer.close();before=sha256(source.read_bytes()).hexdigest()
            output=flat.flatten_pdf(source,Path(folder)/'flat.pdf');r=PdfReader(output)
            self.assertEqual(len(r.pages),3)
            self.assertFalse(r.trailer['/Root'].get('/AcroForm'))
            for page in r.pages:
                self.assertFalse(page.extract_text());self.assertFalse(page.get('/Annots'))
                self.assertFalse(page['/Resources'].get('/Font'))
                images=page['/Resources']['/XObject'];self.assertEqual(len(images),1)
                image=next(iter(images.values())).get_object();self.assertEqual(image['/Subtype'],'/Image')
                self.assertEqual(max(image['/Width'],image['/Height']),2560)
            with pdfium.PdfDocument(source) as a, pdfium.PdfDocument(output) as b:
                for index in range(3):
                    with closing(a[index]) as pa, closing(b[index]) as pb:
                        self.assertEqual(pa.get_size(),pb.get_size())
                        ba=pa.render(scale=1);bb=pb.render(scale=1)
                        try:
                            ia=ba.to_pil().convert('RGB');ib=bb.to_pil().convert('RGB')
                            self.assertLess(max(ImageStat.Stat(ImageChops.difference(ia,ib)).mean),4)
                            ia.close();ib.close()
                        finally:ba.close();bb.close()
            self.assertEqual(sha256(source.read_bytes()).hexdigest(),before)

    def test_preview_cache_reuses_only_identical_pages_and_keeps_export_bytes(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(flat, '_PAGE_CACHE', flat.OrderedDict()), patch.object(flat, '_PAGE_CACHE_BYTES', 0):
            p = Path(folder)
            source = source_pdf(p/'source.pdf')
            with patch.object(flat, '_render_page', wraps=flat._render_page) as render:
                first = flat.flatten_pdf(source, p/'first.pdf', cache_pages=True)
                self.assertEqual(render.call_count, 3)
                second = flat.flatten_pdf(source, p/'second.pdf', cache_pages=True)
                self.assertEqual(render.call_count, 3)
                self.assertEqual(first.read_bytes(), second.read_bytes())
                reader = PdfReader(source)
                writer = PdfWriter()
                for page in reversed(reader.pages):
                    writer.add_page(page)
                writer.pages[0].rotate(90)
                writer.write(p/'edited.pdf'); writer.close()
                edited = flat.flatten_pdf(p/'edited.pdf', p/'edited-flat.pdf', cache_pages=True)
                self.assertEqual(render.call_count, 4, 'Only rotated page needs rendering; reordering is safe')
                uncached = flat.flatten_pdf(p/'edited.pdf', p/'export.pdf')
                self.assertEqual(edited.read_bytes(), uncached.read_bytes())
            with patch.object(flat, 'monotonic', return_value=flat.monotonic() + 601):
                self.assertIsNone(flat._cached_page(b'missing'))
                self.assertEqual(flat._PAGE_CACHE_BYTES, 0)
                self.assertFalse(flat._PAGE_CACHE)
            with patch.object(flat, '_PAGE_CACHE_LIMIT', 10):
                flat._cache_page(b'a', (b'123456', 1, 1))
                flat._cache_page(b'b', (b'abcdef', 1, 1))
                self.assertEqual(list(flat._PAGE_CACHE), [b'b'])
                self.assertEqual(flat._PAGE_CACHE_BYTES, 6)

    def test_incremental_preview_sends_only_changed_page_images(self):
        from base64 import b64decode
        with tempfile.TemporaryDirectory() as folder:
            p = Path(folder); source = source_pdf(p/'source.pdf')
            payload = flat.preview_pages(source)
            exported = PdfReader(flat.flatten_pdf(source, p/'export.pdf'))
            self.assertEqual(len(payload['pages']), len(exported.pages))
            for actual, page in zip(payload['pages'], exported.pages):
                jpeg = next(iter(page['/Resources']['/XObject'].values())).get_object()
                self.assertEqual(b64decode(payload['images'][actual['image']]), jpeg._data)
                self.assertEqual(actual['width'], float(page.mediabox.width))
                self.assertEqual(actual['height'], float(page.mediabox.height))
            repeat = flat.preview_pages(source, payload['images'])
            self.assertEqual(repeat['pages'], payload['pages'])
            self.assertEqual(repeat['images'], {})
            writer = PdfWriter()
            for page in PdfReader(source).pages: writer.add_page(page)
            writer.pages[0].rotate(90); writer.write(p/'changed.pdf'); writer.close()
            changed = flat.preview_pages(p/'changed.pdf', payload['images'])
            self.assertEqual(len(changed['images']), 1)
            self.assertEqual(changed['pages'][1:], payload['pages'][1:])

    def test_concurrent_exports_are_serialized_and_failure_never_returns_editable_file(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder);source=source_pdf(p/'source.pdf')
            with ThreadPoolExecutor(max_workers=2) as pool:
                results=list(pool.map(lambda n:flat.flatten_pdf(source,p/f'flat-{n}.pdf'),range(2)))
            self.assertEqual(results[0].read_bytes(),results[1].read_bytes())
            with patch.object(flat,'flatten_pdf',side_effect=ValueError('broken')):
                with self.assertRaises(FinalEstimatePdfError):flat.prepare_pdf(source)
            invalid=p/'invalid.pdf';invalid.write_bytes(b'invalid')
            with self.assertRaises(Exception):flat.flatten_pdf(invalid,p/'failed.pdf')
            self.assertFalse((p/'failed.pdf').exists())


class GlobalDelivery(IsolatedAsyncioTestCase):
    async def test_both_modes_brands_and_all_accounts_share_flat_preview_download_and_legacy(self):
        from copy import deepcopy
        users=[O(id=uuid.uuid4(),is_active=True,role='admin'),
               O(id=uuid.uuid4(),is_active=True,role='sales',page_access=['estimates']),
               O(id=uuid.uuid4(),is_active=True,_portal_profile={'module':'estimating','owner':False})]
        def render(e,path):
            path=Path(path)
            if path.is_dir():path=path/'final.pdf'
            return source_pdf(path)
        with patch.object(pdf,'generate_pre_estimate',side_effect=render),patch.object(pdf,'generate_final_estimate',side_effect=render):
            for user in users:
                for brand in ('wallpanels','verona'):
                    for mode,endpoint in [('pre',pdf.pre_estimate),('final',pdf.final_estimate)]:
                        est=O(id=uuid.uuid4(),type=mode,title='Existing estimate',client_name='QA',zones=[],images=[],pdf_layout={'proposal_brand':brand})
                        before=deepcopy(est)
                        db=O(execute=AsyncMock(return_value=O(scalar_one_or_none=lambda:est)),commit=AsyncMock())
                        data=[]
                        for download in (False,True):
                            response=await endpoint(est.id,download,db,user)
                            try:
                                data.append(Path(response.path).read_bytes())
                                reader=PdfReader(response.path)
                                self.assertEqual(len(reader.pages),3)
                                for page in reader.pages:
                                    self.assertFalse(page.extract_text())
                                    self.assertEqual(len(page['/Resources']['/XObject']),1)
                                self.assertEqual(response.headers['x-pdf-page-mode'],flat.VERSION)
                                self.assertEqual(response.headers['x-proposal-brand'],brand)
                            finally:await response.background()
                            self.assertFalse(Path(response.path).exists())
                        self.assertEqual(*data)
                        response=await pdf.download(est.id,db,user)
                        try:self.assertEqual(Path(response.path).read_bytes(),data[0])
                        finally:await response.background()
                        db.commit.assert_not_awaited()
                        self.assertEqual(est,before)

    async def test_compatibility_generation_also_flattens_both_modes(self):
        def render(e,path):
            path=Path(path)
            return source_pdf(path/'final.pdf' if path.is_dir() else path)
        with patch.object(pdf,'generate_pre_estimate',side_effect=render),patch.object(pdf,'generate_final_estimate',side_effect=render):
            for mode in ('pre','final'):
                est=O(id=uuid.uuid4(),type=mode,zones=[],images=[])
                db=O(execute=AsyncMock(return_value=O(scalar_one_or_none=lambda:est)))
                with patch.object(flat,'flatten_pdf',wraps=flat.flatten_pdf) as flatten:
                    result=await pdf.generate(est.id,db,O())
                    self.assertEqual(result['status'],'ready')
                    flatten.assert_called_once()
                    self.assertFalse(Path(flatten.call_args.args[1]).exists())

    async def test_flatten_failure_returns_503_and_cleans_temp_files_in_both_modes(self):
        from fastapi import HTTPException
        est=O(id=uuid.uuid4(),type='pre',title='QA',client_name='QA',zones=[],images=[])
        db=O(execute=AsyncMock(return_value=O(scalar_one_or_none=lambda:est)))
        paths=[]
        def render(e,path):
            path=Path(path)
            if path.is_dir():path=path/'final.pdf'
            paths.append(path);return source_pdf(path)
        with patch.object(pdf,'generate_pre_estimate',side_effect=render),patch.object(pdf,'generate_final_estimate',side_effect=render),patch.object(flat,'flatten_pdf',side_effect=ValueError('broken')):
            for endpoint in (pdf.pre_estimate,pdf.final_estimate):
                with self.assertRaises(HTTPException) as error:await endpoint(est.id,False,db,O())
                self.assertEqual(error.exception.status_code,503)
                self.assertFalse(paths[-1].parent.exists())
