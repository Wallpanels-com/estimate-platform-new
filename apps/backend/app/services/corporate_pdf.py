"""Render immutable employee-specific copies. Coordinates in PDF points from lower left."""

import base64
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import zipfile
from functools import lru_cache
from cryptography.fernet import Fernet, InvalidToken
from pathlib import Path

import pypdfium2 as pdfium
from fastapi import HTTPException
from PIL import Image
from pypdf import PdfReader, PdfWriter
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from app.core.config import settings

APP = Path(__file__).resolve().parents[1]


@lru_cache(maxsize=1)
def library():
    # The repository is public. The decryption key lives only in service secrets.
    try:
        bundle = (APP / "data" / "corporate.enc").read_bytes()
        raw = Fernet(settings.CORPORATE_LIBRARY_KEY.encode()).decrypt(bundle)
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            return {name: archive.read(name) for name in archive.namelist()}
    except (InvalidToken, ValueError, OSError, zipfile.BadZipFile):
        raise HTTPException(503, "Document library unavailable") from None


FONT = "CorporateArial"
pdfmetrics.registerFont(TTFont(FONT, str(APP / "assets/fonts/Arial.ttf")))
LOCK = threading.Lock()


def field(key, page, x, y, width, height=10):
    return dict(key=key, page=page, x=x, y=y, width=width, height=height)


DEFAULTS = {
    "Offer": (
        "Offer Letter & Service Terms",
        "Offer",
        [
            field("date", 1, 101, 671, 61),
            field("name", 1, 99, 646, 60),
            field("role", 1, 428, 598, 61),
            field("role", 1, 462, 473, 61),
            field("start", 1, 131, 435, 60),
            field("trialUSD", 1, 261, 223, 61),
            field("monthlyUSD", 1, 161, 199, 61),
            field("date", 3, 101, 623, 61),
            field("name", 3, 107, 547, 61),
            field("signedDate", 3, 101, 523, 61),
            field("signature", 3, 245, 516, 132, 36),
        ],
    ),
    "NDA": (
        "Non-Disclosure Agreement",
        "NDA",
        [
            field("name", 1, 130, 586, 250),
            field("name", 3, 266, 711, 256),
            field("signature", 3, 401, 691, 121, 16),
            field("signedDate", 3, 101, 672, 79),
        ],
    ),
    "Non-solicitation": (
        "Non-Solicitation Agreement",
        "Agreement",
        [
            field("name", 1, 93, 602, 250),
            field("name", 2, 266, 157, 256),
            field("signature", 2, 383, 137, 140, 16),
            field("signedDate", 2, 101, 118, 165),
        ],
    ),
    # W-8BEN, October 2021. Locations correspond to the bundled form's widgets.
    "W-8BEN": ("W-8BEN (IRS, 10/2021)", "Tax", [
        field("name", 1, 38, 542, 333),
        field("citizenship", 1, 379, 542, 194),
        field("residence", 1, 38, 518, 534),
        field("residenceCity", 1, 38, 494, 398),
        field("residenceCountry", 1, 444, 494, 130),
        field("mailing", 1, 38, 470, 534),
        field("mailingCity", 1, 38, 446, 398),
        field("mailingCountry", 1, 444, 446, 130),
        field("usTin", 1, 66, 421, 507),
        field("foreignTin", 1, 38, 397, 248),
        {**field("noFTIN", 1, 563.6, 410, 8, 8), "checkbox": True},
        field("references", 1, 38, 373, 248),
        field("birthDate", 1, 291, 373, 283),
        field("treatyCountry", 1, 239, 349, 198),
        field("treatyArticle", 1, 66, 313, 109),
        field("treatyRate", 1, 353, 313, 20),
        field("incomeType", 1, 66, 301, 501),
        field("conditions", 1, 526, 289, 49),
        field("conditionsContinued", 1, 66, 277, 509),
        field("signature", 1, 110, 73, 311, 21),
        field("signedDate", 1, 434, 73, 140),
        field("signerName", 1, 110, 49, 311),
    ]),
}


def digest(data):
    return hashlib.sha256(data).hexdigest()


def store(data):
    token = digest(data)
    folder = Path(settings.STORAGE_PATH) / "corporate"
    folder.mkdir(mode=0o700, exist_ok=True, parents=True)
    path = folder / token
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as tmp:
        try:
            tmp.write(data)
            tmp.flush()
            os.fsync(tmp.fileno())
            try:
                os.link(tmp.name, path)
            except FileExistsError:
                if digest(path.read_bytes()) != token:
                    raise HTTPException(409, "File integrity check failed")
        finally:
            os.unlink(tmp.name)
    return dict(sha=token, size=len(data))


def read(ref):
    token = ref["sha"]
    if not re.fullmatch("[0-9a-f]{64}", token):
        raise HTTPException(409, "Invalid file")
    try:
        data = (Path(settings.STORAGE_PATH) / "corporate" / token).read_bytes()
    except OSError:
        raise HTTPException(409, "File unavailable")
    if digest(data) != token:
        raise HTTPException(409, "File integrity check failed")
    return data


def sanitize(raw):
    if not raw.startswith(b"%PDF-") or len(raw) > 10 * 1024**2:
        raise HTTPException(422, "PDF, max 10 MB")
    try:
        result = subprocess.run(
            [
                sys.executable,
                "-I",
                str(Path(__file__).with_name("corporate_flatten.py")),
            ],
            input=raw,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            check=True,
            timeout=25,
            env={"LANG": "C.UTF-8", "PATH": os.defpath},
        ).stdout
        header, flat = result.split(b"\n", 1)
        return flat, json.loads(header)
    except (ValueError, subprocess.SubprocessError):
        raise HTTPException(422, "Проверьте файл. Нужен PDF без защиты и цифровой подписи, до 25 страниц и 10 МБ.")


def import_document(raw, filename):
    if len(raw) > 10 * 1024**2:
        raise HTTPException(422, "Размер файла не должен превышать 10 МБ")
    ext = Path(filename).suffix.lower()
    if ext in (".doc", ".docx"):
        from app.services.corporate_word import convert
        raw = convert(raw, filename)
    flat, fields = sanitize(raw)
    tax = bool(settings.CORPORATE_LIBRARY_KEY) and raw == library().get("W-8BEN.pdf")
    if tax:
        fields = DEFAULTS["W-8BEN"][2]
    elif fields:
        fields = uploaded_layout(flat, fields)
    return flat, fields, ext[1:] if ext in (".doc", ".docx") else "pdf", tax


@lru_cache(maxsize=1)
def blank_tax_form():
    # Preserve the printed artwork while removing editable PDF annotations
    # that could cover the employee-specific text in external PDF viewers.
    page = PdfReader(io.BytesIO(library()["W-8BEN.pdf"])).pages[0]
    out = PdfWriter()
    out.add_page(page, excluded_keys=["/Annots"])
    buf = io.BytesIO()
    out.write(buf)
    return buf.getvalue()


def sizes(raw):
    return [
        [float(p.mediabox.width), float(p.mediabox.height)]
        for p in PdfReader(io.BytesIO(raw)).pages
    ]


def reorder(raw, order):
    source = PdfReader(io.BytesIO(raw))
    writer = PdfWriter()
    for number in order:
        writer.add_page(source.pages[number - 1])
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def preview(raw, index):
    with LOCK, pdfium.PdfDocument(raw) as doc:
        if not 1 <= index <= len(doc):
            raise HTTPException(404)
        page = doc[index - 1]
        buf = io.BytesIO()
        page.render(scale=1450 / max(page.get_size())).to_pil().save(buf, format="PNG")
        return buf.getvalue()


def signature(uri):
    try:
        if not uri.startswith("data:image/png;base64,"):
            raise ValueError()
        img = Image.open(
            io.BytesIO(base64.b64decode(uri.split(",", 1)[1], validate=True)),
            formats=["PNG"],
        )
        if img.width * img.height > 1800000:
            raise ValueError()
        rgba = img.convert("RGBA")
        paper = Image.new("RGB", img.size, "white")
        paper.paste(rgba, mask=rgba.getchannel("A"))
        bounds = paper.convert("L").point(lambda x: 255 if x < 170 else 0).getbbox()
        if not bounds or bounds[2] - bounds[0] < 12 or bounds[3] - bounds[1] < 5:
            raise ValueError()
        return ImageReader(rgba.crop(bounds))
    except Exception:
        raise HTTPException(422, "Draw a visible signature")


def offer_layout(fields):
    # The printed salutation and position end with punctuation. Only the known
    # Offer blanks have space to move those marks without obscuring other text.
    result = []
    for f in fields:
        extra = {}
        if f in DEFAULTS["Offer"][2] and f["key"] in ("name", "role"):
            limit = 518 if f["page"] == 1 else 522
            for other in fields:
                if (other["page"] == f["page"] and other["x"] > f["x"]
                        and other["y"] < f["y"] + f["height"] and f["y"] < other["y"] + other["height"]):
                    limit = min(limit, other["x"] - 7)
            if limit > f["x"] + f["width"]:
                extra["maxWidth"] = limit - f["x"]
                extra["underline"] = True
                if f["page"] == 1:
                    extra["suffix"] = "," if f["key"] == "name" else "."
        result.append({**f, **extra})
    return result


def uploaded_layout(raw, fields):
    """Measure usable whitespace once at template save, including flattened scans."""
    result = [dict(f) for f in fields]
    editable = [f for f in result if not f.get("literal") and not f.get("checkbox") and f["key"] not in ("signature", "signedDate")]
    if not editable:
        return result
    with LOCK, pdfium.PdfDocument(raw) as doc:
        for number in sorted({f["page"] for f in editable}):
            page = doc[number-1]
            w, h = page.get_size()
            image = page.render(scale=2).to_pil().convert("L")
            for f in editable:
                if f["page"] != number:
                    continue
                right = f["x"] + f["width"]
                low, high = f["y"] - f["height"] * .25, f["y"] + f["height"]
                end = w - 10
                for other in fields:
                    if (other["page"] == number and other["x"] > f["x"] and
                            other["y"] < high and low < other["y"] + other["height"]):
                        end = min(end, other["x"] - 3)
                if end <= right + 2:
                    continue
                strip = image.crop((int(2*right), int(2*(h-high)), int(2*end), int(2*(h-low))))
                ink = strip.point(lambda p: 255 if p < 235 else 0).getbbox()
                if ink:
                    end = min(end, right + ink[0] / 2 - 3)
                if end > right + 2:
                    f["maxWidth"] = end - f["x"]
            page.close()
    return result


def text_lines(text, field, width):
    """Only use the verified extra headroom above the short Offer blanks."""
    size = field["height"]
    measure = lambda value: pdfmetrics.stringWidth(value, FONT, size)
    if (
        field["key"] in ("name", "role")
        and any(f.items() <= field.items() for f in DEFAULTS["Offer"][2])
        and measure(text) > width * 1.3
    ):
        parts = [(text[:i], text[i+1:]) for i, ch in enumerate(text) if ch == " "]
        if parts:
            lines = min(parts, key=lambda pair: max(map(measure, pair)))
            if max(map(measure, lines)) <= width * 2.5:
                return lines, 8
        # A compound surname can itself exceed one line. Use the reserved
        # second line instead of clipping the name or drawing into the signature.
        if measure(text) > width * 2:
            mid = len(text) // 2
            return [text[:mid], text[mid:]], 8
    return [text], size


def render(raw, fields, values, signature_png=None):
    src = PdfReader(io.BytesIO(raw))
    out = PdfWriter()
    ink = signature(signature_png) if signature_png is not None else None
    for i, p in enumerate(src.pages, 1):
        buf = io.BytesIO()
        c = Canvas(buf, pagesize=(float(p.mediabox.width), float(p.mediabox.height)))
        c.setFillColorRGB(0.06, 0.12, 0.24)
        for f in fields:
            k = f["key"]
            if f["page"] != i or (k in ("signature", "signedDate", "signerCapacity")) != (signature_png is not None):
                continue
            x, y, w, h = (f[key] for key in ["x", "y", "width", "height"])
            if k == "signature":
                c.drawImage(ink, x, y, w, h, preserveAspectRatio=True, mask="auto")
                continue
            text = values.get(k, "").strip()
            if not text:
                continue
            if f.get("checkbox"):
                if text == "X":
                    c.setLineWidth(1)
                    c.line(x+1, y+1, x+w-1, y+h-1)
                    c.line(x+1, y+h-1, x+w-1, y+1)
                continue
            if any(ord(ch) < 32 for ch in text):
                raise HTTPException(422, "Missing field / Заполните поле " + k)
            available = max(w, min(f.get("maxWidth", w), float(p.mediabox.width)-x-5))
            lines, size = text_lines(text, f, available)
            length = max(pdfmetrics.stringWidth(line, FONT, size) for line in lines)
            if available > w and length > w:
                w = min(available, length + 2)
                if f.get("underline"):
                    # Move the trailing comma/period with the underline.
                    c.saveState()
                    c.setFillColorRGB(1, 1, 1)
                    c.rect(x, y-3, max(w, f["width"] + 6), h+3, fill=1, stroke=0)
                    c.setFillColorRGB(0, 0, 0)
                    c.setLineWidth(.55)
                    c.line(x, y-1.3, x+w, y-1.3)
                    c.setFont(FONT, 11)
                    if f.get("suffix"):
                        c.drawString(x+w+.5, y, f["suffix"])
                    c.restoreState()
            scale = min(1, w / max(1, length))
            if scale < 0.48:
                raise HTTPException(
                    422, "Text too long / Слишком длинное значение — " + k
                )
            c.saveState()
            c.translate(x, y)
            c.scale(scale, 1)
            c.setFont(FONT, size)
            for index, line in enumerate(lines):
                c.drawString(0, (size + 1) * (len(lines) - index - 1), line)
            c.restoreState()
        c.showPage()
        c.save()
        out.add_page(p).merge_page(PdfReader(io.BytesIO(buf.getvalue())).pages[0])
    result = io.BytesIO()
    out.write(result)
    return result.getvalue()
