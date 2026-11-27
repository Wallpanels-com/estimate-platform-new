"""Image-only PDF pilot: the owner and one explicitly approved Pre-estimate.

Render the already composed PDF, including its corporate appendix. A new PDF
contains exactly one RGB image per page and no source text, fonts or annotations.
Source estimates, uploaded images and corporate assets are never modified.
"""
from io import BytesIO
from contextlib import closing
from pathlib import Path
from threading import Lock

from pypdf import PdfWriter
from pypdf.generic import (
    DictionaryObject, NameObject, NumberObject, DecodedStreamObject,
)
from .page_access import can_view_sales

TRIAL_ESTIMATE_ID = '807afe33-90f9-486b-9c96-6d73e7fd3ee1'
VERSION = 'flat-pages-2560-q84-v1'
# PDFium must not run concurrently in threads, even on different documents.
_PDFIUM_LOCK = Lock()


def trial_estimate_id(user):
    return TRIAL_ESTIMATE_ID if can_view_sales(user) else None


def enabled(user, estimate):
    return (trial_estimate_id(user) is not None
            and str(getattr(estimate, 'id', '')) == TRIAL_ESTIMATE_ID
            and getattr(estimate, 'type', None) == 'pre')


def flatten_pdf(source, destination):
    """Bounded sequential rasterization; visible crop/rotation and sizes preserved."""
    source, destination = Path(source), Path(destination)
    if source.resolve() == destination.resolve():
        raise ValueError('Flattened output must not overwrite the source PDF.')
    try:
        with _PDFIUM_LOCK:
            # Lazy import: ordinary exports do not initialize the native renderer.
            import pypdfium2 as pdfium
            with pdfium.PdfDocument(source) as document:
                if not len(document):
                    raise ValueError('The PDF contains no pages.')
                writer = PdfWriter()
                writer.add_metadata({'/Producer': 'WallPanels fixed-page PDF', '/Title': 'Pre-Estimate'})
                for index in range(len(document)):
                    with closing(document[index]) as page:
                        width, height = page.get_size()
                        if width <= 0 or height <= 0:
                            raise ValueError('The PDF contains an invalid page size.')
                        bitmap = page.render(scale=2560 / max(width, height), rev_byteorder=True)
                        try:
                            image = bitmap.to_pil().convert('RGB')
                            try:
                                data = BytesIO()
                                image.save(data, format='JPEG', quality=84, subsampling=2,
                                           optimize=True, progressive=True)
                                pixel_width, pixel_height = image.size
                            finally:
                                image.close()
                        finally:
                            bitmap.close()
                        photo = DecodedStreamObject()
                        photo.set_data(data.getvalue())
                        photo.update({
                            NameObject('/Type'): NameObject('/XObject'),
                            NameObject('/Subtype'): NameObject('/Image'),
                            NameObject('/Width'): NumberObject(pixel_width),
                            NameObject('/Height'): NumberObject(pixel_height),
                            NameObject('/ColorSpace'): NameObject('/DeviceRGB'),
                            NameObject('/BitsPerComponent'): NumberObject(8),
                            NameObject('/Filter'): NameObject('/DCTDecode'),
                        })
                        output = writer.add_blank_page(width, height)
                        output[NameObject('/Resources')] = DictionaryObject({
                            NameObject('/XObject'): DictionaryObject({NameObject('/PageImage'): writer._add_object(photo)}),
                        })
                        content = DecodedStreamObject()
                        content.set_data(f'q\n{width:.6f} 0 0 {height:.6f} 0 0 cm\n/PageImage Do\nQ\n'.encode('ascii'))
                        output[NameObject('/Contents')] = writer._add_object(content)
                writer.write(destination)
                writer.close()
        return destination
    except Exception:
        destination.unlink(missing_ok=True)
        raise


def prepare_for_user(user, estimate, source):
    if not enabled(user, estimate):
        return source
    from .final_estimate_service import FinalEstimatePdfError
    destination = Path(source).with_name(Path(source).stem + '-flat.pdf')
    try:
        return flatten_pdf(source, destination)
    except Exception as error:
        # Never silently deliver an editable PDF when this pilot is requested.
        raise FinalEstimatePdfError('The fixed-page PDF could not be prepared. Please try downloading again.') from error
