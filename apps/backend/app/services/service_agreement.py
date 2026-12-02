"""Shared Service Agreements with explicit, frozen estimate snapshots.

Drafts and versions live with the estimate. Exports never refresh fields,
prices or attachments; access follows the existing estimate permissions.
"""
from copy import deepcopy
from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
from functools import lru_cache
from hashlib import sha256
from html import escape
from pathlib import Path
from typing import Literal
import json
import re
import tempfile
import uuid

from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator, model_validator
from pypdf import PdfReader, PdfWriter
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak

from app.core.config import settings

LEGACY_PROJECT = '807afe33-90f9-486b-9c96-6d73e7fd3ee1'
# Retain the persisted key and capability flag for existing drafts/clients.
KEY = 'service_agreement_pilot'
ASSETS = Path(__file__).resolve().parents[2] / 'assets/agreements'


def available(user, estimate=None):
    from .page_access import allowed_pages
    if not getattr(user, 'is_active', False):
        return False
    identity = getattr(user, '_portal_profile', None)
    if identity is not None and identity.get('module') not in (None, 'estimating'):
        return False
    pages = set(allowed_pages(user))
    if estimate is None or getattr(estimate, 'type', None) == 'quick':
        return bool(pages.intersection({'estimates', 'quick_estimate'}))
    return 'estimates' in pages


@lru_cache(maxsize=1)
def template():
    return json.loads((ASSETS / 'service-agreement.json').read_text())


def amount(value):
    return Decimal(str(value or '0')).quantize(Decimal('.01'), rounding=ROUND_HALF_UP)


def dollars(value):
    return f'${amount(value):,.2f}'


class PaymentDraft(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    title: str = Field(default='', max_length=200)
    percent: str | Decimal = '0'
    mode: Literal["percent", "amount"] = "percent"
    amount: str | Decimal = '0'
    condition: str = Field(default='', max_length=3000)


    @field_validator('percent', 'amount')
    @classmethod
    def draft_number_length(cls, value):
        if len(str(value)) > 30:
            raise ValueError('Amount is too long.')
        return value


class Payment(PaymentDraft):
    title: str = Field(min_length=1, max_length=200)
    percent: Decimal = Field(default=Decimal(0), ge=0, le=100, decimal_places=4)
    amount: Decimal = Field(default=Decimal(0), ge=0, le=Decimal("999999999999.99"), decimal_places=2)


class FieldsDraft(BaseModel):
    model_config = ConfigDict(extra='forbid')
    client: str = Field(default='', max_length=500)
    address: str = Field(default='', max_length=1500)
    date: str = Field(default='', max_length=100)
    total: str = Field(default='', max_length=30)
    deposit: str = Field(default='', max_length=30)
    deposit_date: str = Field(default='', max_length=100)
    deposit_reference: str = Field(default='', max_length=300)
    credit_stage: int = Field(default=0, ge=0, le=11)


class Fields(FieldsDraft):
    @field_validator('total', 'deposit')
    @classmethod
    def money_value(cls, value):
        if value == '':
            return value
        if not re.fullmatch(r'\d{1,12}(?:\.\d{1,2})?', value):
            raise ValueError('Use a non-negative amount with at most two decimals.')
        return value


def default_payments():
    return [Payment(title=title, percent=p, condition=c) for p, title, c in [
        (10, 'Project Confirmation Fee', 'Due upon signing the Agreement. Non-refundable (except as expressly stated in Section 3.5).'),
        (50, 'Production Deposit', 'Due upon signing Exhibit B – Final Approval Form.'),
        (30, 'First Delivery Payment', 'Due upon the first delivery of Materials to the Project site. This payment must be received and confirmed before further deliveries, installation steps, or continuation of on-site work.'),
        (10, 'Final Balance (Substantial Completion Payment)', 'Due upon substantial completion of the Project.'),
    ]]


class DocumentDraft(BaseModel):
    model_config = ConfigDict(extra='forbid')
    enabled: StrictBool = False
    fields: FieldsDraft = Field(default_factory=FieldsDraft)
    payments: list[PaymentDraft] = Field(default_factory=default_payments, min_length=1, max_length=12)
    overrides: dict[str, str] = Field(default_factory=dict)
    selected: dict[str, list[int]] = Field(default_factory=dict)

    @field_validator('overrides')
    @classmethod
    def text_limits(cls, value):
        ids = {p['id'] for p in template()}
        if not set(value) <= ids or any(len(t) > 20000 for t in value.values()) or sum(map(len, value.values())) > 250000:
            raise ValueError('Agreement text is too long or contains unknown paragraphs.')
        return value

    @field_validator('selected')
    @classmethod
    def pages_valid(cls, value):
        if not set(value) <= {'pre', 'final'} or any(len(v) > 500 or len(set(v)) != len(v) or any(i < 0 or i > 499 for i in v) for v in value.values()):
            raise ValueError('Invalid agreement pages.')
        return value


class Document(DocumentDraft):
    fields: Fields = Field(default_factory=Fields)
    payments: list[Payment] = Field(default_factory=default_payments, min_length=1, max_length=12)

    @model_validator(mode='after')
    def validate_payments(self):
        if all(p.mode == "percent" for p in self.payments) and sum(p.percent for p in self.payments) != 100:
            raise ValueError('Payment percentages must add up to 100%.')
        if any(p.mode == "amount" for p in self.payments) and (not self.fields.total or sum(payment_amounts(self)) != amount(self.fields.total)):
            raise ValueError("Payment amounts must add up to the contract price.")
        if self.fields.credit_stage >= len(self.payments):
            raise ValueError('Select a valid deposit payment stage.')
        if self.fields.total and amount(self.fields.deposit) > payment_amounts(self)[self.fields.credit_stage]:
            raise ValueError('The deposit exceeds the selected payment. Choose another stage or adjust the schedule.')
        return self


def payment_amounts(doc):
    total = amount(doc.fields.total)
    values = [p.amount if p.mode == 'amount' else (total * p.percent / 100).quantize(Decimal('.01'), rounding=ROUND_HALF_UP) for p in doc.payments]
    if all(p.mode == 'percent' for p in doc.payments):
        difference = total - sum(values)
        index = len(values) - 1 if values[-1] + difference >= 0 else max(range(len(values)), key=values.__getitem__)
        values[index] += difference
    return values


def replacements(doc):
    fields = doc.fields
    schedule = ['Payments shall be made as follows (each, a “Payment”):']
    values = payment_amounts(doc)
    for i, (p, value) in enumerate(zip(doc.payments, values)):
        pct = format(p.percent.normalize(), 'f')
        price = f'{pct}% ({dollars(value) if fields.total else "________"})' if p.mode == 'percent' else dollars(value)
        text = f'{i + 1}. {price} — {p.title}. {p.condition}'
        if fields.deposit and amount(fields.deposit) and i == fields.credit_stage:
            text += f' Prior deposit credited toward this payment: {dollars(fields.deposit)}.'
            if fields.total:
                text += f' Remaining Balance Due: {dollars(value - amount(fields.deposit))}.'
        schedule.append(text)
    if fields.deposit and amount(fields.deposit):
        schedule.append(f'Deposit of {dollars(fields.deposit)} received on: {fields.deposit_date or "________"}. Receipt/reference: {fields.deposit_reference or "________"}.')
    return dict(client=fields.client or '____________________', address=fields.address or '____________________',
                date=fields.date or '____/____/________', total=dollars(fields.total) if fields.total else '$________',
                payment_schedule='\n\n'.join(schedule))


def resolve(text, doc, html=False):
    vals = replacements(doc)
    return re.sub(r'\{\{(\w+)\}\}', lambda m: escape(vals.get(m[1], m[0])) if html else vals.get(m[1], m[0]), text)


def state(estimate):
    return deepcopy((getattr(estimate, 'pdf_layout', None) or {}).get(KEY) or {})


def fingerprint(est):
    """Ignore agreement saves and audit timestamps; include all presentation inputs."""
    def entity(obj, names):
        return {k: str(getattr(obj, k, '') or '') for k in names.split()}
    layout = deepcopy(getattr(est, 'pdf_layout', None) or {})
    layout.pop(KEY, None)
    data = {'fields': entity(est, 'type client_name project_name title estimate_date description notes final_total subtotal markup_pct discount_pct manual_override cover_image_id'), 'layout': layout,
            'items': [entity(i, 'id zone_id name description section quantity unit unit_price total_price is_tbd sort_order calc_type') for i in est.line_items],
            'zones': [entity(z, 'id label zone_type notes sort_order subtotal') for z in est.zones],
            'photos': [entity(i, 'id slot file_path') for i in list(est.images) + [i for z in est.zones for i in z.images]]}
    names = {str(i.id): i.presentation_name for i in est.line_items if getattr(i, 'presentation_name', None)}
    if names:
        # Preserve fingerprints of existing agreements with no custom titles.
        data['presentation_names'] = names
    return sha256(json.dumps(data, sort_keys=True, default=str).encode()).hexdigest()


def source_fields(est):
    from .presentation_tax import breakdown, proposal_subtotal
    # Address does not have a structured source on this platform. Never infer it
    # from notes, project names, or the company address.
    date = getattr(est, 'estimate_date', None)
    return { 'client': est.client_name or '', 'date': date.strftime('%m/%d/%Y') if date else '',
             'total': str(breakdown(est, proposal_subtotal(est)).grand_total) }


def apply_fill(current, est, update=False):
    result = deepcopy(current)
    doc = Document.model_validate(result.get('document') or {}).model_dump(mode='json')
    tracked = result.get('autofill') or {}
    if tracked and not update:
        for key, pair in tracked.items():
            # Undo only values still matching our last insertion. Keep manual edits.
            if doc['fields'].get(key) == pair['value']:
                doc['fields'][key] = pair['before']
        result['autofill'] = {}
    else:
        for key, value in source_fields(est).items():
            if not value:
                continue
            if update and key in tracked and doc['fields'][key] != tracked[key]['value']:
                continue
            if key not in tracked and doc['fields'][key]:
                continue
            tracked[key] = {'before': tracked.get(key, {}).get('before', doc['fields'][key]), 'value': value}
            doc['fields'][key] = value
        result['autofill'] = tracked
    result['document'] = doc
    return result


class ScopeView:
    _agreement_scope = True
    def __init__(self, est, mode):
        self._est, self.type = est, mode
    def __getattr__(self, name):
        return getattr(self._est, name)


def snapshot_path(snapshot, mode):
    ident = str(uuid.UUID(snapshot['id']))
    return Path(settings.STORAGE_PATH) / 'agreements' / ident / f'{mode}.pdf'


def capture(est, user):
    from .pdf_optimization import render_for_user
    from .pre_estimate_service import generate_pre_estimate
    from .final_estimate_service import generate_final_estimate
    from .proposal_brands import profile, brand_key
    snap = {'id': str(uuid.uuid4()), 'estimate_id': str(est.id), 'at': datetime.now(timezone.utc).isoformat(),
            'fingerprint': fingerprint(est), 'pages': {}, 'title': est.title or '', 'brand': brand_key(est)}
    target = snapshot_path(snap, 'pre').parent
    target.mkdir(parents=True, exist_ok=False)
    try:
        with tempfile.TemporaryDirectory(prefix='agreement-capture-') as folder:
            for mode, renderer in [('pre', generate_pre_estimate), ('final', generate_final_estimate)]:
                output = Path(folder) / (mode + '.pdf') if mode == 'pre' else Path(folder) / 'final'
                path = render_for_user(user, renderer, ScopeView(est, mode), output)
                reader = PdfReader(path)
                count = len(reader.pages) - profile(brand_key(est)).company_pages
                if count < 1:
                    raise ValueError('The estimate has no scope pages to include.')
                writer = PdfWriter()
                pages = []
                for i, page in enumerate(list(reader.pages)[:count]):
                    writer.add_page(page)
                    lines = [s.strip() for s in page.extract_text().splitlines() if s.strip()]
                    label = next((s for s in lines if len(s) > 3 and not re.fullmatch(r'[\d /]+', s)), f'Page {i + 1}')
                    pages.append({'index': i, 'label': label[:140]})
                writer.write(snapshot_path(snap, mode));writer.close()
                snap['pages'][mode] = pages
        return snap
    except Exception:
        import shutil
        shutil.rmtree(target, ignore_errors=True)
        raise


@lru_cache(maxsize=1)
def fonts():
    folder = Path(__file__).resolve().parents[1] / 'assets/fonts'
    for name, file in [('AgreementArial', 'Arial.ttf'), ('AgreementArialBold', 'Arial-Bold.ttf')]:
        pdfmetrics.registerFont(TTFont(name, str(folder / file)))
    pdfmetrics.registerFontFamily('AgreementArial', normal='AgreementArial', bold='AgreementArialBold', italic='AgreementArial', boldItalic='AgreementArialBold')


def render_text(doc, part, destination):
    fonts()
    normal = ParagraphStyle('Agreement', fontName='AgreementArial', fontSize=11, leading=15,
                            spaceAfter=12, splitLongWords=True, allowWidows=0, allowOrphans=0)
    heading = ParagraphStyle('Heading', parent=normal, fontName='AgreementArialBold', keepWithNext=True)
    title = ParagraphStyle('Title', parent=heading, fontSize=12, leading=17, alignment=1, spaceAfter=18)
    story=[]
    for block in template():
        if block['part'] != part:
            continue
        if block['text'] == 'SIGNATURES:':
            story.append(PageBreak())
        if block['id'] in doc.overrides:
            text = escape(doc.overrides[block['id']]).replace('\n', '<br/>')
        else:
            text = resolve(block['html'], doc, html=True).replace('\n', '<br/>')
        if not text.strip():
            continue
        style = title if block['center'] else heading if block['heading'] else normal
        for para in text.split('<br/><br/>'):
            story.append(Paragraph(para, style))
        if block['text'] in ('SIGNATURES:', 'Igor Kravchenko', 'Client: {{client}}'):
            story.append(Spacer(1, 25))
    # Same Arial family and portrait geometry as the supplied contract. Flowable
    # paragraphs extend onto a new page instead of clipping after manual edits.
    SimpleDocTemplate(str(destination), pagesize=(595.5, 842.25), leftMargin=42, rightMargin=42,
                      topMargin=42, bottomMargin=42, title='Service Agreement', author='WALLPANELS.US LLC',
                      invariant=1).build(story)


def compose(current, mode, destination):
    doc = Document.model_validate(current['document'])
    snap = current.get('snapshot')
    if not snap or not snapshot_path(snap, mode).is_file():
        raise ValueError('Save the agreement with estimate pages before exporting.')
    with tempfile.TemporaryDirectory(prefix='agreement-pages-') as folder:
        before, after = Path(folder)/'before.pdf', Path(folder)/'after.pdf'
        render_text(doc, 'before', before);render_text(doc, 'after', after)
        scope = PdfReader(snapshot_path(snap, mode))
        selected = doc.selected.get(mode, list(range(len(scope.pages))))
        if not selected or any(i >= len(scope.pages) for i in selected):
            raise ValueError('Select at least one valid estimate page.')
        writer=PdfWriter()
        for page in PdfReader(before).pages:writer.add_page(page)
        for i in sorted(selected):writer.add_page(scope.pages[i])
        for page in PdfReader(after).pages:writer.add_page(page)
        writer.add_metadata({'/Title':'Service Agreement','/Producer':'WallPanels Estimate Platform'})
        writer.write(destination);writer.close()
    return Path(destination)


def render_if_enabled(user, estimate, destination, mode):
    if not available(user, estimate):
        return None
    current=state(estimate)
    if not current.get('document', {}).get('enabled'):
        return None
    path=Path(destination)
    if path.suffix.lower() != '.pdf':path=path/'agreement.pdf'
    path.parent.mkdir(parents=True, exist_ok=True)
    return compose(current, mode, path)
