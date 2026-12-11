"""Opt-in work-group headings shared by authorized estimate collaborators."""
from pydantic import BaseModel, ConfigDict, StrictBool
from .page_access import allowed_pages
from .photo_pair_trial import can_read
from .proposal_display import _View

KEY = 'work_groups_owner_trial'
# Retain the stored key and response field so existing trial choices survive.


class WorkGroupsInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: StrictBool


def available(user, estimate):
    identity = getattr(user, '_portal_profile', None)
    return bool(getattr(user, 'is_active', False)
                and not getattr(user, 'deleted_at', None)
                and 'estimates' in allowed_pages(user)
                and (identity is None or identity.get('module') in (None, 'estimating'))
                and getattr(estimate, 'type', None) in ('pre', 'final')
                and not getattr(estimate, 'deleted_at', None)
                and can_read(getattr(estimate, 'pdf_layout', None), user))


def snapshot(estimate, user):
    if not available(user, estimate):
        return None
    saved = (getattr(estimate, 'pdf_layout', None) or {}).get(KEY, {})
    return {'enabled': saved.get('enabled') is True}


def select_groups(estimate, enabled):
    layout = dict(estimate.pdf_layout or {})
    if enabled:
        layout[KEY] = {'enabled': True}
    else:
        layout.pop(KEY, None)
    estimate.pdf_layout = layout or None


def presentation_view(estimate, user):
    state = snapshot(estimate, user)
    if not state or not state['enabled']:
        return estimate
    view = _View(estimate)
    view._show_work_groups = True
    view.zones = []
    for source in estimate.zones:
        zone = _View(source)
        zone._show_work_groups = True
        view.zones.append(zone)
    return view


def grouped_items(items):
    """Match the editor: first-seen group order, sorted positions within groups."""
    groups = {}
    for item in sorted(items, key=lambda item: item.sort_order):
        label = str(getattr(item, 'section', None) or '').strip() or 'General'
        groups.setdefault(label, []).append(item)
    return groups.items()


def heading(label):
    return label.rstrip().rstrip(':').rstrip() + ':'
