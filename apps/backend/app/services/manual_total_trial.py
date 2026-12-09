"""Shared presentation-only totals for authorized estimate collaborators."""
from decimal import Decimal
from typing import Annotated
from pydantic import BaseModel, ConfigDict, Field, model_validator
from .page_access import allowed_pages
from .proposal_display import _View

KEY = 'manual_total_owner_trial'
# Keep the original storage key so saved trial amounts survive the rollout.


Price = Annotated[Decimal, Field(ge=0, le=Decimal('999999999.99'), decimal_places=2)]


class ManualTotalInput(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    # Null restores the original presentation; zero is an intentional total.
    amount: Price | None
    upper: Price | None = None

    @model_validator(mode='after')
    def valid_range(self):
        if self.upper is not None and (self.amount is None or self.upper <= self.amount):
            raise ValueError('The upper price must be greater than the lower price.')
        return self


def available(user, estimate):
    identity = getattr(user, '_portal_profile', None)
    return bool(getattr(user, 'is_active', False)
                and 'estimates' in allowed_pages(user)
                and (identity is None or identity.get('module') in (None, 'estimating'))
                and getattr(estimate, 'type', None) in ('pre', 'final')
                and not getattr(estimate, 'deleted_at', None))


def snapshot(estimate, user):
    if not available(user, estimate):
        return None
    saved = (getattr(estimate, 'pdf_layout', None) or {}).get(KEY, {})
    amount = saved.get('amount')
    return {'amount': amount} | ({'upper': saved['upper']} if amount is not None and saved.get('upper') is not None else {})


def select_total(estimate, data):
    layout = dict(estimate.pdf_layout or {})
    if data.amount is None:
        layout.pop(KEY, None)
    else:
        layout[KEY] = {'amount': format(data.amount, '.2f')}
        if data.upper is not None:
            layout[KEY]['upper'] = format(data.upper, '.2f')
    estimate.pdf_layout = layout or None


def presentation_view(estimate, user):
    value = snapshot(estimate, user)
    if value is None or value['amount'] is None:
        return estimate
    view = _View(estimate)
    view._manual_presentation_total = Decimal(value['amount'])
    view._manual_presentation_upper = Decimal(value['upper']) if value.get('upper') is not None else None
    view._pre_range_summary = None
    # Every authorized viewer gets the same exact all-in PDF total. Stored
    # taxes, prices and original visibility settings remain available on reset.
    view.pdf_layout = dict(estimate.pdf_layout or {}) | {
        'presentation_options': {'show_prices': False, 'show_grand_total': True, 'show_calculations': False},
        'presentation_tax': {'enabled': False},
    }
    return view


def total_label(estimate):
    lower = getattr(estimate, '_manual_presentation_total', None)
    if lower is None:
        return None
    upper = getattr(estimate, '_manual_presentation_upper', None)
    return f'${lower:,.2f}' + (f' – ${upper:,.2f}' if upper is not None else '')
