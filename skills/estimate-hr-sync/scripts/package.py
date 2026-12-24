"""Create a private, deterministic Work.ua or Djinni upload package from explicitly listed CVs."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import unicodedata
from zipfile import ZipFile, ZipInfo
from xml.etree import ElementTree as ET


def extract(path):
    reader = Path("apps/backend/app/services/resume_extract.py").resolve()
    result = subprocess.run([sys.executable, str(reader), str(path), path.suffix],
                            check=True, stdout=subprocess.PIPE, timeout=10)
    text = result.stdout.decode().strip().replace("\r\n", "\n")
    if path.suffix == ".docx":
        # Preserve manual breaks and tabs that separate positions, contacts and lists.
        with ZipFile(path) as doc:
            xml = doc.read("word/document.xml")
        if len(xml) > 2_000_000 or b"<!" in xml:
            raise ValueError("Invalid document")
        parts = []
        for p in ET.fromstring(xml).findall(".//{*}p"):
            line = "".join({"t": n.text or "", "br": "\n", "cr": "\n", "tab": "\t"}.get(
                n.tag.split("}")[-1], "") for n in p.iter())
            parts.append(line)
        text = "\n".join(parts).strip()
    if not 30 <= len(text) <= 80000:
        raise ValueError("Check resume text")
    return text


def enrich(row, text, job):
    row["original"] = text
    if "Сервіс пошуку роботи" not in text[:120]:
        return
    url = re.search(r"work\.ua/employer/my/applicants/(\d+)/\?jobId=(\d+)", text)
    if url and (url[1], url[2]) != (row["applicant"], job):
        raise ValueError("Wrong vacancy or applicant")
    cover = re.search(r"(?s)Супровідний текст\s+(.+?)\n+Резюме від", text)
    if cover:
        row.setdefault("cover",cover[1].strip())
    sections = re.split(r"(?m)^(Досвід роботи|Освіта|Додаткова освіта та сертифікати|Знання і навички|Знання мов|Додаткова інформація|Резюме кандидата розміщено за адресою:).*?$", text)
    blocks = {k: v.strip() for k, v in zip(sections[1::2], sections[2::2])}
    for key, heading in (("experience", "Досвід роботи"), ("skills", "Знання і навички"),
                         ("languages", "Знання мов"), ("about", "Додаткова інформація")):
        if blocks.get(heading):
            row.setdefault(key, blocks[heading])
    row.setdefault("education", "\n".join(blocks[k] for k in ("Освіта", "Додаткова освіта та сертифікати") if k in blocks))
    english = re.search(r"(?im)^\s*Англійська[ \t─—–:-]+(.+)$", row.get("languages", ""))
    if english:
        row.setdefault("english", english[1].strip())
    for key, label in (("location", "Місто проживання"), ("email", "Ел. пошта"), ("phone", "Телефон")):
        match = re.search(r"(?m)^[ \t]*" + re.escape(label) + r":[ \t]*(.+)$", text)
        if match:
            row.setdefault(key, match[1].strip())


def build(path, limit):
    os.umask(0o077)
    data = json.loads(path.read_text(encoding="utf8"))
    if not 1 <= len(data["rows"]) <= limit <= 10:
        raise ValueError("Check the authorized batch size")
    provider = data.get("provider", "work")
    label = {"work": "Work.ua", "djinni": "Djinni"}[provider]
    contents = {}
    responses = set()
    for row in data["rows"]:
        name = unicodedata.normalize("NFC", row["file"])
        f = path.parent / name
        if (Path(name).name != name or f.is_symlink() or name in contents or
                f.suffix not in {".pdf", ".docx", ".txt"} or f.stat().st_size > 20*1024**2):
            raise ValueError("Invalid file")
        row["file"] = name
        if row["response"] in responses:
            raise ValueError("Duplicate response")
        responses.add(row["response"])
        contents[name] = f.read_bytes()
        row["sha256"] = hashlib.sha256(contents[name]).hexdigest()
    if sum(map(len, contents.values())) > 40 * 1024**2:
        raise ValueError("Split the batch")
    # Bound the number of sandboxed readers. Map preserves manifest order.
    with ThreadPoolExecutor(max_workers=3) as pool:
        paths = [path.parent / row["file"] for row in data["rows"]]
        for row, f, text in zip(data["rows"], paths, pool.map(extract, paths)):
            if hashlib.sha256(f.read_bytes()).hexdigest() != row["sha256"]:
                raise ValueError("File changed while reading")
            if provider == "djinni":
                row["original"] = text
            else:
                enrich(row, text, data["job"])
            print(row["response"], len(row["original"]), sorted(k for k,v in row.items() if v))
    # Validate against the exact local API schema without connecting to the portal.
    sys.path.insert(0, str(Path("apps/backend").resolve()))
    os.environ.update(DATABASE_URL="postgresql://localhost/unused", SECRET_KEY="offline")
    from app.api.v1 import hr
    from app.api.v1.work_import import unpack, LIMIT
    from io import BytesIO
    buf = BytesIO()
    with ZipFile(buf, "w") as archive:
        for name, content in contents.items():
            archive.writestr(ZipInfo(name), content)
        archive.writestr(ZipInfo("manifest.json"), json.dumps(data, ensure_ascii=False))
    raw = buf.getvalue()
    if len(raw) > LIMIT:
        raise ValueError("Split the batch")
    batch, _ = unpack(raw)
    from app.api.v1.work_import import contact_keys
    seen = set()
    for record in batch.rows:
        keys = contact_keys(record.model_dump())
        if seen & keys:
            raise ValueError("Contact overlap in batch. Review records separately.")
        seen.update(keys)
    output = path.with_name(f"Отклики {label}.zip")
    if output.exists() and output.read_bytes() == raw:
        return
    if output.exists():
        n = 1
        while (old := output.with_name(f"{output.stem} V{n}.zip")).exists():
            n += 1
        output.rename(old)
    with output.open("xb") as stream:
        stream.write(raw)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("path", type=Path)
    parser.add_argument("--limit", type=int, required=True)
    args = parser.parse_args()
    build(args.path.resolve(), args.limit)
