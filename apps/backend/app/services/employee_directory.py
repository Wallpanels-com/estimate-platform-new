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
    return directory_entries([(user_id, login)]).get(user_id)


def directory_entries(accounts):
    """Use one consistent register snapshot for a group of authorized accounts."""
    if not settings.HR_PREVIEW_SYNC_ENABLED:
        return {}
    try:
        bindings = json.loads(settings.EMPLOYEE_DIRECTORY_HANDLES or '{}')
    except ValueError:
        return {}
    path = settings.HR_PREVIEW_SNAPSHOT_PATH or Path(settings.STORAGE_PATH) / 'hr-preview' / 'snapshot.json'
    data = get_section(path, 'employees')
    return {
        uid: resolve_employee(data['rows'], uid, login, bindings,
                              allow_email=not settings.ALLOW_SELF_REGISTRATION)
        for uid, login in accounts
    }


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


def colleague_handles(accounts):
    """Resolve display thumbnails only. These matches never authorize profile or file access."""
    from collections import Counter, defaultdict

    try:
        bindings = json.loads(settings.EMPLOYEE_DIRECTORY_HANDLES or '{}')
    except ValueError:
        return {}
    if not settings.HR_PREVIEW_SYNC_ENABLED or not isinstance(bindings, dict):
        return {}
    path = settings.HR_PREVIEW_SNAPSHOT_PATH or Path(settings.STORAGE_PATH) / 'hr-preview' / 'snapshot.json'
    rows = get_section(path, 'employees')['rows']

    # The roster uses both first-last and last-first order. Match only two
    # complete tokens, allowing known variants of the given name. No fuzzy
    # surname, substring or single-token matching.
    variants = {'igor': 'ihor', 'anthony': 'anton', 'yuriy': 'yurii',
                'katherina': 'kateryna', 'kate': 'kateryna', 'mary': 'mariia'}

    def portrait_name(name):
        tokens = (name or '').casefold().split()
        if len(tokens) != 2:
            return None
        return tuple(sorted(variants.get(t, t) for t in tokens))

    active = defaultdict(list)
    emails = set()
    for row in rows:
        if row.get('source_id') != EMPLOYEES_ID or row.get('source_tab') != 'Main':
            continue
        emails.add(_value(row, 'email').casefold())
        if _value(row, 'status').casefold() in ('active', 'paused'):
            active[portrait_name(_value(row, 'name'))].append(contact_handle(row.get('telegram') or row.get('phone')))
    counts = Counter(portrait_name(name) for _, _, name in accounts)
    result, candidates = {}, {}
    for user_id, login, name in accounts:
        entry = resolve_employee(rows, user_id, login, bindings, allow_email=not settings.ALLOW_SELF_REGISTRATION)
        if entry:
            if entry['telegram']:
                result[str(user_id)] = entry['telegram']
            continue
        key = portrait_name(name)
        if (key and not settings.ALLOW_SELF_REGISTRATION and str(user_id) not in bindings
                and (login or '').casefold() not in emails and counts[key] == 1 and len(active[key]) == 1):
            candidates[str(user_id)] = active[key][0]
    taken = set(result.values()) | {h for h in bindings.values() if isinstance(h, str)}
    usage = Counter(candidates.values())
    return {**result, **{uid: h for uid, h in candidates.items() if h and h not in taken and usage[h] == 1}}
