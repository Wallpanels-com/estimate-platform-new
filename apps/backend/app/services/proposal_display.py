"""Presentation-only visibility; saved scope, quantities and prices stay intact."""
from dataclasses import dataclass
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re


@dataclass(frozen=True)
class DisplayOptions:
    show_prices: bool = True
    show_grand_total: bool = True
    show_calculations: bool = True


def display_options(estimate):
    layout = getattr(estimate, 'pdf_layout', None)
    values = layout.get('presentation_options') if isinstance(layout, dict) else None
    values = values if isinstance(values, dict) else {}
    return DisplayOptions(**{key: values.get(key) is not False for key in DisplayOptions.__dataclass_fields__})


def select_display_options(estimate, changes):
    layout = dict(getattr(estimate, 'pdf_layout', None) or {})
    values = vars(display_options(estimate)) | changes
    layout['presentation_options'] = values
    estimate.pdf_layout = layout


# Strip arithmetic only when a measurement unit or currency identifies pricing.
# Product dimensions such as "2 x 4 lumber" and material codes remain verbatim.
_NUMBER = r'\d[\d,]*(?:\.\d+)?'
_UNIT = r'(?:square\s*(?:feet|foot)|sq\.?\s*ft\.?|linear(?:\s*(?:feet|foot))?|lin\.?\s*ft\.?|SF|LF|SQFT|ft²|feet|foot|ft|ea|pcs?|units?)'
_RATE = rf'\$?\s*{_NUMBER}(?:\s*/\s*{_UNIT})?'
_ADD_ON = rf'\s*(?:\+|plus)\s*\$?\s*{_NUMBER}(?!\w|\.\d|\s*{_UNIT}\b)'
_FORMULA = re.compile(
    rf'(?<![\w.])(?:(?:{_NUMBER}\s*{_UNIT}|{_UNIT}\s*{_NUMBER})\s*[×x*]\s*{_RATE}'
    rf'|{_NUMBER}\s*[×x*]\s*\$\s*{_NUMBER})(?!\w|\.\d)'
    rf'(?:{_ADD_ON})*(?:\s*=\s*\$?\s*{_NUMBER})?', re.I)
_UNIT_PRICE = re.compile(rf'(?<!\w){_NUMBER}\s*{_UNIT}\s*\|\s*Unit price:\s*{_RATE}', re.I)
_MONEY = r'(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?'
_FIXED_BREAKDOWN = re.compile(
    rf'(?<![\w.])({_NUMBER}\s*{_UNIT})\s*[×x*]\s*\$?\s*({_MONEY})\s*(?:\+|plus)\s*\$?\s*({_MONEY})$', re.I)


def without_calculations(value):
    value = str(value or '')
    # A dimension ending in another unit is not a quantity × rate expression.
    def remove(match):
        tail = value[match.end():]
        return match.group() if re.match(rf'\s*{_UNIT}\b', tail, re.I) else ''
    cleaned = _FORMULA.sub(remove, value)
    cleaned = _UNIT_PRICE.sub('', cleaned)
    cleaned = re.sub(r'\(\s*\)', '', cleaned)
    cleaned = re.sub(r'\s*[-–—|·]\s*(?=[-–—|·]|$)', '', cleaned)
    cleaned = re.sub(r'^[\s\-–—|·]+|[\s\-–—|·]+$', '', cleaned)
    return re.sub(r'[ \t]{2,}', ' ', cleaned).strip()


def without_prices(value):
    """Remove recognizable monetary text while preserving dimensions and quantities."""
    value = str(value or '')
    def quantity(match):
        tail = value[match.end():]
        if re.match(rf'\s*{_UNIT}\b', tail, re.I):
            return match.group()  # 2 ft x 8 ft is a dimension.
        return re.split(r'[×xX*]', match.group(), maxsplit=1)[0].strip()
    cleaned = _FORMULA.sub(quantity, value)
    cleaned = re.sub(rf'(?:\bat\s+|\bunit price:\s*)?[$€£]\s*{_NUMBER}(?:\s*(?:per|/)\s*{_UNIT})?(?:\s+(?:total|each|apiece)\b)?', '', cleaned, flags=re.I)
    cleaned = re.sub(rf'{_NUMBER}\s*(?:USD|EUR|GBP)\b', '', cleaned, flags=re.I)
    cleaned = re.sub(r'\(\s*\)', '', cleaned)
    cleaned = re.sub(r'\s*[-–—|·]\s*(?=[-–—|·]|$)', '', cleaned)
    cleaned = re.sub(r'\s*[-–—|·]\s*([.,;:]?)(?=$)', r'\1', cleaned)
    return re.sub(r'[ \t]{2,}', ' ', cleaned).strip(' -–—|·')


def quantity_detail(item):
    if str(getattr(item, 'calc_type', '')).lower() in ('fixed', 'manual') and getattr(item, 'quantity', None) in (None, 1):
        return ''
    try:
        quantity = Decimal(str(item.quantity))
        if not quantity.is_finite() or quantity <= 0:
            return ''
    except (AttributeError, InvalidOperation, ValueError, TypeError):
        return ''
    value = format(quantity, 'f')
    if '.' in value:
        value = value.rstrip('0').rstrip('.')
    return f"{value} {getattr(item, 'unit', None) or ''}".strip()


def price_free_detail(item, include_description=True):
    description = str(getattr(item, 'description', None) or '') if include_description else ''
    quantity = quantity_detail(item)
    if quantity and re.search(rf'(?<![\w.]){re.escape(quantity)}(?!\w)', description, re.I):
        quantity = ''
    return ' · '.join(v for v in (description, quantity) if v)


def item_caption(item):
    """Use current structured fields, not stale arithmetic typed into a name."""
    return without_calculations(item.name) or str(item.name or 'Scope item')


def _fixed_amount(item):
    kind = str(getattr(item, 'calc_type', '') or '').lower()
    if kind != 'manual':
        return kind == 'fixed'
    unit = str(getattr(item, 'unit', None) or '').strip()
    qty = getattr(item, 'quantity', None)
    if qty is None and getattr(item, 'unit_price', None) is None:
        return True
    return qty in (None, 1) and unit in ('', 'ea')


def fixed_description(item):
    """A fixed price has no generated equation to replace the author's breakdown."""
    if (not _fixed_amount(item) or getattr(item, 'is_tbd', False)
            or getattr(item, '_hide_prices', False) or getattr(item, '_hide_calculations', False)):
        return ''
    text = str(getattr(item, 'description', None) or '').strip()
    # Some estimates put the complete calculation after the name instead.
    # Keep a non-empty description authoritative and never print it twice.
    if text:
        match = _FIXED_BREAKDOWN.fullmatch(text)
        if not match:
            # Ordinary notes retain the usual fixed amount label.
            return text if _FORMULA.search(text) or _UNIT_PRICE.search(text) else ''
    else:
        match = _FIXED_BREAKDOWN.search(str(item.name).strip())
        if not match or not match.start():
            return ''
    # Format only standalone expressions. Never evaluate them or change saved totals.
    measured, rate, extra = match.groups()

    def dollars(value):
        return '$' + format(Decimal(value.replace(',', '')), ',f')

    return f'{measured} × {dollars(rate)} + {dollars(extra)}'


def calculation_detail(item, displayed_amount):
    """A truthful, display-only quantity/rate annotation for Pre and Final.

    Saved totals are authoritative. Never turn a manual price into an invented
    unit rate. Final uses its allocated, adjusted cents; Pre passes its own
    displayed amount (its existing discount-only pricing remains unchanged).
    """
    if getattr(item, '_hide_prices', False):
        return quantity_detail(item)
    if getattr(item, '_hide_calculations', False):
        return ''

    def decimal(value):
        try:
            result = Decimal(str(value))
            return result if result.is_finite() else None
        except (InvalidOperation, ValueError, TypeError):
            return None

    qty = decimal(getattr(item, 'quantity', None))
    rate = decimal(getattr(item, 'unit_price', None))
    saved = decimal(getattr(item, 'total_price', None))
    amount = decimal(displayed_amount)
    unit = str(getattr(item, 'unit', None) or '').strip()
    # Plain fixed amounts need no artificial "1 × price" equation.
    if _fixed_amount(item):
        return '' if getattr(item, 'is_tbd', False) else 'Fixed amount'
    if qty is None or qty <= 0:
        return '' if getattr(item, 'is_tbd', False) else 'Agreed amount'
    quantity = format(qty, 'f')
    if '.' in quantity:
        quantity = quantity.rstrip('0').rstrip('.')
    measured = f'{quantity}{" " + unit if unit else ""}'
    if getattr(item, 'is_tbd', False):
        return measured
    if rate is None or saved is None or amount is None or rate < 0:
        return measured + ' · Agreed amount'
    # Compare exactly as the renderer formats currency; preserve manual totals.
    if format(qty * rate, '.2f') != format(saved, '.2f'):
        return measured + ' · Agreed amount'
    target = Decimal(format(amount, '.2f'))
    effective = target / qty
    for places in range(2, 7):
        shown = effective.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
        if format(qty * shown, '.2f') == format(target, '.2f'):
            value = format(shown, f',.{places}f')
            if places > 2:
                value = value.rstrip('0')
            return f'{measured} × ${value}'
    # Extreme fractional quantities may not admit a short, accurate rate.
    return measured + ' · Adjusted amount'


class _View:
    def __init__(self, source):
        self._source = source

    def __getattr__(self, name):
        return getattr(self._source, name)


class _NamedItem(_View):
    @property
    def name(self):
        custom = str(getattr(self._source, 'presentation_name', None) or '').strip()
        return custom or self._source.name


class _Item(_NamedItem):
    _hide_calculations = True

    @property
    def name(self):
        return without_calculations(super().name) or 'Scope item'

    @property
    def description(self):
        return without_calculations(getattr(self._source, 'description', None))


class _PriceFreeItem(_NamedItem):
    _hide_prices = True
    _hide_calculations = False

    @property
    def name(self):
        return without_prices(super().name) or 'Scope item'

    @property
    def description(self):
        return without_prices(getattr(self._source, 'description', None))

    @property
    def section(self):
        return without_prices(getattr(self._source, 'section', None)) or 'General'


def presentation_view(estimate):
    options = display_options(estimate)
    # Reuse item proxies across zone/direct collections, including fixtures with
    # no database IDs. Pricing still sees the exact original numeric fields.
    items = {}
    def item(source):
        kind = _PriceFreeItem if not options.show_prices else (_NamedItem if options.show_calculations else _Item)
        return items.setdefault(id(source), kind(source))
    view = _View(estimate)
    view.zones = []
    for source in getattr(estimate, 'zones', []) or []:
        zone = _View(source)
        zone._hide_prices = not options.show_prices
        if not options.show_prices:
            zone.label = without_prices(source.label)
            zone._presentation_notes = [without_prices(n) for n in getattr(source, '_presentation_notes', [])]
        zone.line_items = [item(i) for i in source.line_items]
        view.zones.append(zone)
    view.line_items = [item(i) for i in getattr(estimate, 'line_items', []) or []]
    return view
