"""Opt-in work-group headings for the owner's Anton Owner Test presentation."""
from pydantic import BaseModel, ConfigDict, StrictBool
from .page_access import can_use_owner_preview, allowed_pages
from .proposal_display import _View

KEY = 'work_groups_owner_trial'
# Deliberately pin the trial to the approved record, never a mutable title.
TRIAL_ESTIMATE_ID = '807afe33-90f9-486b-9c96-6d73e7fd3ee1'


class WorkGroupsInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: StrictBool


def available(user, estimate):
    return bool(can_use_owner_preview(user)
                and 'estimates' in allowed_pages(user)
                and getattr(estimate, 'type', None) in ('pre', 'final')
                and not getattr(estimate, 'deleted_at', None)
                and TRIAL_ESTIMATE_ID in (
                    str(getattr(estimate, 'id', '')),
                    str(getattr(estimate, 'source_estimate_id', ''))))


def snapshot(estimate, user):
    if not available(user, estimate):
        return None
    saved = (getattr(estimate, 'pdf_layout', None) or {}).get(KEY, {})
    return {'enabled': saved.get('enabled') is True and saved.get('owner') == str(user.id)}


def select_groups(estimate, user, enabled):
    layout = dict(estimate.pdf_layout or {})
    if enabled:
        layout[KEY] = {'enabled': True, 'owner': str(user.id)}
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
