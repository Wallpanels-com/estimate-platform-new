"""Bounded, isolated form discovery. Only raster pages and geometry leave this process."""
import io
import json
import re
import sys

LIMIT = 60


def label(text, index):
    words = re.sub(r"[^\w -]+", " ", text, flags=re.UNICODE).strip(" _-")
    words = " ".join(words.split())[-40:]
    if re.fullmatch(r"(?:employee |your |full |legal |candidate )?name|фио|піб|имя и фамилия", words, re.I):
        return "name"
    if re.fullmatch(r"(?:employee |candidate |your )?signature|подпись|підпис", words, re.I):
        return "signature"
    if re.fullmatch(r"position|job title|должность|посада", words, re.I):
        return "role"
    if not words or words in ("constructor", "prototype", "signedDate", "signerCapacity", "start",
                               "date", "monthlyUSD", "trialUSD", "toString", "valueOf",
                               "toLocaleString", "isPrototypeOf", "propertyIsEnumerable", "hasOwnProperty"):
        return f"Field {index}"
    return words


def widget_boxes(page, w, h):
    """Transform the original widget rectangles to the rendered crop and rotation."""
    from pypdf import Transformation
    box = page.cropbox
    rotation = page.rotation % 360
    transform = Transformation().translate(-box.left, -box.bottom).rotate(-rotation)
    x0, y0 = transform.apply_on((float(box.width), float(box.height)))
    if not x0 or not y0:
        return
    for ref in (page["/Annots"] if "/Annots" in page else []):
        item = ref.get_object()
        if item.get("/Subtype") != "/Widget" or int(item.get("/F", 0)) & 35:
            continue
        parent = item.get("/Parent", {})
        parent = parent.get_object() if parent else {}
        kind = item.get("/FT", parent.get("/FT"))
        if kind not in ("/Tx", "/Ch", "/Sig", "/Btn"):
            continue
        flags = int(item.get("/Ff", parent.get("/Ff", 0)))
        if flags & 1 or (kind == "/Btn" and flags & (1 << 16 | 1 << 15)):
            continue
        if item.get("/V", parent.get("/V")) not in (None, "", "/Off"):
            continue
        if len(item.get("/Rect", [])) != 4:
            continue
        rect = list(map(float, item["/Rect"]))
        coords = [transform.apply_on(rect[i:i+2]) for i in (0, 2)]
        l, r = sorted((x - min(0, x0)) * w / abs(x0) for x, _ in coords)
        b, t = sorted((y - min(0, y0)) * h / abs(y0) for _, y in coords)
        text = str(item.get("/TU") or parent.get("/TU") or item.get("/T") or parent.get("/T") or "")
        yield l, b, r, t, text, kind


def rules(image, w, h):
    """Look for blank writing lines even on image-only pages. Reject table edges and underlined words."""
    gray = image.convert("L")
    sx, sy = gray.width / w, gray.height / h
    ink = gray.point(lambda value: int(value < 180))
    data = ink.tobytes()
    width = gray.width
    run = re.compile(b"\x01{%d,}" % int(35 * sx))
    last = {}
    checked = 0
    for y in range(int(14 * sy), gray.height - 3):
        for match in run.finditer(data[y*width:(y+1)*width]):
            a, b = match.span()
            if b-a > width * .84 or a < 2 or b >= width - 2:
                continue
            key = (round(a / 4), round(b / 4))
            prev = last.get(key, -100)
            last[key] = y
            if y - prev < 5 * sy:
                continue
            checked += 1
            if checked > 450:
                return
            # A short empty rectangle with two side walls is a form box.
            pad = max(3, round(2*sx))
            top = y - int(11*sy)
            if (ink.crop((a-pad, top, a+pad, y)).getbbox()
                    and ink.crop((b-pad, top, b+pad, y)).getbbox()
                    and not ink.crop((a+pad, top, b-pad, y-2)).getbbox()):
                yield (a+pad)/sx, h-y/sy+2, (b-pad)/sx, h-y/sy+11, "", "/Box"
                continue
            below = y + int(5*sy)
            if ink.crop((a-1,below,a+pad,below+3)).getbbox() and ink.crop((b-pad,below,b+1,below+3)).getbbox():
                continue
            # Empty strip above the baseline, incl. the two endpoints.
            if ink.crop((a-1, int(y-10*sy), b+1, y-1)).getbbox():
                continue
            yield a/sx, h-y/sy+1.5, b/sx, h-y/sy+12, "", "/Line"


def find_fields(page, source, image, number, fields):
    w, h = page.get_size()
    widgets = list(widget_boxes(source, w, h))
    boxes = widgets if widgets or "/Annots" in source and any(
        ref.get_object().get("/Subtype") == "/Widget" for ref in source["/Annots"]
    ) else rules(image, w, h)
    text = page.get_textpage()
    for l, b, r, t, title, kind in boxes:
        if len(fields) >= LIMIT:
            break
        check = kind == "/Btn"
        if not (0 <= l < r <= w + .1 and 0 <= b < t <= h + .1 and
                r-l >= (7 if check else 18) and t-b >= 7):
            continue
        if not title or re.fullmatch(r"(?:f|text|field)[_ ]?\d+(?:\[\d+\])?", title, re.I):
            nearby = text.get_text_bounded(max(0, l-155), max(0, b-3), max(0, l-1), min(h, b+13))
            title = nearby.splitlines()[-1] if nearby.strip() else title
        key = "signature" if kind == "/Sig" else label(title, len(fields)+1)
        if check and key == "signature":
            key = "Check"
        if key == "signature" and kind == "/Line":
            t = min(h, b + 22)
            if image.convert("L").crop((int(l*image.width/w), int((h-t)*image.height/h),
                    int(r*image.width/w), int((h-b-10)*image.height/h))).getextrema()[0] < 170:
                t = b + 10
        base, suffix = key, 1
        while any(f["key"] == key for f in fields):
            suffix += 1
            key = f"{base} {suffix}"
        size = min(60 if key == "signature" else 11, t-b)
        fields.append(dict(page=number, x=round(l, 2), y=round(b, 2),
                           width=round(min(w, r)-l, 2), height=round(min(h-b, size), 2),
                           key=key, **({"checkbox": True} if check else {})))
    text.close()


def flatten(raw):
    import pypdfium2 as pdfium
    from pypdf import PdfReader
    from reportlab.pdfgen.canvas import Canvas
    from reportlab.lib.utils import ImageReader

    doc = pdfium.PdfDocument(raw)
    doc.init_forms(pdfium.raw.FPDF_FORMFILLINFO(version=2))
    if not 1 <= len(doc) <= 25 or pdfium.raw.FPDF_GetSignatureCount(doc):
        raise ValueError()
    source = PdfReader(io.BytesIO(raw))
    buf, fields = io.BytesIO(), []
    out = Canvas(buf)
    for number, page in enumerate(doc, 1):
        w, h = page.get_size()
        if not (230 <= w <= 1500 and 230 <= h <= 1500):
            raise ValueError()
        out.setPageSize((w, h))
        bitmap = page.render(scale=min(2.5, 2050 / max(w, h)))
        image = bitmap.to_pil().convert("RGB")
        if len(fields) < LIMIT:
            try:
                find_fields(page, source.pages[number-1], image, number, fields)
            except (KeyError, ValueError, TypeError, AttributeError, IndexError):
                # A malformed annotation must not prevent manual placement.
                pass
        out.drawImage(ImageReader(image), 0, 0, w, h)
        out.showPage()
        bitmap.close()
        page.close()
    out.save()
    if buf.tell() > 18 * 1024 * 1024:
        raise ValueError()
    return buf.getvalue(), fields


if __name__ == "__main__":
    import resource

    resource.setrlimit(resource.RLIMIT_CPU, (14, 15))
    if sys.platform == "linux":
        resource.setrlimit(resource.RLIMIT_AS, (512 * 1024**2, 512 * 1024**2))
    pdf, boxes = flatten(sys.stdin.buffer.read())
    sys.stdout.buffer.write(json.dumps(boxes).encode() + b"\n" + pdf)
