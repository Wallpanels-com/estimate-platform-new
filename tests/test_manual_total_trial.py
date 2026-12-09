"""Private exact totals: account/estimate isolation, persistence and PDF money."""
import sys, uuid, tempfile
from pathlib import Path
from copy import deepcopy
from decimal import Decimal
from types import SimpleNamespace as O
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch, AsyncMock

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'apps/backend'), str(ROOT / 'tests')]
from pydantic import ValidationError
from fastapi import HTTPException
from pypdf import PdfReader
from app.services import manual_total_trial as m, pre_estimate_v2 as pdf
from app.services.proposal_display import presentation_view, select_display_options
from app.services.proposal_brands import select_brand, initial_layout
from app.services.pdf_optimization import render_for_user
from app.core.config import settings
from app.api.v1 import estimates
from test_final_layout import estimate, zone, AuditedCanvas

OWNER = O(id=uuid.UUID(m.USER_ID), is_active=True, name='Dmitry')
OTHER = O(id=uuid.uuid4(), is_active=True, name='Employee')


def fixture():
    est = estimate([zone('Kitchen', count=2), zone('Living room', count=1)])
    est.id = uuid.UUID(m.ESTIMATE_ID)
    est.type = 'pre'
    est.prepared_by = 'QA'
    for z in est.zones:
        for i in z.line_items:
            i.zone_id = z.id
            i.calc_type = 'sf'
    return est


class ManualTotal(TestCase):
    def test_validation_and_source_prices_unchanged(self):
        for amount in ('NaN', 'Infinity', '-1', '1.001', '1000000000'):
            with self.assertRaises(ValidationError): m.ManualTotalInput(amount=amount)
        with self.assertRaises(ValidationError): m.ManualTotalInput()
        est = fixture(); before = deepcopy(est)
        m.select_total(est, m.ManualTotalInput(amount='12000.50'))
        self.assertEqual(est.pdf_layout[m.KEY]['amount'], '12000.50')
        self.assertEqual(est.line_items, before.line_items)
        self.assertEqual(est.final_total, before.final_total)
        self.assertEqual(est.subtotal, before.subtotal)
        self.assertNotIn(m.KEY, initial_layout(est) or {})
        m.select_total(est, m.ManualTotalInput(amount=None))
        self.assertEqual(est, before)

    def test_account_estimate_type_and_portal_gates(self):
        est = fixture()
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', OWNER.id):
            self.assertEqual(m.snapshot(est, OWNER), {'amount': None})
            m.select_total(est, m.ManualTotalInput(amount=0))
            self.assertEqual(m.snapshot(est, OWNER), {'amount': '0.00'})
            for user in (OTHER, O(id=OWNER.id, is_active=False),
                         O(id=OWNER.id, is_active=True, _portal_profile={'owner': False}),
                         O(id=OWNER.id, is_active=True, _portal_profile={'owner': True, 'module': 'hr'})):
                self.assertIsNone(m.snapshot(est, user))
                self.assertIs(m.presentation_view(est, user), est)
            est.id = uuid.uuid4(); self.assertIsNone(m.snapshot(est, OWNER))
            est.id = uuid.UUID(m.ESTIMATE_ID); est.type = 'final'
            self.assertIsNone(m.snapshot(est, OWNER))
            est.type = 'pre'; est.deleted_at = 'deleted'
            self.assertIsNone(m.snapshot(est, OWNER))

    def test_pdf_exact_total_only_both_brands_and_unpriced_scope(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(settings, 'ACCESS_MANAGER_USER_ID', OWNER.id):
            for brand in ('wallpanels', 'verona'):
                for amount in ('12000.50', '0.00', '999999999.99'):
                    est = fixture(); select_brand(est, brand)
                    select_display_options(est, {'show_prices': False, 'show_grand_total': False})
                    est.pdf_layout['presentation_tax'] = {'enabled': True, 'rate': '7'}
                    for i in est.line_items:
                        i.total_price = Decimal(0); i.is_tbd = True
                        i.description = 'Finish at $75.00 per SF'
                    est.subtotal = est.final_total = Decimal(0)
                    m.select_total(est, m.ManualTotalInput(amount=amount))
                    before = deepcopy(est)
                    target = Path(folder) / 'trial.pdf'
                    AuditedCanvas.records = []; AuditedCanvas.rules = []
                    def render(view, destination):
                        return pdf.generate_pre_estimate(presentation_view(view), destination)
                    with patch.object(pdf.canvas, 'Canvas', AuditedCanvas):
                        render_for_user(OWNER, render, est, target)
                    text = '\n'.join(p.extract_text() for p in PdfReader(target).pages)
                    self.assertEqual(text.count('$'), 1, text)
                    self.assertIn(f'${Decimal(amount):,.2f}', text)
                    for forbidden in ('Investment Range', '7%', 'To be confirmed', '$75', '$900'):
                        self.assertNotIn(forbidden, text)
                    self.assertIn('Architectural scope 1', text)
                    self.assertEqual(est, before)
                    for record in AuditedCanvas.records:
                        self.assertGreaterEqual(record[1], 40)
                        self.assertLessEqual(record[3], pdf.W - 40)
                    render_for_user(OTHER, render, est, target)
                    other = target.read_bytes()
                    self.assertNotIn('$', '\n'.join(p.extract_text() for p in PdfReader(target).pages))
                    m.select_total(est, m.ManualTotalInput(amount=None))
                    render_for_user(OTHER, render, est, target)
                    self.assertEqual(other, target.read_bytes())


class Endpoints(IsolatedAsyncioTestCase):
    async def test_database_reload_revision_conflict_and_reset(self):
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session
        from app.core.database import Base
        from app.models.estimate import Estimate
        from test_estimate_branches import AsyncSessionAdapter
        engine = create_engine('sqlite://')
        try:
            Base.metadata.create_all(engine)
            with Session(engine, expire_on_commit=False) as session, patch.object(settings, 'ACCESS_MANAGER_USER_ID', OWNER.id), patch.object(settings, 'REQUIRE_ESTIMATE_REVISION', True):
                db = AsyncSessionAdapter(session)
                est = Estimate(id=uuid.UUID(m.ESTIMATE_ID), user_id=OWNER.id, type='pre', subtotal=Decimal('43770'), final_total=Decimal('43770'))
                session.add(est); session.commit()
                before = await estimates.load_estimate(est.id, OWNER, db)
                revision = before.revision
                session.info.clear(); session.info.update(write_request=True)
                with self.assertRaises(HTTPException) as missing:
                    await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount=12000), db, OWNER)
                self.assertEqual(missing.exception.status_code, 428)
                session.info.clear(); session.info.update(write_request=True, expected_revision=revision)
                await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount='12000.50'), db, OWNER)
                session.expire_all(); session.info.clear()
                saved = await estimates.load_estimate(est.id, OWNER, db)
                self.assertEqual(saved.manual_total_trial, {'amount': '12000.50'})
                self.assertEqual(saved.final_total, Decimal('43770'))
                session.info.clear(); session.info.update(write_request=True, expected_revision=revision)
                with self.assertRaises(HTTPException) as stale:
                    await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount=123), db, OWNER)
                self.assertEqual(stale.exception.status_code, 409)
                session.info.clear()
                other = await estimates.load_estimate(est.id, OTHER, db)
                self.assertIsNone(other.manual_total_trial)
                session.info.clear(); session.info.update(write_request=True, expected_revision=saved.revision)
                await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount=None), db, OWNER)
                session.expire_all(); session.info.clear()
                restored = await estimates.load_estimate(est.id, OWNER, db)
                self.assertEqual(restored.manual_total_trial, {'amount': None})
                self.assertEqual(restored.final_total, Decimal('43770'))
        finally:
            engine.dispose()

    async def test_private_endpoint_and_generic_layout_cannot_bypass(self):
        est = fixture(); db = O(commit=AsyncMock(), flush=AsyncMock())
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', OWNER.id), patch.object(estimates, 'load_estimate', new=AsyncMock(return_value=est)):
            with self.assertRaises(HTTPException) as denied:
                await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount=123), db, OTHER)
            self.assertEqual(denied.exception.status_code, 403); db.commit.assert_not_awaited()
            await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount=123), db, OWNER)
            self.assertEqual(m.snapshot(est, OWNER), {'amount': '123.00'})
            await estimates.update_estimate(est.id, estimates.EstimateUpdate(pdf_layout={m.KEY: {'amount': '999'}}), db, OTHER)
            self.assertEqual(m.snapshot(est, OWNER), {'amount': '123.00'})
            await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount=None), db, OWNER)
            self.assertEqual(m.snapshot(est, OWNER), {'amount': None})
            est.id = uuid.uuid4()
            with self.assertRaises(HTTPException):
                await estimates.update_manual_presentation_total(est.id, m.ManualTotalInput(amount=123), db, OWNER)
