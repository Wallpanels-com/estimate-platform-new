"""Private Drive file references. File content is served by Drive to the signed-in viewer."""
import json
import re
from pathlib import Path

from fastapi import HTTPException

from app.core.config import settings
from app.services.hr_preview import get_section
from app.services.hr_preview_refresh import atomic_json

ID = r'[a-zA-Z0-9_-]{15,140}'
FOLDER = re.compile(rf'https://drive\.google\.com/drive/(?:u/\d+/)?folders/({ID})(?:[/?#].*)?')


def index_path():
    return Path(settings.STORAGE_PATH) / 'hr-private' / 'document-index.json'


def folder_id(row):
    match = FOLDER.fullmatch(row.get('url') or '')
    return match[1] if match else None


def save_index(snapshot, folders, reader_id):
    allowed = {folder_id(row) for row in get_section(snapshot, 'documents')['rows']}
    if not isinstance(folders, dict) or not folders or not folders.keys() <= allowed:
        raise HTTPException(409, 'Проверьте папки по текущему реестру сотрудников.')
    clean = {}
    count = 0
    for key, files in folders.items():
        if not isinstance(files, list) or not files:
            raise HTTPException(422, 'Пустой список документов.')
        group = {}
        for pair in files:
            if not (isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], str)
                    and re.fullmatch(ID, pair[0]) and isinstance(pair[1], str)
                    and 0 < len(pair[1].strip()) <= 255 and pair[0] not in group):
                raise HTTPException(422, 'Проверьте названия и ссылки на документы.')
            group[pair[0]] = pair[1].strip()
        count += len(group)
        clean[key] = [{'id': fid, 'name': name} for fid, name in group.items()]
    atomic_json(index_path(), {'reader_id': str(reader_id), 'folders': clean})
    return {'folders': len(clean), 'files': count}


def is_document_reader(viewer_id, owner):
    if owner:
        return True
    try:
        index = json.loads(index_path().read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return False
    return bool(viewer_id and str(viewer_id) == index.get('reader_id'))


def attach_documents(payload, viewer_id, owner):
    try:
        index = json.loads(index_path().read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return payload
    if not owner and (not viewer_id or str(viewer_id) != index.get('reader_id')):
        return payload
    folders = index['folders']
    # Never modify the shared snapshot or include the list in the register export.
    return {**payload, 'rows': [{**row, 'drive_files': folders.get(folder_id(row), [])}
                                for row in payload['rows']]}
