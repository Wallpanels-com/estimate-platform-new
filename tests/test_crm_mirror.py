"""CRM queries against disposable tables. No connection to GHL or the real mirror."""
import os
import sys
import unittest
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from openpyxl import load_workbook
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.api.v1 import sales
from app.core.config import settings
from app.core.database import Base
from app.models.sales import SalesRecord, SalesSync, SalesAnalysis, SalesJob
from app.services.sales import report_data, store, sync

DAY = datetime(2026, 2, 16, 12, tzinfo=timezone.utc)


@unittest.skipUnless(os.environ.get('TEST_CRM_DATABASE_URL'), 'Local Postgres only')
class MirrorTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url = make_url(os.environ['TEST_CRM_DATABASE_URL'])
        self.assertIn(url.host, ('127.0.0.1', 'localhost', '::1'))
        schema = 'crm_test_' + uuid4().hex
        self.admin = create_async_engine(url)
        self.addAsyncCleanup(self.admin.dispose)
        async with self.admin.begin() as conn:
            await conn.execute(text('CREATE SCHEMA ' + schema))

        async def drop():
            async with self.admin.begin() as conn:
                await conn.execute(text('DROP SCHEMA ' + schema + ' CASCADE'))

        self.addAsyncCleanup(drop)
        engine = create_async_engine(url, connect_args={'server_settings': {'search_path': schema}})
        self.addAsyncCleanup(engine.dispose)
        async with engine.begin() as conn:
            tables = [m.__table__ for m in (SalesRecord, SalesSync, SalesJob, SalesAnalysis)]
            await conn.run_sync(lambda c: Base.metadata.create_all(c, tables=tables))
        folder = self.enterContext(TemporaryDirectory())
        self.enterContext(patch.multiple(settings, STORAGE_PATH=folder, SALES_GHL_LOCATION_ID='local',
                                         SALES_PREESTIMATE_ENABLED=False))
        self.db = await self.enterAsyncContext(async_sessionmaker(engine, expire_on_commit=False)())
        await store.save(self.db, 'pipelines', {'id': 'p', 'name': 'PIPELINE'})
        self.base = dict(contactId='cx', pipelineId='p', status='open', createdAt=DAY.isoformat(),
                         lastMessageDate=(DAY + timedelta(days=3)).isoformat())
        for i in ('a', 'b'):
            await sync.save_opportunity(self.db, dict(self.base, id=i, name='Office 90%_A ' + i,
                                                       monetaryValue='12.30'))
        await self.db.commit()

    async def test_filter_totals_and_export_use_creation_date_and_stable_order(self):
        filters = dict(from_date=DAY.date(), to_date=DAY.date(), q='90%_')
        deals = await sales.opportunities(filters, 1, 10, self.db)
        self.assertEqual([r['_id'] for r in deals['items']], ['a', 'b'])
        self.assertEqual((await sales.reports(filters, self.db))['value'], '24.60')
        workbook = await sales.export(filters, 'xlsx', self.db)
        sheet = load_workbook(BytesIO(workbook.body)).active
        self.assertEqual([r[0] for r in list(sheet.values)[1:]], ['a', 'b'])
        self.assertEqual((await sales.reports(dict(to_date=DAY.date()-timedelta(days=1)), self.db))['count'], 0)

    async def test_conversation_filter_uses_active_deals_in_this_location_once(self):
        for cid in ['cx', 'other', 'inactive', 'other-location']:
            await store.save(self.db, 'conversations', dict(id=cid, contactId=cid, contactName='Other'))
        await sync.save_opportunity(self.db, dict(self.base, id='c', name='Office 9000A', contactId='other'))
        await sync.save_opportunity(self.db, dict(self.base, id='d', name='Office 90%_A', contactId='inactive'))
        await self.db.execute(text("UPDATE sales_records SET active=false WHERE external_id='d'"))
        with patch.object(settings, 'SALES_GHL_LOCATION_ID', 'outside'):
            await sync.save_opportunity(self.db, dict(self.base, id='d', name='Office 90%_A', contactId='other-location'))
        for q in ('  Office 90%_A ', '90%', '_A'):
            result = await sales.activity(q=q, page=1, db=self.db)
            self.assertEqual(result['total'], 1)
            self.assertEqual(result['items'][0]['_id'], 'cx')
        await store.save(self.db, 'notes', dict(id='note', contactId='cx', body='Example'))
        card = await sales.contact('cx', self.db)
        self.assertEqual([d['_id'] for d in card['opportunities']], ['a', 'b'])
        self.assertEqual([d['_id'] for d in card['notes']], ['note'])
        self.assertEqual(card['calls'], [])

    async def test_reuse_drops_inactive_rows_and_rechecks_visibility_and_filters(self):
        async def load(previous=None, sources=()):
            return await report_data.load(self.db, DAY-timedelta(days=1), DAY+timedelta(days=1),
                                          '', sources, previous=previous)

        first = await load()
        same = await load(first.deal_inputs)
        self.assertEqual(same.summary(), first.summary())
        await sync.save_opportunity(self.db, dict(self.base, id='a', name='Fresh', customFields=[
            {'id': 'f2Zf2ZWmA8gJ78Gru5EK', 'fieldValueString': 'Form'}]))
        await self.db.execute(text("UPDATE sales_records SET active=false WHERE external_id='b'"))
        await sync.save_opportunity(self.db, dict(self.base, id='c', name='Additional'))
        updated = await load(same.deal_inputs)
        self.assertEqual(set(updated.deals), {'a', 'c'})
        self.assertEqual(updated.deals['a']['name'], 'Fresh')
        self.assertEqual((await load(updated.deal_inputs, ('Form',))).deals, {'a': updated.deals['a']})
        await store.save(self.db, 'pipelines', {'id': 'p', 'name': 'Recruiting'})
        restricted = await load(updated.deal_inputs)
        self.assertFalse(restricted.deals)
        self.assertFalse(restricted.deal_inputs)
