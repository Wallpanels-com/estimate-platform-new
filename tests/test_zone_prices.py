"""Zone-only presentations: mixed prices, exact sums, persistence and PDF geometry."""
import sys, uuid, tempfile
from pathlib import Path
from copy import deepcopy
from decimal import Decimal
from types import SimpleNamespace as O
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch, AsyncMock
sys.path[:0] = [str(Path(__file__).resolve().parents[1] / 'apps/backend'), str(Path(__file__).resolve().parent)]
from pypdf import PdfReader
from app.services import zone_prices as zp, manual_total_trial as mt, pre_estimate_v2 as pdf
from app.services.pdf_optimization import render_for_user
from app.services.proposal_brands import select_brand
from app.api.v1 import estimates, zones
from app.core.config import settings
from fastapi import HTTPException
from test_final_layout import estimate, zone, AuditedCanvas
from test_manual_total_trial import OWNER, OTHER, RESTRICTED

DATA = [('Fireplace', 20000, 25000), ('Entry', 10000, 12000), ('Stairs', 15000, 20000), ('Tv', 10000, 12000), ('Office', 5000, 7000), ('Master', 12000, 15000), ('3 guest', 10000, None), ('Mat', 6000, 8000), ('Bathrooms', 6000, 8000), ('Loft wall', 10000, 12000)]

def fixture():
    est = estimate([zone(label, count=1, images=[]) for label, _, _ in DATA]); est.type = 'pre'; est.prepared_by = 'QA'; est.id = uuid.uuid4()
    for z, (_, low, high) in zip(est.zones, DATA):
        zp.select_price(est, z, mt.ManualTotalInput(amount=low, upper=high))
    zp.select_mode(est, zp.ModeInput(enabled=True))
    return est

class Prices(TestCase):
    def test_mixed_bounds_and_mode_preserves_original(self):
        est = fixture(); original = deepcopy(est)
        result = zp.snapshot(est, OTHER)
        self.assertEqual((result['lower'], result['upper'], result['complete']), ('104000.00', '129000.00', True))
        zp.select_mode(est, zp.ModeInput(enabled=False)); self.assertFalse(zp.enabled(est))
        zp.select_mode(est, zp.ModeInput(enabled=True)); self.assertEqual(est, original)
        zp.select_price(est, est.zones[0], mt.ManualTotalInput(amount=21000))
        self.assertEqual(zp.snapshot(est)['upper'], '125000.00')
        zp.select_price(est, est.zones[0], mt.ManualTotalInput(amount=None))
        self.assertFalse(zp.snapshot(est)['complete'])
        est.zones = est.zones[1:]; self.assertTrue(zp.snapshot(est)['complete'])
        self.assertEqual(est.line_items, original.line_items)
        self.assertEqual(est.final_total, original.final_total)
        self.assertIsNone(zp.snapshot(est, RESTRICTED))

    def test_pdf_both_modes_brands_and_no_source_mutation(self):
        for mode in ('pre', 'final'):
            for brand in ('wallpanels', 'verona'):
                with self.subTest(mode=mode, brand=brand), tempfile.TemporaryDirectory() as folder:
                    est = fixture(); est.type = mode; select_brand(est, brand)
                    est.markup_pct = Decimal(25); est.discount_pct = Decimal(10)
                    est.pdf_layout['presentation_tax'] = {'enabled': True, 'rate': '7'}
                    mt.select_total(est, mt.ManualTotalInput(amount=1))
                    before = deepcopy(est); AuditedCanvas.records = []
                    with patch.object(pdf.canvas, 'Canvas', AuditedCanvas):
                        path = render_for_user(OTHER, lambda *_: self.fail('Expected zone-only renderer'), est, Path(folder) if mode == 'final' else Path(folder)/'zones.pdf')
                    reader = PdfReader(path); text = '\n'.join(p.extract_text() for p in reader.pages)
                    self.assertIn('$104,000.00 – $129,000.00', text)
                    self.assertIn('Investment Summary', text)
                    self.assertIn('$10,000.00', reader.pages[7].extract_text())
                    for label, low, high in DATA:
                        self.assertIn(label, text)
                        self.assertIn(f'${low:,.2f}' + (f' – ${high:,.2f}' if high else ''), text)
                    for forbidden in ('Architectural panels', 'Scope and pricing to be confirmed', 'Current Calculation Basis', '$1.00', 'before tax', '25%'):
                        self.assertNotIn(forbidden, text)
                    self.assertEqual(est, before)
                    for page, x1, y1, x2, y2, content in AuditedCanvas.records:
                        self.assertGreaterEqual(x1, 0, content); self.assertLessEqual(x2, pdf.W + 1, content)
                        self.assertGreaterEqual(y1, 0, content); self.assertLessEqual(y2, pdf.H + 1, content)

    def test_missing_prices_and_exact_total(self):
        est = fixture()
        for z in est.zones: zp.select_price(est, z, mt.ManualTotalInput(amount='0.10'))
        self.assertEqual(zp.snapshot(est)['lower'], '1.00'); self.assertEqual(zp.snapshot(est)['upper'], '1.00')
        zp.select_price(est, est.zones[0], mt.ManualTotalInput(amount=None))
        with tempfile.TemporaryDirectory() as folder:
            path = render_for_user(OTHER, lambda *_: None, est, Path(folder)/'missing.pdf')
            text = '\n'.join(p.extract_text() for p in PdfReader(path).pages)
            self.assertIn('To be confirmed', text); self.assertNotIn('$0.90', text)

class Endpoints(IsolatedAsyncioTestCase):
    async def test_persistence_revisions_access_cloning_and_reset(self):
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session
        from app.core.database import Base
        from app.models.estimate import Estimate, EstimateZone
        from test_estimate_branches import AsyncSessionAdapter
        engine = create_engine('sqlite://'); Base.metadata.create_all(engine)
        try:
            with Session(engine, expire_on_commit=False) as session, patch.object(settings, 'REQUIRE_ESTIMATE_REVISION', True):
                db = AsyncSessionAdapter(session)
                est = Estimate(id=uuid.uuid4(), user_id=OWNER.id, type='pre', subtotal=0, final_total=0)
                z = EstimateZone(id=uuid.uuid4(), estimate_id=est.id, label='Guest', sort_order=0)
                session.add_all([est,z]); session.commit()
                loaded = await estimates.load_estimate(est.id, OTHER, db); revision = loaded.revision
                session.info.clear(); session.info.update(write_request=True)
                with self.assertRaises(HTTPException) as error: await estimates.set_zone_price_mode(est.id, zp.ModeInput(enabled=True), db, OTHER)
                self.assertEqual(error.exception.status_code, 428)
                session.info.clear(); session.info.update(write_request=True, expected_revision=revision)
                await estimates.set_zone_price_mode(est.id, zp.ModeInput(enabled=True), db, OTHER)
                session.info.clear(); session.info.update(write_request=True, expected_revision=revision)
                with self.assertRaises(HTTPException) as error: await estimates.set_zone_presentation_price(est.id, z.id, mt.ManualTotalInput(amount=10000), db, OTHER)
                self.assertEqual(error.exception.status_code, 409)
                session.info.clear()
                await estimates.set_zone_presentation_price(est.id, z.id, mt.ManualTotalInput(amount=10000), db, OTHER)
                session.expire_all(); saved = await estimates.load_estimate(est.id, OWNER, db)
                self.assertEqual(saved.zone_price_presentation['lower'], '10000.00')
                register = await estimates.estimate_register(db, user=OTHER)
                self.assertEqual(register[0].zone_price_presentation['lower'], '10000.00')
                self.assertTrue(saved.zone_price_presentation['complete']); self.assertEqual(saved.final_total, 0)
                with self.assertRaises(HTTPException) as error: await estimates.set_zone_price_mode(est.id, zp.ModeInput(enabled=False), db, RESTRICTED)
                self.assertEqual(error.exception.status_code, 403)
                await estimates.update_estimate(est.id, estimates.EstimateUpdate(pdf_layout={zp.KEY: {'enabled':False}}), db, OTHER)
                saved = await estimates.load_estimate(est.id, OTHER, db); self.assertTrue(zp.enabled(saved))
                copy = await estimates.duplicate_estimate(est.id, db, OTHER)
                self.assertEqual(copy.zone_price_presentation['lower'], '10000.00'); self.assertTrue(copy.zone_price_presentation['complete'])
                new_zone = await zones.duplicate_zone(est.id, z.id, db, OTHER)
                saved = await estimates.load_estimate(est.id, OTHER, db)
                self.assertEqual(saved.zone_price_presentation['lower'], '20000.00'); self.assertTrue(saved.zone_price_presentation['complete'])
                await estimates.set_zone_price_mode(est.id, zp.ModeInput(enabled=False), db, OTHER)
                saved = await estimates.load_estimate(est.id, OTHER, db); self.assertFalse(zp.enabled(saved))
                self.assertEqual(saved.zone_price_presentation['lower'], '20000.00')
        finally: engine.dispose()
