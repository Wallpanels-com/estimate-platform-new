"""One bounded process per untrusted upload. Never distribute PDF actions or forms."""

import io
import sys


def flatten(raw):
    import pypdfium2 as pdfium
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.lib.utils import ImageReader

    doc = pdfium.PdfDocument(raw)
    if (
        not 1 <= len(doc) <= 25
        or pdfium.raw.FPDF_GetSignatureCount(doc)
        or doc.get_formtype()
    ):
        raise ValueError()
    buf = io.BytesIO()
    out = Canvas(buf)
    for page in doc:
        w, h = page.get_size()
        if not (230 <= w <= 1500 and 230 <= h <= 1500):
            raise ValueError()
        out.setPageSize((w, h))
        bitmap = page.render(scale=min(2.5, 2050 / max(w, h)))
        out.drawImage(ImageReader(bitmap.to_pil().convert("RGB")), 0, 0, w, h)
        out.showPage()
        bitmap.close()
        page.close()
    out.save()
    if buf.tell() > 18 * 1024 * 1024:
        raise ValueError()
    return buf.getvalue()


if __name__ == "__main__":
    import resource

    resource.setrlimit(resource.RLIMIT_CPU, (14, 15))
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024**2, 512 * 1024**2))
    sys.stdout.buffer.write(flatten(sys.stdin.buffer.read()))
