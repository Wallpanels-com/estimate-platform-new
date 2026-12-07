"""Final reads/exports must not invalidate edits when inherited data is unchanged."""
import asyncio
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest import TestCase
import sys, uuid

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'apps/backend'), str(ROOT / 'tests')]
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from fastapi import HTTPException
from test_estimate_branches import AsyncSessionAdapter
from app.core.database import Base
from app.models.estimate import Estimate, LineItem
from app.schemas.estimate import LineItemUpdate
from app.api.v1.estimates import get_estimate, update_line_item, duplicate_estimate, touch
from app.services.estimate_branches import loaded, switch_mode, synchronize


class FinalRevisionStability(TestCase):
    def run_scenario(self, quantity, rate, total, overrides=('quantity',), final_rate=None):
        engine = create_engine('sqlite://')
        Base.metadata.create_all(engine)
        with Session(engine, expire_on_commit=False) as session:
            db = AsyncSessionAdapter(session)
            user = SimpleNamespace(id=uuid.uuid4(), name='Local QA', email='qa@example.test')
            pre = Estimate(id=uuid.uuid4(), user_id=user.id, type='pre', subtotal=200, final_total=200)
            source = LineItem(id=uuid.uuid4(), estimate_id=pre.id, name='Cabinetry', quantity=2,
                              unit_price=rate, total_price=Decimal(2)*rate)
            session.add_all([pre, source]);session.commit()

            def request(revision=None):
                session.info.clear()
                if revision:
                    session.info.update(write_request=True, expected_revision=revision)

            async def verify():
                final = await switch_mode(db, await loaded(db, pre.id), 'final')
                target = final.line_items[0]
                target.quantity = quantity; target.total_price = total
                if final_rate is not None:
                    target.unit_price = final_rate
                final.subtotal = final.final_total = total
                touch(final, user); session.commit()
                # Persist explicit quantity override even when it equals the original.
                state = dict(final.branch_state)
                state['overrides'] = {str(target.id): list(overrides)}
                final.branch_state = state;session.commit()
                request()
                first = await get_estimate(final.id, db, user)
                revision = first.revision; timestamp = first.updated_at
                for _ in range(3):
                    request()
                    current = await get_estimate(final.id, db, user)
                    self.assertEqual(current.revision, revision, 'Opening Final must not invent another edit')
                    self.assertEqual(current.updated_at, timestamp)
                    self.assertEqual(current.line_items[0].total_price, total)
                    self.assertEqual(current.subtotal, total)
                # The same synchronization is used by preview/download endpoints.
                request()
                await synchronize(db, await loaded(db, final.id));session.commit()
                current = await get_estimate(final.id, db, user)
                self.assertEqual(current.revision, revision)
                request(revision)
                copied = await duplicate_estimate(final.id, db, user)
                self.assertNotEqual(copied.id, final.id)
                self.assertEqual(copied.line_items[0].quantity, quantity)
                self.assertEqual(copied.line_items[0].total_price, total)
                request(revision)
                saved = await update_line_item(final.id, target.id, LineItemUpdate(quantity=4), db, user)
                self.assertEqual(saved.quantity, Decimal(4))
                request()
                after = await get_estimate(final.id, db, user)
                self.assertNotEqual(after.revision, revision)
                request(revision)
                with self.assertRaises(HTTPException) as error:
                    await update_line_item(final.id, target.id, LineItemUpdate(quantity=5), db, user)
                self.assertEqual(error.exception.status_code, 409, 'Real conflicting writes remain protected')
                session.rollback()
                request()
                current = await get_estimate(final.id, db, user)
                valid = current.revision
                source.unit_price = rate + 1; touch(pre, user);session.commit()
                request(valid)
                with self.assertRaises(HTTPException) as error:
                    await update_line_item(final.id, target.id, LineItemUpdate(quantity=6), db, user)
                self.assertEqual(error.exception.status_code, 409, 'Changed Pre must also invalidate stale writes')
            asyncio.run(verify())
        engine.dispose()

    def test_overridden_quantity_is_idempotent_and_can_be_saved_and_duplicated(self):
        self.run_scenario(Decimal(3), Decimal(100), Decimal(300))

    def test_fractional_derived_prices_use_persisted_cent_precision(self):
        self.run_scenario(Decimal('.03'), Decimal('.50'), Decimal('.02'))

    def test_override_equal_to_pre_is_still_a_noop_on_read(self):
        self.run_scenario(Decimal(2), Decimal(100), Decimal(200))

    def test_rate_override_is_idempotent(self):
        self.run_scenario(Decimal(2), Decimal(100), Decimal(300), ('unit_price',), Decimal(150))

    def test_manual_amount_including_zero_is_preserved(self):
        for total in (Decimal(175), Decimal(0)):
            with self.subTest(total=total):
                self.run_scenario(Decimal(3), Decimal(100), total, ('quantity', 'total_price'))
