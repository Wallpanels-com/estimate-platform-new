"""Image-only PDF delivery for every Pre-estimate and Final Estimate.

Render the already composed PDF, including its corporate appendix. A new PDF
contains exactly one RGB image per page and no source text, fonts or annotations.
Source estimates, uploaded images and corporate assets are never modified.
"""
from io import BytesIO
from base64 import b64encode
from collections import OrderedDict
from hashlib import sha256
from time import monotonic
from contextlib import closing
from pathlib import Path
from threading import Lock

from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    DictionaryObject, NameObject, NumberObject, DecodedStreamObject,
)
VERSION = 'flat-pages-2560-q84-v2'
# PDFium must not run concurrently in threads, even on different documents.
_PDFIUM_LOCK = Lock()


# Preview-only LRU: compressed page images, never native PDFium objects.
# All access is under _PDFIUM_LOCK. Bound memory and expire idle sensitive data.
_PAGE_CACHE = OrderedDict()
_PAGE_CACHE_BYTES = 0
_PAGE_CACHE_LIMIT = 64 * 1024 * 1024
_PAGE_CACHE_TTL = 600


def _page_key(page):
    # A self-contained page includes fonts, images, crop/rotation and annotations.
    # Source object numbers / document timestamps do not invalidate unchanged pages.
    with PdfWriter() as writer:
        writer.add_page(page)
        output = BytesIO()
        writer.write(output)
    return sha256(VERSION.encode() + output.getvalue()).digest()


def _cached_page(key):
    global _PAGE_CACHE_BYTES
    now = monotonic()
    for old_key, (at, value) in list(_PAGE_CACHE.items()):
        if now - at > _PAGE_CACHE_TTL:
            _PAGE_CACHE_BYTES -= len(value[0])
            del _PAGE_CACHE[old_key]
    entry = _PAGE_CACHE.pop(key, None)
    if entry is not None:
        _PAGE_CACHE[key] = (now, entry[1])
        return entry[1]


def _cache_page(key, value):
    global _PAGE_CACHE_BYTES
    if len(value[0]) > _PAGE_CACHE_LIMIT:
        return
    while _PAGE_CACHE and _PAGE_CACHE_BYTES + len(value[0]) > _PAGE_CACHE_LIMIT:
        _, (_, evicted) = _PAGE_CACHE.popitem(last=False)
        _PAGE_CACHE_BYTES -= len(evicted[0])
    _PAGE_CACHE[key] = (monotonic(), value)
    _PAGE_CACHE_BYTES += len(value[0])


def _render_page(page, width, height):
    bitmap = page.render(scale=2560 / max(width, height), rev_byteorder=True)
    try:
        image = bitmap.to_pil().convert('RGB')
        try:
            data = BytesIO()
            image.save(data, format='JPEG', quality=84, subsampling=2,
                       optimize=True, progressive=True)
            return data.getvalue(), *image.size
        finally:
            image.close()
    finally:
        bitmap.close()


def flatten_pdf(source, destination, *, cache_pages=False):
    """Bounded sequential rasterization; visible crop/rotation and sizes preserved."""
    source, destination = Path(source), Path(destination)
    if source.resolve() == destination.resolve():
        raise ValueError('Flattened output must not overwrite the source PDF.')
    try:
        with _PDFIUM_LOCK:
            # Initialize the native renderer only when exporting a presentation.
            import pypdfium2 as pdfium
            reader = PdfReader(source) if cache_pages else None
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
                        key = _page_key(reader.pages[index]) if reader is not None else None
                        cached = _cached_page(key) if key is not None else None
                        if cached is None:
                            cached = _render_page(page, width, height)
                            if key is not None:
                                _cache_page(key, cached)
                        jpeg, pixel_width, pixel_height = cached
                        photo = DecodedStreamObject()
                        photo.set_data(jpeg)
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


def preview_pages(source, known_pages=()):
    """Send only changed JPEG pages; reconstruct the same fixed-page PDF locally."""
    import pypdfium2 as pdfium
    known = set(known_pages)
    pages, images = [], {}
    with _PDFIUM_LOCK:
        reader = PdfReader(source)
        with pdfium.PdfDocument(source) as document:
            for index in range(len(document)):
                with closing(document[index]) as page:
                    width, height = page.get_size()
                    if width <= 0 or height <= 0:
                        raise ValueError('The PDF contains an invalid page size.')
                    key = _page_key(reader.pages[index])
                    value = _cached_page(key)
                    if value is None:
                        value = _render_page(page, width, height)
                        _cache_page(key, value)
                    jpeg, pixel_width, pixel_height = value
                    image_id = sha256(jpeg).hexdigest()
                    pages.append({'image': image_id, 'width': width, 'height': height,
                                  'pixelWidth': pixel_width, 'pixelHeight': pixel_height})
                    if image_id not in known and image_id not in images:
                        images[image_id] = b64encode(jpeg).decode('ascii')
    return {'pages': pages, 'images': images}


def prepare_pdf(source, *, cache_pages=False):
    from .final_estimate_service import FinalEstimatePdfError
    destination = Path(source).with_name(Path(source).stem + '-flat.pdf')
    try:
        return flatten_pdf(source, destination, cache_pages=cache_pages)
    except Exception as error:
        # Never silently deliver editable layers when rendering fails.
        raise FinalEstimatePdfError('The fixed-page PDF could not be prepared. Please try downloading again.') from error


def render_presentation(user, renderer, estimate, destination):
    """Shared delivery boundary, after client pages and corporate slides are composed."""
    from .pdf_optimization import render_for_user
    from .service_agreement import render_if_enabled
    from .final_estimate_service import FinalEstimatePdfError
    from .zone_prices import enabled as zone_prices_enabled
    try:
        agreement = None if zone_prices_enabled(estimate) else render_if_enabled(user, estimate, destination, "final" if getattr(renderer, "__name__", "") == "generate_final_estimate" else "pre")
    except (ValueError, OSError) as error:
        raise FinalEstimatePdfError(str(error)) from error
    return prepare_pdf(agreement or render_for_user(user, renderer, estimate, destination))
