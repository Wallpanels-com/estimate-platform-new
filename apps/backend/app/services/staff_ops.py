"""Read-through staff directory with durable, versioned local overrides."""
import hashlib
import json
from collections import Counter

from sqlalchemy import select

from app.models.staff_ops import RosterEdit
from app.services.hr_preview import get_section

FIELDS = {
    'name': 'Сотрудник', 'status': 'Статус', 'title': 'Должность', 'department': 'Отдел',
    'location': 'Местоположение', 'employment': 'Занятость', 'start_date': 'Дата выхода',
    'end_date': 'Дата окончания', 'working_hours': 'Рабочее время', 'phone': 'Контакт', 'email': 'Email',
}


def columns(office):
    result = []
    for key, label in FIELDS.items():
        if office == 'miami':
            label = {'location': 'Штат', 'employment': 'Тип'}.get(key, label)
        result.append({'key': key, 'label': label,
                       'type': 'date' if key.endswith('_date') else 'status' if key == 'status' else 'text'})
    return result


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def fields(row):
    return {k: str(row.get(k) or '').strip() for k in FIELDS}


def source_identity(row, office):
    # Row numbers change after inserts and sorting. Scope even identical names by
    # worksheet and corroborating contact. Ambiguous identities are never merged.
    identity = [office, row.get('source_tab'), row.get('name'),
                row.get('email') or row.get('phone') or row.get('start_date')]
    return digest([' '.join(str(k or '').casefold().split()) for k in identity])


def roster_rows(source, edits, office):
    saved = {e.key: e for e in edits if e.office == office}
    keys = [source_identity(r, office) for r in source]
    counts = Counter(keys)

    def combine(key, row, saved_row):
        row = row.copy()
        if saved_row:
            row.update(saved_row.changes)
        if not row.get('id'):
            row['id'] = key
        return {**row, 'staff_key': key, 'staff_version': saved_row.version if saved_row else 0,
                'archived': bool(saved_row and saved_row.archived),
                'staff_stamp': digest(fields(row))}

    managed = []
    for row, key in zip(source, keys):
        if counts[key] > 1:
            # Require a unique second fingerprint. Indistinguishable source
            # duplicates cannot safely be targeted by an edit.
            key = digest([key, fields(row)])
        managed.append(combine(key, row, saved.pop(key, None)))
    local = [combine(key, item.baseline, item) for key, item in saved.items()]
    return local + managed


def active_rows(rows):
    return [r for r in rows if not r.get('archived')]


def status_counts(rows):
    return Counter(str(r.get('status') or '').lower() for r in active_rows(rows))


def project_staff(payload, edits, office='main'):
    rows = roster_rows(payload['rows'], edits, office)
    counts = status_counts(rows)
    return {
        **payload, 'rows': rows, 'columns': payload.get('columns') or columns(office),
        'state': 'ready' if rows and payload.get('state') in ('error', 'unavailable') else payload.get('state', 'ready'),
        'metrics': [
            {'label': 'Активных', 'value': counts['active']},
            {'label': 'На паузе', 'value': counts['paused']},
            {'label': 'Неактивных', 'value': counts['inactive']},
            {'label': 'Всего в реестре', 'value': sum(counts.values())},
        ],
    }


def project_section(path, section, edits):
    payload = get_section(path, section)
    if section == 'employees':
        return project_staff(payload, edits)
    if not edits or section not in ('overview', 'analytics'):
        return payload
    rows = active_rows(roster_rows(get_section(path, 'employees')['rows'], edits, 'main'))
    if section == 'analytics':
        for row in payload['rows']:
            if row.get('id') == 'employees':
                row['value'] = len(rows)
        return payload
    counts = status_counts(rows)
    departments = Counter((r.get('department') or 'Отдел не указан') for r in rows
                          if str(r.get('status')).lower() == 'active')
    payload['rows'] = [{'id': f'department:{i}', 'kind': 'department', 'name': name,
                        'count': count, 'detail': 'Активные сотрудники'}
                       for i, (name, count) in enumerate(departments.most_common())] + [
        r for r in payload['rows'] if r.get('kind') != 'department']
    for metric in payload['metrics']:
        if metric['label'] == 'Активные сотрудники':
            metric['value'] = counts['active']
        elif metric['label'] == 'На паузе':
            metric['value'] = counts['paused']
    return payload


async def saved_edits(db, office):
    result = await db.scalars(select(RosterEdit).where(RosterEdit.office == office)
                              .order_by(RosterEdit.updated_at.desc(), RosterEdit.key))
    return result.all()
