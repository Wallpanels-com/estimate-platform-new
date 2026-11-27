"""One-account/one-estimate flattening, fixed visual pages and unchanged sources."""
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
from app.services import flattened_pdf_trial as flat, pdf_optimization
from app.services.page_access import settings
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
    def test_scope_cannot_be_granted_by_name_role_or_estimate_title(self):
        owner=O(id=uuid.uuid4(),is_active=True)
        est=O(id=uuid.UUID(flat.TRIAL_ESTIMATE_ID),type='pre',title='renamed')
        with patch.object(settings,'ACCESS_MANAGER_USER_ID',owner.id):
            self.assertTrue(flat.enabled(owner,est))
            self.assertFalse(flat.enabled(O(id=uuid.uuid4(),is_active=True,role='admin',name='Dmitry'),est))
            self.assertFalse(flat.enabled(owner,O(id=uuid.uuid4(),type='pre',title='Anton Owner Test')))
            self.assertFalse(flat.enabled(owner,O(id=est.id,type='final')))
            self.assertFalse(flat.enabled(None,est))
            owner._portal_profile={'owner':True,'module':'estimating'}
            self.assertTrue(flat.enabled(owner,est))
            owner._portal_profile['module']='hr';self.assertFalse(flat.enabled(owner,est))
            del owner._portal_profile;owner.is_active=False;self.assertFalse(flat.enabled(owner,est))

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

    def test_concurrent_exports_are_serialized_and_failure_never_returns_editable_file(self):
        with tempfile.TemporaryDirectory() as folder:
            p=Path(folder);source=source_pdf(p/'source.pdf')
            with ThreadPoolExecutor(max_workers=2) as pool:
                results=list(pool.map(lambda n:flat.flatten_pdf(source,p/f'flat-{n}.pdf'),range(2)))
            self.assertEqual(results[0].read_bytes(),results[1].read_bytes())
            user=O(id=uuid.uuid4(),is_active=True);est=O(id=flat.TRIAL_ESTIMATE_ID,type='pre')
            with patch.object(settings,'ACCESS_MANAGER_USER_ID',user.id),patch.object(flat,'flatten_pdf',side_effect=ValueError('broken')):
                with self.assertRaises(FinalEstimatePdfError):flat.prepare_for_user(user,est,source)
            invalid=p/'invalid.pdf';invalid.write_bytes(b'invalid')
            with self.assertRaises(Exception):flat.flatten_pdf(invalid,p/'failed.pdf')
            self.assertFalse((p/'failed.pdf').exists())


class TrialDelivery(IsolatedAsyncioTestCase):
    async def test_preview_download_and_legacy_use_same_flattened_bytes_only_for_owner(self):
        owner=O(id=uuid.uuid4(),is_active=True);employee=O(id=uuid.uuid4(),is_active=True,page_access=['estimates'])
        est=O(id=uuid.UUID(flat.TRIAL_ESTIMATE_ID),type='pre',title='Anton Owner Test',client_name='QA',zones=[],images=[])
        db=O(execute=AsyncMock(return_value=O(scalar_one_or_none=lambda:est)),commit=AsyncMock())
        with patch.object(settings,'ACCESS_MANAGER_USER_ID',owner.id),patch.object(pdf,'generate_pre_estimate',side_effect=lambda e,path:source_pdf(path)):
            for user in [owner,employee]:
                data=[]
                for download in (False,True):
                    response=await pdf.pre_estimate(est.id,download,db,user)
                    try:
                        data.append(Path(response.path).read_bytes())
                        text=PdfReader(response.path).pages[0].extract_text()
                        self.assertEqual(bool(text),user is employee)
                        self.assertEqual(response.headers['x-pdf-page-mode'],'editable' if user is employee else flat.VERSION)
                    finally:await response.background()
                self.assertEqual(*data)
                response=await pdf.download(est.id,db,user)
                try:self.assertEqual(Path(response.path).read_bytes(),data[0])
                finally:await response.background()
            db.commit.assert_not_awaited()
