"""Files belong to one immutable roster key. Never use names to join staff."""
import os
import re
import unicodedata
from collections import defaultdict
from io import BytesIO
from pathlib import Path
from uuid import uuid4
from xml.etree import ElementTree
from zipfile import ZipFile, ZIP_STORED, ZIP_DEFLATED

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.models.staff_ops import StaffFile
from app.services.hr_documents import ID, is_document_reader
from app.services.hr_preview import get_section
from app.services.page_access import can_view_hr_preview, is_access_manager
from app.services.staff_ops import roster_rows, saved_edits

FILE_LIMIT = 25 * 1024 * 1024
BATCH_LIMIT = 100 * 1024 * 1024


async def reader(user):
    return can_view_hr_preview(user, 'documents') and await run_in_threadpool(
        is_document_reader, user.id, is_access_manager(user))


def configured():
    return bool(re.fullmatch('[0-9a-f]{64}', settings.HR_DOCUMENT_KEY))


def cipher():
    if not configured():
        raise HTTPException(503, 'Хранилище документов не настроено.')
    return AESGCM(bytes.fromhex(settings.HR_DOCUMENT_KEY))


def filename(value):
    name = (value or '').replace(chr(92), '/').split('/')[-1]
    name = ''.join(c for c in name if not unicodedata.category(c).startswith('C')).strip(' .')
    if not name or len(name) > 255:
        raise HTTPException(422, 'Проверьте название файла (до 255 символов).')
    return name


def aad(file):
    return f'{file.id}:{file.roster_key}:{file.name}:{file.size}'.encode()


def encrypt(key, name, data, user_id):
    file = StaffFile(id=uuid4(), roster_key=key, name=name, size=len(data), created_by=user_id)
    nonce = os.urandom(12)
    file.ciphertext = nonce + cipher().encrypt(nonce, data, aad(file))
    return file


def decrypt(file):
    value = file.ciphertext
    return cipher().decrypt(value[:12], value[12:], aad(file))


async def directory(db):
    groups = defaultdict(list)
    rows = await db.scalars(select(StaffFile).order_by(StaffFile.created_at, StaffFile.name))
    for f in rows:
        groups[f.roster_key].append({'id': str(f.id), 'name': f.name, 'size': f.size})
    return await saved_edits(db, 'main'), await saved_edits(db, 'miami'), groups


def project_documents(payload, path, records):
    main, miami, groups = records
    result = {**payload, 'can_upload_files': configured()}
    if re.fullmatch(ID, settings.HR_EMPLOYEE_FOLDER_ID):
        result['employee_folder_url'] = 'https://drive.google.com/drive/folders/' + settings.HR_EMPLOYEE_FOLDER_ID
    def locator(r):
        return r.get('source_id'), r.get('source_tab'), r.get('source_row')
    rows = [dict(r) for r in payload['rows']]
    drive = {locator(r): r for r in rows if r.get('source_row')}
    extra = []
    for office, edits in [('main', main), ('miami', miami)]:
        if not edits:
            continue
        original = get_section(path, 'employees')['rows'] if office == 'main' else []
        # Only join a Drive folder if both projections still describe the same source row.
        source_names = {locator(r): r.get('name') for r in original}
        for row in roster_rows(original, edits, office):
            key = row['staff_key']
            target = drive.get(locator(row)) if office == 'main' else None
            if target and source_names.get(locator(row)) != target.get('employee_name'):
                target = None
            if target is None:
                if key not in groups and len(key) != 32:
                    continue
                target = {'id': key, 'office': office}
                extra.append(target)
            target.update(employee_name=row['name'], staff_key=key, local_files=groups.get(key, []))
    result['rows'] = extra + rows
    if extra:
        result['state'] = 'ready'
    return result


def office_text(data, ext):
    # Only preview bounded, literal document text. No macros, links or remote resources.
    member = 'word/document.xml' if ext == '.docx' else 'xl/worksheets/sheet1.xml'
    if len(data) > 8 * 1024 * 1024 or data.count(b'PK\x01\x02') > 1500:
        return ''
    with ZipFile(BytesIO(data)) as archive:
        def root(path):
            info = archive.getinfo(path)
            if info.compress_type not in (ZIP_STORED, ZIP_DEFLATED) or info.file_size > 2_000_000:
                raise ValueError()
            raw = archive.read(info)
            if b'<!' in raw or b'\x00' in raw or raw.count(b'<') > 70000:
                raise ValueError()
            return ElementTree.fromstring(raw)
        doc = root(member)
        if ext == '.docx':
            return '\n'.join(''.join(t.text or '' for t in p.iterfind('.//{*}t'))
                             for p in doc.iterfind('.//{*}p'))
        strings = ([''.join(t.itertext()) for t in root('xl/sharedStrings.xml')]
                   if 'xl/sharedStrings.xml' in archive.namelist() else [])
        lines = []
        for row in doc.iterfind('.//{*}row'):
            cells = []
            for c in row.iterfind('{*}c'):
                v = c.findtext('{*}v') or ''
                if c.get('t') == 's':
                    v = strings[int(v)]
                elif c.get('t') == 'inlineStr':
                    v = ''.join(t.text or '' for t in c.iterfind('.//{*}t'))
                cells.append(v[:500])
                if len(cells) >= 40:
                    break
            lines.append('\t'.join(cells))
            if len(lines) >= 200:
                break
        return '\n'.join(lines)


def preview_content(data, name):
    for signature, mime in [(b'%PDF-', 'application/pdf'), (b'\x89PNG\r\n\x1a\n', 'image/png'),
                            (b'\xff\xd8\xff', 'image/jpeg'), (b'GIF87a', 'image/gif'), (b'GIF89a', 'image/gif')]:
        if data.startswith(signature):
            return data, mime
    if data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return data, 'image/webp'
    ext = Path(name).suffix.lower()
    if ext in ('.txt', '.csv', '.md', '.log'):
        return data[:250000], 'text/plain'
    if ext in ('.docx', '.xlsx'):
        try:
            content = office_text(data, ext)
            if content:
                return content[:250000].encode(), 'text/plain'
        except Exception:
            pass  # Corrupt or unsupported Office file remains download-only.
    return b'', 'application/octet-stream'
