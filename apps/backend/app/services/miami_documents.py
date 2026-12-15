"""Private, reviewed Drive references. Never match people by name or row position."""
from collections import Counter
from functools import lru_cache
from typing import Annotated

from fastapi import HTTPException
from pydantic import BaseModel, Field

from app.core.config import settings
from app.services.hr_documents import ID
from app.services.miami_roster import read_miami
from app.services.staff_files import configured
from app.services.staff_ops import roster_rows

DriveID = Annotated[str, Field(pattern=f'^{ID}$')]
FOLDERS = 'https://drive.google.com/drive/folders/'


class Reference(BaseModel):
    id: DriveID
    name: str = Field(min_length=1, max_length=255)


class Group(BaseModel):
    key: str | None = Field(default=None, pattern='^[a-f0-9]{64}$')
    folder: DriveID | None = None
    label: str = Field(default='', max_length=120)
    files: list[Reference]


class Index(BaseModel):
    root: DriveID
    groups: list[Group]


@lru_cache(maxsize=1)
def read_index(value, unassigned):
    if not value and not unassigned:
        return None
    try:
        index = Index.model_validate_json(value)
        # The two server settings are separate to fit the deployment provider's per-value limit.
        if unassigned:
            other = Index.model_validate_json(unassigned)
            if other.root != index.root or any(group.key for group in other.groups):
                raise ValueError('Unexpected unassigned Drive references')
            index.groups.extend(other.groups)
        ids = {index.root}
        for group in index.groups:
            for ident in [group.folder, *(f.id for f in group.files)]:
                if ident is not None:
                    if ident in ids:
                        raise ValueError('Repeated Drive reference')
                    ids.add(ident)
        return index
    except ValueError:
        # Do not log the validation error, which may include private metadata.
        raise HTTPException(503, 'Проверьте список документов Майами.') from None


def project(directory, edits, local):
    index = read_index(settings.HR_MIAMI_DOCUMENTS_INDEX, settings.HR_MIAMI_DOCUMENTS_UNASSIGNED)
    try:
        source = read_miami(directory)
    except ValueError:
        raise HTTPException(503, 'Не удалось загрузить реестр Майами.') from None
    staff = roster_rows(source['rows'], edits, 'miami')
    counts = Counter(r['staff_key'] for r in staff)
    rows = []
    targets = {}
    for person in staff:
        key = person['staff_key']
        unique = counts[key] == 1
        row = {'id': key if unique else f'ambiguous-{len(rows)}', 'office': 'miami',
               'employee_name': person['name'], 'drive_files': [], 'local_files': []}
        if unique:
            row.update(staff_key=key, local_files=local.get(key, []))
            targets[key] = row
        rows.append(row)

    unassigned = []
    if index:
        for group in index.groups:
            target = targets.get(group.key)
            if target is None:
                target = {'id': f'folder-{len(unassigned)}', 'employee_name': group.label or 'Без привязки',
                          'office': 'miami', 'drive_files': []}
                unassigned.append(target)
            if group.folder:
                target['url'] = FOLDERS + group.folder
            target['drive_files'].extend(f.model_dump() for f in group.files)

    return {'schema_version': 1, 'section': 'documents', 'office': 'miami', 'can_view_staff_files': True,
            'rows': rows, 'unassigned': unassigned, 'columns': [], 'sources': [], 'metrics': [], 'notices': [],
            'state': 'ready', 'mode': 'snapshot', 'stale': source.get('stale', False),
            'can_upload_files': configured(), 'employee_folder_url': FOLDERS + index.root if index else None}
