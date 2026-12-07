"""Duplicating a saved line preserves its values and inserts it in-place."""
import asyncio
from decimal import Decimal
from types import SimpleNamespace
import uuid
from unittest import TestCase
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from fastapi import HTTPException
from test_estimate_branches import AsyncSessionAdapter
from app.core.database import Base
from app.models.estimate import Estimate, EstimateZone, LineItem
from app.api.v1.estimates import duplicate_line_item, get_estimate, update_line_item
from app.schemas.estimate import LineItemUpdate
from app.services.estimate_branches import loaded, switch_mode


class DuplicateLineItem(TestCase):
    def scenario(self, final=False, pending=False):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(engine)
        with Session(engine, expire_on_commit=False) as session:
            db = AsyncSessionAdapter(session)
            user = SimpleNamespace(id=uuid.uuid4(), name='QA', email='qa@example.test')
            est = Estimate(id=uuid.uuid4(), user_id=user.id, type='pre', subtotal=0, final_total=0)
            zone = EstimateZone(id=uuid.uuid4(), estimate_id=est.id, label='Kitchen')
            other = EstimateZone(id=uuid.uuid4(), estimate_id=est.id, label='Other')
            source = LineItem(id=uuid.uuid4(), estimate_id=est.id, zone_id=zone.id,
                section='Cabinetry', name='Cabinetry', presentation_name='Glass doors',
                description='Keep this description', calc_type='lf', quantity=3,
                unit='LF', unit_price=100, original_unit_price=80,
                total_price=0 if pending else 275, is_tbd=pending, sort_order=0)
            # Equal sort orders are valid legacy data and must be normalized.
            tail = LineItem(id=uuid.uuid4(), estimate_id=est.id, zone_id=zone.id,
                            name='Shelves', section='Cabinetry', total_price=20, sort_order=0)
            unrelated = LineItem(id=uuid.uuid4(), estimate_id=est.id, zone_id=other.id,
                                 name='Other', total_price=40, sort_order=17)
            session.add_all([est, zone, other, source, tail, unrelated]); session.commit()

            async def check():
                nonlocal est, source, tail, unrelated
                if final:
                    est = await switch_mode(db, await loaded(db, est.id), 'final')
                    source = next(i for i in est.line_items if i.name == 'Cabinetry')
                    tail = next(i for i in est.line_items if i.name == 'Shelves')
                    unrelated = next(i for i in est.line_items if i.name == 'Other')
                before = await get_estimate(est.id, db, user)
                initial_revision = before.revision
                session.info.clear()
                session.info.update(write_request=True, expected_revision=initial_revision)
                copied = await duplicate_line_item(est.id, source.id, db, user)
                self.assertNotEqual(copied.id, source.id)
                for field in ('zone_id', 'section', 'name', 'presentation_name', 'description',
                              'calc_type', 'quantity', 'unit', 'unit_price', 'original_unit_price',
                              'total_price', 'is_tbd'):
                    self.assertEqual(getattr(copied, field), getattr(source, field), field)
                for _ in range(2):
                    session.info.clear()
                    after = await get_estimate(est.id, db, user)
                    rows = [i for i in after.line_items if i.zone_id == source.zone_id]
                    self.assertEqual([i.id for i in rows], [source.id, copied.id, tail.id])
                    self.assertEqual(after.subtotal, Decimal(60) + source.total_price * 2)
                    self.assertEqual(next(i.sort_order for i in after.line_items if i.id == unrelated.id), 17)
                # Stale retries must not create a second copy.
                session.info.clear(); session.info.update(write_request=True, expected_revision=initial_revision)
                with self.assertRaises(HTTPException) as error:
                    await duplicate_line_item(est.id, source.id, db, user)
                self.assertEqual(error.exception.status_code, 409)
                session.info.clear(); session.info.update(write_request=True, expected_revision=after.revision)
                await update_line_item(est.id, copied.id, LineItemUpdate(name='Independent copy'), db, user)
                self.assertEqual(source.name, 'Cabinetry')
                session.info.clear()
                with self.assertRaises(HTTPException) as error:
                    await duplicate_line_item(est.id, uuid.uuid4(), db, user)
                self.assertEqual(error.exception.status_code, 404)
            asyncio.run(check())
        engine.dispose()

    def test_pre_manual_amount_and_order(self):
        self.scenario()

    def test_final_copy_survives_inheritance(self):
        self.scenario(final=True)

    def test_pending_zero_price(self):
        self.scenario(pending=True)
