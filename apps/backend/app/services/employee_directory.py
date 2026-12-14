"""Read-only, per-account projection from the same employee register as HR."""
import json
from pathlib import Path
import re

from app.core.config import settings
from app.services.hr_avatars import contact_handle
from app.services.hr_preview import get_section
from app.services.hr_preview_sources import EMPLOYEES_ID

_EMAIL = re.compile(r'[^\s@]+@[^\s@]+\.[^\s@]+')
_COUNTRIES = {'ua': 'Украина', 'usa': 'США', 'poland': 'Польша', 'türkiye': 'Турция',
              'europe': 'Европа', 'another': ''}


def _value(row, field):
    value = row.get(field)
    return value.strip() if isinstance(value, str) else ''


def resolve_employee(rows, user_id, login, bindings, *, allow_email):
    """Only a server-side link or a unique managed login identifies a person.
    The avatar picker, contact form, row number and display name are never IDs.
    """
    rows = [r for r in rows if r.get('source_id') == EMPLOYEES_ID and r.get('source_tab') == 'Main']
    if not isinstance(bindings, dict):
        return None
    account = str(user_id)
    if account in bindings:
        handle = bindings[account]
        if not isinstance(handle, str) or not re.fullmatch(r'[a-z0-9_]{3,32}', handle):
            return None
        if list(bindings.values()).count(handle) != 1:
            return None
        matches = [r for r in rows if contact_handle(r.get('phone')) == handle]
    elif allow_email and login and _EMAIL.fullmatch(login):
        matches = [r for r in rows if _value(r, 'email').casefold() == login.casefold()]
        if matches and contact_handle(matches[0].get('phone')) in bindings.values():
            return None
    else:
        return None
    if len(matches) != 1:
        return None
    row = matches[0]
    if _value(row, 'status').casefold() not in {'active', 'paused'}:
        return None
    contact = _value(row, 'phone')
    handle = contact_handle(contact)
    if handle:
        contact = re.sub('@' + re.escape(handle) + r'(?!\w)', '', contact, flags=re.I).strip(' \n\r\t,;')
    phone = contact if re.fullmatch(r'\+?[0-9() .-]{6,40}', contact) and len(re.sub(r'\D', '', contact)) >= 6 else ''
    email = _value(row, 'email')
    location = _value(row, 'location')
    return {
        'display_name': _value(row, 'name')[:120],
        'contact_email': email if len(email) <= 254 and _EMAIL.fullmatch(email) else '',
        'location': _COUNTRIES.get(location.casefold(), location)[:160],
        'phone': phone, 'telegram': handle or '',
        **{key: _value(row, key)[:160] for key in ('department', 'title', 'start_date', 'employment')},
    }


def directory_entry(user_id, login):
    if not settings.HR_PREVIEW_SYNC_ENABLED:
        return None
    try:
        bindings = json.loads(settings.EMPLOYEE_DIRECTORY_HANDLES or '{}')
    except ValueError:
        return None
    path = settings.HR_PREVIEW_SNAPSHOT_PATH or Path(settings.STORAGE_PATH) / 'hr-preview' / 'snapshot.json'
    data = get_section(path, 'employees')
    return resolve_employee(data['rows'], user_id, login, bindings,
                            allow_email=not settings.ALLOW_SELF_REGISTRATION)


def with_directory(state, entry):
    if not entry:
        return state
    profile = dict(state['profile'])
    for key in ('display_name', 'phone', 'location', 'contact_email'):
        if not profile.get(key):
            profile[key] = entry[key]
    if 'avatar_handle' not in profile and entry['telegram']:
        profile['avatar_handle'] = entry['telegram']
    return {**state, 'profile': profile, 'directory': entry}
