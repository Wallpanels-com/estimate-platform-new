"""Image-only PDF delivery for every Pre-estimate and Final Estimate.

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
VERSION = 'flat-pages-2560-q84-v2'
# PDFium must not run concurrently in threads, even on different documents.
_PDFIUM_LOCK = Lock()


def flatten_pdf(source, destination):
    """Bounded sequential rasterization; visible crop/rotation and sizes preserved."""
    source, destination = Path(source), Path(destination)
    if source.resolve() == destination.resolve():
        raise ValueError('Flattened output must not overwrite the source PDF.')
    try:
        with _PDFIUM_LOCK:
            # Initialize the native renderer only when exporting a presentation.
            import pypdfium2 as pdfium
            with pdfium.PdfDocument(source) as document:
                if not len(document):
                    raise ValueError('The PDF contains no pages.')
                writer = PdfWriter()
                writer.add_metadata({'/Producer': 'WallPanels fixed-page PDF', '/Title': 'Estimate'})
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


def prepare_pdf(source):
    from .final_estimate_service import FinalEstimatePdfError
    destination = Path(source).with_name(Path(source).stem + '-flat.pdf')
    try:
        return flatten_pdf(source, destination)
    except Exception as error:
        # Never silently deliver editable layers when rendering fails.
        raise FinalEstimatePdfError('The fixed-page PDF could not be prepared. Please try downloading again.') from error


def render_presentation(user, renderer, estimate, destination):
    """Shared delivery boundary, after client pages and corporate slides are composed."""
    from .pdf_optimization import render_for_user
    from .service_agreement import render_if_enabled
    from .final_estimate_service import FinalEstimatePdfError
    try:
        agreement = render_if_enabled(user, estimate, destination, "final" if getattr(renderer, "__name__", "") == "generate_final_estimate" else "pre")
    except (ValueError, OSError) as error:
        raise FinalEstimatePdfError(str(error)) from error
    return prepare_pdf(agreement or render_for_user(user, renderer, estimate, destination))
