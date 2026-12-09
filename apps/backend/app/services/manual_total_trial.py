"""Private presentation-only total for Dmitry's explicitly selected Pre-estimate."""
from decimal import Decimal
from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field
from .page_access import can_use_owner_preview
from .proposal_display import _View

KEY = 'manual_total_owner_trial'
USER_ID = 'e59e7e56-883c-4767-9331-804a46d1664b'
ESTIMATE_ID = '807afe33-90f9-486b-9c96-6d73e7fd3ee1'


class ManualTotalInput(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    # Null restores the original presentation; zero is an intentional total.
    amount: Annotated[Decimal, Field(ge=0, le=Decimal('999999999.99'), decimal_places=2)] | None


def available(user, estimate):
    return bool(can_use_owner_preview(user)
                and str(getattr(user, 'id', '')) == USER_ID
                and str(getattr(estimate, 'id', '')) == ESTIMATE_ID
                and getattr(estimate, 'type', None) == 'pre'
                and not getattr(estimate, 'deleted_at', None))


def snapshot(estimate, user):
    if not available(user, estimate):
        return None
    saved = (getattr(estimate, 'pdf_layout', None) or {}).get(KEY, {})
    amount = saved.get('amount') if saved.get('user_id') == USER_ID else None
    return {'amount': amount}


def select_total(estimate, data):
    layout = dict(estimate.pdf_layout or {})
    if data.amount is None:
        layout.pop(KEY, None)
    else:
        layout[KEY] = {'user_id': USER_ID, 'amount': format(data.amount, '.2f')}
    estimate.pdf_layout = layout or None


def presentation_view(estimate, user):
    value = snapshot(estimate, user)
    if value is None or value['amount'] is None:
        return estimate
    view = _View(estimate)
    view._manual_presentation_total = Decimal(value['amount'])
    view._pre_range_summary = None
    # This is an exact all-in presentation total. Stored taxes, prices and
    # shared visibility settings remain untouched for every other viewer.
    view.pdf_layout = dict(estimate.pdf_layout or {}) | {
        'presentation_options': {'show_prices': False, 'show_grand_total': True, 'show_calculations': False},
        'presentation_tax': {'enabled': False},
    }
    return view
