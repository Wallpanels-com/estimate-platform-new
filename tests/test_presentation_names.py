"""Client-facing titles persist independently of catalog names and money."""
import asyncio
from copy import deepcopy
from datetime import date
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace as Obj
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, Mock, patch
import sys, uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'apps/backend'), str(ROOT / 'tests')]
from pydantic import ValidationError
from pypdf import PdfReader
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from test_estimate_branches import AsyncSessionAdapter
from test_final_layout import estimate, zone, item
from app.core.database import Base
from app.models.estimate import Estimate, EstimateImage, EstimateZone, LineItem
from app.models.user import User
from app.schemas.estimate import LineItemCreate, LineItemUpdate, LineItemOut
from app.services.proposal_display import presentation_view, select_display_options
from app.services.proposal_brands import select_brand, profile
from app.services.pre_estimate_service import generate_pre_estimate
from app.services.final_estimate_service import generate_final_estimate
from app.services.estimate_branches import loaded, switch_mode, synchronize
from app.api.v1 import estimates


class PresentationNames(TestCase):
    def test_optional_name_validation_and_clear(self):
        self.assertEqual(LineItemUpdate(presentation_name=' Premium Paneling ').presentation_name, 'Premium Paneling')
        self.assertIsNone(LineItemUpdate(presentation_name='   ').presentation_name)
        self.assertIsNone(LineItemCreate(name='Panels').presentation_name)
        self.assertEqual(LineItemUpdate().model_dump(exclude_unset=True), {})
        with self.assertRaises(ValidationError):
            LineItemUpdate(presentation_name='a' * 501)

    def test_persistence_branch_inheritance_and_explicit_clear(self):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(engine, tables=[
            model.__table__ for model in (User, Estimate, EstimateZone, LineItem, EstimateImage)
        ])
        self.addCleanup(engine.dispose)
        db = Session(engine, expire_on_commit=False)
        self.addCleanup(db.close)
        pre = Estimate(id=uuid.uuid4(), user_id=uuid.uuid4(), type='pre', subtotal=100, final_total=100)
        original = LineItem(id=uuid.uuid4(), estimate_id=pre.id, name='Kitchen Cabinetry',
                            presentation_name='Glass upper cabinets', total_price=100)
        db.add_all([pre, original]); db.commit(); db.expire_all()
        self.assertEqual(LineItemOut.model_validate(db.get(LineItem, original.id)).presentation_name, 'Glass upper cabinets')

        async def verify():
            adapter = AsyncSessionAdapter(db)
            final = await switch_mode(adapter, await loaded(adapter, pre.id), 'final')
            self.assertEqual(final.line_items[0].presentation_name, 'Glass upper cabinets')
            original.presentation_name = 'Premium cabinetry'; db.commit()
            final = await synchronize(adapter, await loaded(adapter, final.id))
            self.assertEqual(final.line_items[0].presentation_name, 'Premium cabinetry')
            final.line_items[0].presentation_name = None; db.commit()
            original.presentation_name = 'Changed in Pre'; db.commit()
            final = await synchronize(adapter, await loaded(adapter, final.id))
            self.assertIsNone(final.line_items[0].presentation_name)
            self.assertEqual(final.line_items[0].name, 'Kitchen Cabinetry')
            self.assertEqual(final.line_items[0].total_price, Decimal('100'))
        asyncio.run(verify())

    def test_both_brands_both_modes_and_visibility_flags(self):
        est = estimate([zone(count=1)])
        est.prepared_by = 'Local QA'
        est.estimate_date = date(2026, 12, 2)
        target = est.line_items[0]
        target.zone_id = est.zones[0].id
        target.name = 'Internal catalog cabinetry'
        target.presentation_name = 'Top row cabinetry with glass doors'
        target.calc_type = 'sf'
        direct = item(name='Internal fitting', presentation_name='Premium installation', zone_id=None, calc_type='fixed')
        est.line_items.append(direct)
        est.subtotal = est.final_total = sum(i.total_price for i in est.line_items)
        with TemporaryDirectory() as folder:
            for brand in ('wallpanels', 'verona'):
                select_brand(est, brand)
                for prices, calculations in ((True, True), (True, False), (False, False)):
                    select_display_options(est, {'show_prices': prices, 'show_calculations': calculations})
                    before = deepcopy(est)
                    for mode in ('pre', 'final'):
                        with self.subTest(brand=brand, mode=mode, prices=prices, calculations=calculations):
                            path = generate_pre_estimate(est, Path(folder) / 'pre.pdf') if mode == 'pre' else generate_final_estimate(est, folder)
                            text = ' '.join(p.extract_text() for p in PdfReader(path).pages[:-profile(brand).company_pages])
                            text = ' '.join(text.split())
                            self.assertIn(target.presentation_name, text)
                            self.assertIn(direct.presentation_name, text)
                            self.assertNotIn(target.name, text)
                            self.assertNotIn(direct.name, text)
                            self.assertEqual(est, before)
            target.presentation_name = None
            self.assertEqual(presentation_view(est).zones[0].line_items[0].name, target.name)


class PresentationNameApi(IsolatedAsyncioTestCase):
    async def test_title_only_patch_preserves_manual_total_and_clears(self):
        ident = uuid.uuid4()
        line = Obj(id=uuid.uuid4(), name='Kitchen Cabinetry', presentation_name=None,
                   quantity=Decimal(2), unit_price=Decimal(100), total_price=Decimal(175))
        est = Obj(zones=[], line_items=[line])
        result = Mock(); result.scalar_one_or_none.return_value = line; result.scalar_one.return_value = line
        db = Obj(execute=AsyncMock(return_value=result), flush=AsyncMock(), commit=AsyncMock())
        with patch.object(estimates, 'load_estimate', AsyncMock(return_value=est)), patch.object(estimates, 'recalc_totals'), patch.object(estimates, 'touch'):
            for name in ('Premium Paneling', ''):
                saved = await estimates.update_line_item(ident, line.id, LineItemUpdate(presentation_name=name), db, Obj())
                self.assertEqual(saved.presentation_name, name or None)
                self.assertEqual(saved.name, 'Kitchen Cabinetry')
                self.assertEqual(saved.total_price, Decimal(175))
            await estimates.update_line_item(ident, line.id, LineItemUpdate(quantity=3), db, Obj())
            self.assertEqual(line.total_price, 300)
