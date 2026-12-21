"""Render immutable employee-specific copies. Coordinates in PDF points from lower left."""

import base64
import hashlib
import io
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
    "W-8BEN": ("W-8BEN (IRS, 10/2021)", "Tax", []),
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
        return subprocess.run(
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
    except subprocess.SubprocessError:
        raise HTTPException(422, "Use a flat, unsigned PDF, up to 25 standard pages")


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


def text_lines(text, field):
    """Only use the verified extra headroom above the short Offer blanks."""
    width, size = field["width"], field["height"]
    measure = lambda value: pdfmetrics.stringWidth(value, FONT, size)
    if (
        field["key"] in ("name", "role")
        and field in DEFAULTS["Offer"][2]
        and measure(text) > width * 1.3
        and " " in text
    ):
        parts = [(text[:i], text[i+1:]) for i, ch in enumerate(text) if ch == " "]
        lines = min(parts, key=lambda pair: max(map(measure, pair)))
        return lines, 8
    return [text], size


def render(raw, fields, values, proof=None):
    src = PdfReader(io.BytesIO(raw))
    out = PdfWriter()
    ink = signature(proof["png"]) if proof else None
    for i, p in enumerate(src.pages, 1):
        buf = io.BytesIO()
        c = Canvas(buf, pagesize=(float(p.mediabox.width), float(p.mediabox.height)))
        c.setFillColorRGB(0.06, 0.12, 0.24)
        for f in fields:
            k = f["key"]
            if f["page"] != i or (k in ("signature", "signedDate")) != bool(proof):
                continue
            x, y, w, h = (f[key] for key in ["x", "y", "width", "height"])
            if k == "signature":
                c.drawImage(ink, x, y, w, h, preserveAspectRatio=True, mask="auto")
                continue
            text = values.get(k, "").strip()
            if not text or any(ord(ch) < 32 for ch in text):
                raise HTTPException(422, "Missing field / Заполните поле " + k)
            lines, size = text_lines(text, f)
            length = max(pdfmetrics.stringWidth(line, FONT, size) for line in lines)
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
    if proof:
        buf = io.BytesIO()
        c = Canvas(buf, pagesize=(595, 842))
        c.setFont(FONT, 20)
        c.drawString(52, 761, "Estimate Platform  /  Electronic acceptance")
        c.setFont(FONT, 10)
        for i, line in enumerate(proof["lines"]):
            c.drawString(52, 710 - 22 * i, line)
        c.save()
        out.add_page(PdfReader(io.BytesIO(buf.getvalue())).pages[0])
    result = io.BytesIO()
    out.write(result)
    return result.getvalue()
