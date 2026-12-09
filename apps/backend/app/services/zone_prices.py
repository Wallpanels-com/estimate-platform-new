"""Explicit all-in zone prices, independent of item calculations and taxes."""
from copy import deepcopy
from decimal import Decimal
from pydantic import BaseModel, ConfigDict, StrictBool
from .manual_total_trial import ManualTotalInput, available
from .proposal_display import _View

KEY = 'zone_price_presentation'


class ModeInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: StrictBool


def settings(estimate):
    return (getattr(estimate, 'pdf_layout', None) or {}).get(KEY, {})


def enabled(estimate):
    return settings(estimate).get('enabled') is True


def snapshot(estimate, user=None):
    if user is not None and not available(user, estimate):
        return None
    saved = settings(estimate).get('prices', {})
    prices = {str(z.id): saved.get(str(z.id), {'amount': None}) for z in estimate.zones}
    missing = [key for key, value in prices.items() if value.get('amount') is None]
    lower = sum((Decimal(v['amount']) for v in prices.values() if v.get('amount') is not None), Decimal(0))
    upper = sum((Decimal(v.get('upper') or v['amount']) for v in prices.values() if v.get('amount') is not None), Decimal(0))
    return {'enabled': enabled(estimate), 'prices': prices, 'lower': format(lower, '.2f'),
            'upper': format(upper, '.2f'), 'complete': bool(prices) and not missing, 'missing': missing}


def select_mode(estimate, data):
    estimate.pdf_layout = dict(estimate.pdf_layout or {}) | {KEY: dict(settings(estimate)) | {'enabled': data.enabled}}


def select_price(estimate, zone, data: ManualTotalInput):
    config = deepcopy(settings(estimate))
    valid = {str(z.id) for z in estimate.zones}
    prices = {key: value for key, value in config.get('prices', {}).items() if key in valid}
    if data.amount is None:
        prices.pop(str(zone.id), None)
    else:
        prices[str(zone.id)] = {'amount': format(data.amount, '.2f')}
        if data.upper is not None:
            prices[str(zone.id)]['upper'] = format(data.upper, '.2f')
    config['prices'] = prices
    estimate.pdf_layout = dict(estimate.pdf_layout or {}) | {KEY: config}


def remap(estimate, mapping):
    config = deepcopy(settings(estimate))
    config['prices'] = {mapping[key]: value for key, value in config.get('prices', {}).items() if key in mapping}
    return config


def presentation_view(estimate, user):
    if not enabled(estimate) or not available(user, estimate) or getattr(estimate, '_agreement_scope', False):
        return estimate
    values = snapshot(estimate)
    view = _View(estimate)
    view._zone_price_only = True
    view._zone_price_summary = values
    view._pre_range_summary = values  # Reserve range-width columns in the summary.
    view._manual_presentation_total = Decimal(values['lower']) if values['complete'] else None
    view._manual_presentation_upper = Decimal(values['upper']) if values['upper'] != values['lower'] and values['complete'] else None
    view.pdf_layout = dict(estimate.pdf_layout or {}) | {
        'presentation_options': {'show_prices': True, 'show_grand_total': True, 'show_calculations': False},
        'presentation_tax': {'enabled': False},
    }
    view.line_items = []
    view.zones = []
    for source in estimate.zones:
        zone = _View(source)
        value = values['prices'][str(source.id)]
        zone._zone_price_only = True
        zone._zone_price_missing = value.get('amount') is None
        zone._pre_exact = value.get('amount') or '0'
        zone._pre_range = {'lower': value['amount'], 'upper': value['upper']} if value.get('upper') is not None else None
        zone._presentation_notes = []
        zone.line_items = []
        zone._hide_prices = False
        view.zones.append(zone)
    return view
