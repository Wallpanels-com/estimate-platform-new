"""Private note imports: grounded numbers, receipts, persisted estimates and ACLs."""
import sys, uuid, tempfile, json
from pathlib import Path
from decimal import Decimal
from types import SimpleNamespace as O
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch, AsyncMock
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from fastapi import HTTPException
from starlette.requests import Request
sys.path[:0]=[str(Path(__file__).resolve().parents[1]/'apps/backend'),str(Path(__file__).parent)]
from app.core.config import settings
from app.core.database import Base
from app.models.sales import SalesEstimateDraft
from app.models.estimate import Estimate, LineItem, EstimateImage
from app.services.sales import preestimates as p
from app.services.page_access import authorize_request
from app.services.photo_pair_trial import can_read, PRIVATE_KEY
from app.api.v1.estimates import estimate_register
from test_estimate_branches import AsyncSessionAdapter


def row(**kw):
    return dict(source_lines=[1],source_quote=None,kind='item',name='Kitchen cabinets',zone='Kitchen',zone_type='cabinet',quantity='17,6',unit='LF',unit_price='1200',total_price='21120',width=None,height=None,dimension_unit='ft',material=None,uncertain=False,photo_id=None,**kw)


class GroundedExtraction(TestCase):
    def test_decimal_comma_and_server_arithmetic(self):
        r,w=p.verified({'is_estimate':True,'rows':[row()]},'Kitchen cabinets - 17,6 Lin x 1200 = 21120',[])
        self.assertEqual(r[0]['total'],'21120.00');self.assertEqual(r[0]['quantity'],'17.60');self.assertFalse(r[0]['is_tbd'])

    def test_question_and_mismatched_sum_are_not_confirmed_prices(self):
        for text,total in [('Kitchen cabinets - 17,6 Lin x 1200 = 21120?', '21120'),('Kitchen cabinets - 17,6 Lin x 1200 = 20000','20000')]:
            entry=row();entry['total_price']=total
            r,w=p.verified({'is_estimate':True,'rows':[entry]},text,[])
            self.assertTrue(r[0]['is_tbd']);self.assertTrue(w);self.assertEqual(r[0]['total'],'21120.00')

    def test_invented_numbers_materials_and_uncovered_lines_rejected(self):
        text='Kitchen cabinets - 17,6 Lin x 1200 = 21120'
        for field,value in [('unit_price','1300'),('material','oak'),('source_lines',[2])]:
            entry=row();entry[field]=value
            with self.assertRaises(ValueError):p.verified({'is_estimate':True,'rows':[entry]},text,[])
        with self.assertRaises(ValueError):p.verified({'is_estimate':True,'rows':[row()]},text+'\nextra scope',[])
        entry=row();entry['source_lines']=[1,1]
        with self.assertRaises(ValueError):p.verified({'is_estimate':True,'rows':[entry]},text,[])

    def test_unknown_photo_is_never_used(self):
        entry=row();entry['photo_id']='invented'
        r,_=p.verified({'is_estimate':True,'rows':[entry]},'Kitchen cabinets - 17,6 Lin x 1200 = 21120',[])
        self.assertIsNone(r[0]['photo_id'])

    def test_html_notes_and_customer_messages(self):
        self.assertEqual(p.note_text({'body':'<p>Kitchen &amp; bar</p><p>4 x 550</p>'}),'Kitchen & bar\n4 x 550')
        self.assertFalse(p.candidate('messages',{'messageType':'TYPE_SMS','body':'Kitchen 17 x 1200'}))
        self.assertTrue(p.candidate('messages',{'messageType':'TYPE_INTERNAL_COMMENT','body':'Kitchen 17 x 1200'}))
        self.assertEqual(p.verified({'is_estimate':False,'rows':[]},'Appointment at 4',[]),([],[]))

    def test_bundled_photos_are_valid_and_full_catalog_is_described(self):
        from PIL import Image
        catalog=p.photo_catalog();self.assertGreater(len(catalog),0)
        for photo in catalog:
            self.assertTrue(photo['description']);self.assertTrue(photo['url'].startswith('https://drive.google.com/'))
            path=p.ASSETS/(photo['id']+'.jpg')
            if path.exists():
                with Image.open(path) as image:image.verify()


class ImportWorkflow(IsolatedAsyncioTestCase):
    async def test_only_new_internal_note_revisions_queue_automatically(self):
        payload={'messageType':'TYPE_INTERNAL_COMMENT','body':'Kitchen 4 x 550','dateAdded':'2026-11-26T12:00:00Z','contactId':'client'}
        with patch.object(settings,'SALES_PREESTIMATE_ENABLED',True),patch.object(settings,'SALES_PREESTIMATE_START_AT','2026-11-26T10:00:00Z'),patch.object(p,'queue_draft',AsyncMock()) as q:
            await p.maybe_queue(O(),'messages',payload,'note',None);q.assert_awaited_once();q.reset_mock()
            await p.maybe_queue(O(),'messages',payload,'note',payload);q.assert_not_awaited()
            await p.maybe_queue(O(),'messages',{**payload,'dateAdded':'2025-01-01T00:00:00Z'},'old',None);q.assert_not_awaited()
            await p.maybe_queue(O(),'messages',{**payload,'messageType':'TYPE_SMS'},'customer',None);q.assert_not_awaited()

    async def test_only_owner_can_queue_local_writes(self):
        owner=O(id=uuid.uuid4(),is_active=True,page_access=None)
        employee=O(id=uuid.uuid4(),is_active=True,page_access=['sales','estimates'],role='admin')
        with patch.object(settings,'ACCESS_MANAGER_USER_ID',owner.id):
            for path in ('/sales/preestimates/test','/sales/preestimates/source','/sales/preestimates/'+'a'*64+'/retry'):
                req=Request({'type':'http','method':'POST','path':'/api/v1'+path,'headers':[]})
                await authorize_request(owner,O(),req)
                with self.assertRaises(HTTPException):await authorize_request(employee,O(),req)
            with self.assertRaises(HTTPException):
                await authorize_request(owner,O(),Request({'type':'http','method':'POST','path':'/api/v1/sales/messages','headers':[]}))

    async def test_created_preestimate_persists_items_photo_and_private_marker(self):
        engine=create_engine('sqlite://');self.addCleanup(engine.dispose);Base.metadata.create_all(engine)
        owner=O(id=uuid.uuid4(),is_active=True,name='Owner',email='owner',page_access=None)
        employee=O(id=uuid.uuid4(),is_active=True,page_access=None)
        text='Kitchen cabinets - 17,6 Lin x 1200 = 21120'
        entry=row();entry['photo_id']=next(x['id'] for x in p.photo_catalog() if (p.ASSETS/(x['id']+'.jpg')).is_file())
        rows,warnings=p.verified({'is_estimate':True,'rows':[entry]},text,p.photo_catalog())
        tbd={**rows[0],'name':'Pocket doors','quantity':None,'unit_price':None,'total':'3000','is_tbd':True}
        receipt=SalesEstimateDraft(location_id='test',fingerprint='a'*64,source_kind='test',source_id='test',source_text=text,client_name='CRM Client',status='queued',payload={},created_at=p.now(),updated_at=p.now())
        with tempfile.TemporaryDirectory() as directory,patch.object(settings,'STORAGE_PATH',directory),patch.object(settings,'ACCESS_MANAGER_USER_ID',owner.id):
            cached=Path(directory)/'downloaded.jpg'
            cached.write_bytes((p.ASSETS/(entry['photo_id']+'.jpg')).read_bytes())
            rows[0]['photo_path']=str(cached)
            with Session(engine) as session:
                db=AsyncSessionAdapter(session);session.add(receipt)
                await p.create_estimate(db,receipt,owner,rows+[tbd],warnings);session.commit();eid=uuid.UUID(receipt.estimate_id)
            cached.unlink()  # The estimate must own a durable copy, independent of Drive/cache.
            with Session(engine) as session:
                est=session.get(Estimate,eid)
                self.assertEqual(est.title,'CRM Client');self.assertEqual(est.type,'pre');self.assertEqual(est.status,'draft')
                self.assertEqual(est.subtotal,Decimal('21120'));self.assertEqual(est.pdf_layout[PRIVATE_KEY],str(owner.id))
                self.assertTrue(can_read(est.pdf_layout,owner));self.assertFalse(can_read(est.pdf_layout,employee))
                items=session.scalars(select(LineItem).where(LineItem.estimate_id==eid)).all()
                self.assertEqual(len(items),2);self.assertEqual(items[1].total_price,0);self.assertTrue(items[1].is_tbd)
                photo=session.scalar(select(EstimateImage).where(EstimateImage.estimate_id==eid));self.assertTrue(Path(photo.file_path).is_file())
                self.assertEqual(await estimate_register(AsyncSessionAdapter(session),user=employee),[])

class ProviderBackoff(IsolatedAsyncioTestCase):
    async def test_rate_limit_is_shared_and_does_not_create_estimate(self):
        owner=O(id=uuid.uuid4(),is_active=True)
        receipt=O(source_kind='test',client_name='Test',status='queued',source_text='Cabinets 10 x 20',payload={})
        job=O(payload={'fingerprint':'a'*64},attempts=0,next_run=p.now())
        db=O(get=AsyncMock(side_effect=[receipt,owner,None]),add=lambda x:None)
        with patch.object(settings,'ACCESS_MANAGER_USER_ID',owner.id),patch.object(settings,'SALES_PREESTIMATE_ENABLED',True),patch.object(settings,'SALES_PREESTIMATE_GROQ_API_KEY','test'),patch.object(p,'client_name_for',AsyncMock(return_value='Test')),patch.object(p,'extract',AsyncMock(side_effect=p.ProviderError(429,'90'))):
            self.assertFalse(await p.process(db,job));self.assertEqual(receipt.status,'error')
            self.assertGreater((job.next_run-p.now()).total_seconds(),85)

    async def test_completed_receipt_never_calls_provider_again(self):
        db=O(get=AsyncMock(return_value=O(status='ready')))
        with patch.object(p,'extract',AsyncMock()) as ai:
            self.assertTrue(await p.process(db,O(payload={'fingerprint':'a'*64})));ai.assert_not_awaited()

class NumericRoles(TestCase):
    def test_lone_price_cannot_become_quantity(self):
        entry=row();entry.update(name='Glass doors',quantity='1500',unit='ea',unit_price=None,total_price='1500')
        rows,_=p.verified({'is_estimate':True,'rows':[entry]},'Glass doors - 1500',[])
        self.assertIsNone(rows[0]['quantity']);self.assertEqual(rows[0]['total'],'1500.00')

    def test_invented_linear_unit_removed_without_losing_explicit_price(self):
        entry=row();entry.update(name='Lower cabinetry',quantity='4',unit='LF',unit_price='550',total_price='2200')
        rows,warnings=p.verified({'is_estimate':True,'rows':[entry]},'Lower cabinetry - 4 x 550 = 2200',[])
        self.assertTrue(rows[0]['unit_unknown']);self.assertEqual(rows[0]['unit'],'ea')
        self.assertFalse(rows[0]['is_tbd']);self.assertEqual(rows[0]['total'],'2200.00');self.assertTrue(warnings)

class PhotoShortlist(TestCase):
    def test_prompt_is_bounded_and_relevant_for_english_and_russian(self):
        for text,category in [('Kitchen cabinetry, bar shelves, island','Kitchens'),('Кухня шкафы остров','Kitchens'),('TV wall panels for living room','Tv walls')]:
            photos=p.catalog_for_text(text)
            self.assertLessEqual(len(photos),20)
            self.assertTrue(any(category.lower().rstrip('s') in photo['category'].lower() for photo in photos))

class OptionalHeadingFields(TestCase):
    def test_heading_null_units_and_omitted_explicit_quantity(self):
        heading=row();heading.update(kind='heading',name='Living room:',zone='Living room',zone_type='wall',quantity=None,unit=None,unit_price=None,total_price=None,dimension_unit=None)
        entry=row();entry.update(source_lines=[2],name='TV wall oak panels',zone='Living room',zone_type='wall',quantity=None,unit=None,unit_price='50',total_price='4000',width='10',height='8',material='oak')
        rows,_=p.verified({'is_estimate':True,'rows':[heading,entry]},'Living room:\nTV wall oak panels, 10 ft wide x 8 ft high, 80 sq ft x 50 = 4000',[])
        self.assertEqual(rows[0]['quantity'],'80.00');self.assertEqual(rows[0]['unit'],'SF')
        self.assertEqual(rows[0]['dimensions'],{'width':Decimal('10'),'height':Decimal('8')})


class NoteAuthor(IsolatedAsyncioTestCase):
    def setUp(self):
        self.owner=O(id=uuid.uuid4(),name='Owner',email='owner',is_active=True)

    async def test_crm_author_is_resolved_from_note_user_not_contact_assignee(self):
        for kind in ('messages','notes'):
            receipt=O(source_kind=kind,source_id='note')
            source=O(payload={'userId':'jenny','assignedTo':'other','body':'Prepared by someone else'})
            staff=O(active=False,payload={'firstName':'Jenny','lastName':'Cartner'})
            with patch.object(p,'get_record',AsyncMock(side_effect=[source,staff])) as get:
                author=await p.author_for(O(),receipt,self.owner)
            self.assertEqual(author,{'author_id':'jenny','author_name':'Jenny Cartner','author_source':'crm'})
            self.assertEqual(get.call_args_list[1].args[1:],('users','jenny'))

    async def test_missing_crm_author_does_not_become_owner_or_assignee(self):
        for payload in ({'assignedTo':'jenny'}, {'userId':'missing'}):
            values=[O(payload=payload)]+([None] if payload.get('userId') else [])
            with patch.object(p,'get_record',AsyncMock(side_effect=values)):
                author=await p.author_for(O(),O(source_kind='notes',source_id='note'),self.owner)
            self.assertIsNone(author['author_name'])

    async def test_manual_test_uses_authenticated_test_account(self):
        with patch.object(p,'get_record',AsyncMock()) as get:
            author=await p.author_for(O(),O(source_kind='test'),self.owner)
        self.assertEqual(author['author_name'],'Owner');get.assert_not_awaited()

    async def test_crm_draft_is_shared_with_original_note_author(self):
        engine=create_engine('sqlite://');self.addCleanup(engine.dispose);Base.metadata.create_all(engine)
        receipt=SalesEstimateDraft(location_id='test',fingerprint='b'*64,source_kind='messages',source_id='note',source_text='Kitchen 1200',client_name='Test client',status='queued',payload={},created_at=p.now(),updated_at=p.now())
        with patch.object(settings,'ACCESS_MANAGER_USER_ID',self.owner.id),patch.object(p,'get_record',AsyncMock(side_effect=[O(payload={'userId':'jenny'}),O(payload={'name':'Jenny Cartner'})])):
            with Session(engine) as session:
                session.add(receipt)
                await p.create_estimate(AsyncSessionAdapter(session),receipt,self.owner,[],[])
                session.commit()
                est=session.get(Estimate,uuid.UUID(receipt.estimate_id))
                self.assertEqual(est.prepared_by,'Jenny Cartner')
                self.assertEqual(est.created_by_name,'Jenny Cartner')
                self.assertEqual(est.user_id,self.owner.id)
                self.assertEqual(est.pdf_layout['sales_note_import']['author_id'],'jenny')
                self.assertTrue(can_read(est.pdf_layout,self.owner))
                self.assertNotIn(PRIVATE_KEY, est.pdf_layout)
                self.assertTrue(can_read(est.pdf_layout,O(id=uuid.uuid4(),is_active=True)))

    async def test_repeat_source_repairs_only_old_private_pilot_authorship(self):
        receipt=O(status='ready',estimate_id=str(uuid.uuid4()),source_kind='messages',source_id='note',fingerprint='b'*64,payload={'total':'1200','photos':['original']})
        provenance={'fingerprint':receipt.fingerprint,'source_kind':'messages','source_id':'note'}
        estimate=O(deleted_at=None,user_id=self.owner.id,prepared_by='Owner',created_by_name='Owner',updated_by_name='Owner',subtotal=1200,
                   pdf_layout={PRIVATE_KEY:str(self.owner.id),'sales_note_import':provenance})
        db=O(get=AsyncMock(return_value=estimate))
        author={'author_id':'jenny','author_name':'Jenny Cartner','author_source':'crm'}
        with patch.object(p,'author_for',AsyncMock(return_value=author)) as resolve:
            await p.refresh_legacy_author(db,receipt,self.owner)
            await p.refresh_legacy_author(db,receipt,self.owner)
            resolve.assert_awaited_once()
        self.assertEqual(estimate.prepared_by,'Jenny Cartner');self.assertEqual(estimate.created_by_name,'Jenny Cartner')
        self.assertEqual(estimate.user_id,self.owner.id);self.assertEqual(estimate.subtotal,1200)
        self.assertEqual(receipt.payload['photos'],['original'])
        self.assertEqual(estimate.updated_by_name,'Owner')

    async def test_legacy_repair_does_not_touch_other_author_or_nonprivate_estimate(self):
        receipt=O(status='ready',estimate_id=str(uuid.uuid4()),source_kind='messages',source_id='note',fingerprint='b'*64)
        for marker,name in [(None,'Owner'),(str(self.owner.id),'Manual author')]:
            estimate=O(deleted_at=None,user_id=self.owner.id,prepared_by=name,created_by_name=name,
                       pdf_layout={PRIVATE_KEY:marker,'sales_note_import':{'fingerprint':receipt.fingerprint,'source_kind':'messages','source_id':'note'}})
            with patch.object(p,'author_for',AsyncMock()) as resolve:
                await p.refresh_legacy_author(O(get=AsyncMock(return_value=estimate)),receipt,self.owner)
                resolve.assert_not_awaited()
