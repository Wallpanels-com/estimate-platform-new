"""Page boundary tests: immutable owner, fail-closed APIs and Quick isolation."""
import sys, uuid, json
from pathlib import Path
from types import SimpleNamespace as O
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import AsyncMock, patch
from starlette.requests import Request
from fastapi import HTTPException
from pydantic import ValidationError
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.services import page_access as access
from app.schemas.auth import UserAccessUpdate
from app.api.v1 import users
from datetime import datetime, timezone


def request(path, method='GET', body=None):
    async def receive(): return {'type':'http.request','body':json.dumps(body or {}).encode()}
    return Request({'type':'http','method':method,'path':'/api/v1'+path,'headers':[],'query_string':b''}, receive)


def user(pages=None): return O(id=uuid.uuid4(), is_active=True, page_access=pages, email='employee', name='Employee')


class PageAccess(IsolatedAsyncioTestCase):
    async def test_default_access_and_owner_identity_do_not_depend_on_login_or_role(self):
        employee=user(); self.assertEqual(access.allowed_pages(employee), list(access.LEGACY_PAGES))
        employee.page_access=[]; self.assertFalse(access.allowed_pages(employee))
        with patch.object(access.settings,'ACCESS_MANAGER_USER_ID', employee.id):
            employee.email='renamed'; employee.name='Renamed'; employee.role='user'
            self.assertTrue(access.is_access_manager(employee))
            self.assertEqual(access.allowed_pages(employee), list(access.PAGES))
            self.assertFalse(access.is_access_manager(user()))
        employee.is_active=False
        with patch.object(access.settings,'ACCESS_MANAGER_USER_ID', employee.id): self.assertFalse(access.is_access_manager(employee))

    async def test_page_and_write_guards(self):
        cases=[
          (['estimates'],'/estimates','GET',True), (['quick_estimate'],'/estimates','GET',False),
          (['trash'],'/estimates/trash','GET',True), (['estimates'],'/estimates/trash','GET',False),
          (['users'],'/users','GET',True), (['estimates'],'/users','GET',False),
          (['users'],'/users','POST',False), (['users'],'/users/'+str(uuid.uuid4())+'/password','POST',False),
          (['users'],'/users/'+str(uuid.uuid4())+'/access','PUT',False),
          (['estimates'],'/pricing/schema','GET',True), (['quick_estimate'],'/pricing/quick-config','GET',True),
          (['estimates'],'/pricing/catalog/items/id/quote','POST',True),
          (['estimates'],'/pricing/config','PUT',False), (['estimates'],'/pricing/catalog/categories/quote','PUT',False), (['estimates'],'/pricing/catalog/items','POST',False),
          (['price_book'],'/pricing/config','PUT',True), (['price_book'],'/pricing/catalog/categories/id','DELETE',True),
          (['trash'],'/pricing/catalog','GET',False), ([], '/voice/extract','POST',False),
          ([], '/auth/me','GET',True), ([], '/auth/password','POST',True),
          (list(access.PAGES),'/audit','GET',False), (list(access.PAGES),'/operations/backups','POST',False),
          ([], '/future-hr-api','GET',False),
            (None, '/hr/vacancies','GET',False),
            (['hr'], '/hr/vacancies','GET',True),
            (['hr'], '/hr/candidates','PATCH',True),
        ]
        for pages,path,method,allowed in cases:
            with self.subTest(path=path,method=method,pages=pages):
                if allowed: await access.authorize_request(user(pages),O(),request(path,method))
                else:
                    with self.assertRaises(HTTPException) as error: await access.authorize_request(user(pages),O(),request(path,method))
                    self.assertEqual(error.exception.status_code,403)

    async def test_record_media_document_and_type_change_cannot_bypass_grants(self):
        ident=uuid.uuid4()
        for kind in ('pre','final','quick'):
            db=O(execute=AsyncMock(return_value=O(first=lambda:O(type=kind,deleted_at=None))))
            for path in (f'/estimates/{ident}', f'/pdf/{ident}/pre-estimate', f'/media/{ident}', f'/documents/{ident}'):
                with self.subTest(kind=kind,path=path):
                    if kind=='quick': await access.authorize_request(user(['quick_estimate']),db,request(path))
                    else:
                        with self.assertRaises(HTTPException): await access.authorize_request(user(['quick_estimate']),db,request(path))
                    await access.authorize_request(user(['estimates']),db,request(path))
        for method,suffix,body in [('PATCH','',{'type':'pre'}),('POST','/mode',{'mode':'final'})]:
            with self.assertRaises(HTTPException): await access.authorize_request(user(['quick_estimate']),db,request(f'/estimates/{ident}'+suffix,method,body))
        with self.assertRaises(HTTPException): await access.authorize_request(user(['quick_estimate']),db,request(f'/estimates/{str(ident).upper()}','PATCH',{'type':'pre'}))
        with self.assertRaises(HTTPException): await access.authorize_request(user(['quick_estimate']),O(),request('/estimates','POST',{'type':'pre'}))
        await access.authorize_request(user(['quick_estimate']),O(),request('/estimates','POST',{'type':'quick'}))

    async def test_shared_agreement_keeps_record_grants_and_private_estimates(self):
        ident = uuid.uuid4()
        for kind in ('pre', 'final', 'quick'):
            row = O(type=kind, deleted_at=None, pdf_layout={})
            db = O(execute=AsyncMock(return_value=O(first=lambda: row)))
            for method, suffix in [('GET', ''), ('PUT', ''), ('POST', '/preview')]:
                req = request(f'/estimates/{ident}/service-agreement{suffix}', method)
                await access.authorize_request(user(['estimates']), db, req)
                with self.assertRaises(HTTPException):
                    await access.authorize_request(user(['hr']), db, req)
                row.pdf_layout = {'private_preview_owner': str(uuid.uuid4())}
                with self.assertRaises(HTTPException) as error:
                    await access.authorize_request(user(['estimates']), db, req)
                self.assertEqual(error.exception.status_code, 404)
                row.pdf_layout = {}

    async def test_owner_cannot_be_locked_out_and_stale_access_edits_are_rejected(self):
        owner=user([]); owner.updated_at=datetime.now(timezone.utc)
        db=O(execute=AsyncMock(return_value=O(scalar_one_or_none=lambda:owner)),commit=AsyncMock())
        with patch.object(access.settings,'ACCESS_MANAGER_USER_ID', owner.id):
            with self.assertRaises(HTTPException) as error: await users.update_user_access(owner.id,UserAccessUpdate(pages=[],expected_updated_at=owner.updated_at),db,owner)
            self.assertEqual(error.exception.status_code,409)
            with self.assertRaises(HTTPException) as error: await users.update_user_access(owner.id,UserAccessUpdate(pages=list(access.PAGES),expected_updated_at=datetime(2000,1,1,tzinfo=timezone.utc)),db,owner)
            self.assertEqual(error.exception.status_code,409)
        db.commit.assert_not_awaited()
        for pages in (['unknown'],['users','users']):
            with self.assertRaises(ValidationError): UserAccessUpdate(pages=pages,expected_updated_at=owner.updated_at)


class EstimateRoles(IsolatedAsyncioTestCase):
    def test_historical_filters_do_not_grant_access_or_duplicate_creators(self):
        from app.api.v1.estimates import author_filters
        mary, kate, anton = [user(['estimates']) for _ in range(3)]
        for person, name in [(mary, 'Mary Razumna'), (kate, 'Katherina Ostroglo'), (anton, 'Anthony Kosariev')]:
            person.name, person.estimate_slot, person.estimate_mode = name, None, 'view'
        anton.estimate_mode = 'create'
        for mode in ('view', 'create'):
            mary.estimate_mode = mode
            filters = author_filters([mary, kate, anton])
            self.assertCountEqual([a.name for a in filters], ['Mary Razumna', 'Anthony Kosariev', 'Anthony Philipson'])
            self.assertEqual(next(a for a in filters if a.name == mary.name).portrait_name, 'Razumna Mariia')
            self.assertIsNone(next(a for a in filters if a.name == 'Anthony Philipson').portrait_name)
            self.assertEqual(access.estimate_mode(mary), mode)

    async def test_viewer_reads_but_cannot_write_or_generate_exports(self):
        person = user(['estimates', 'quick_estimate', 'trash', 'sales_control'])
        person.estimate_mode = 'view'
        person.studio_pilot = True
        self.assertNotIn('quick_estimate', access.profile_pages(person))
        db = O(execute=AsyncMock(return_value=O(first=lambda: O(type="pre", deleted_at=None))))
        item = '/estimates/' + str(uuid.uuid4())
        for path in ('/estimates', item, '/estimates/trash', '/estimates/managers',
                     '/estimates/managers/photos', '/media/' + str(uuid.uuid4())):
            await access.authorize_request(person, db, request(path))
        for path, method in [
            ('/estimates', 'POST'), (item, 'PATCH'), (item, 'DELETE'), (item+'/mode', 'POST'),
            (item+'/restore', 'POST'), (item+'/duplicate', 'POST'), (item+'/permanent', 'DELETE'),
            (item+'/line-items', 'POST'), (item+'/presentation-tax', 'GET'),
            ('/pdf/'+str(uuid.uuid4())+'/download', 'GET'), ('/sales/preestimates/source', 'POST'),
            ('/sales/preestimates/'+'a'*64+'/retry', 'POST'), ('/voice/parse', 'POST'),
            ('/crm-reports', 'GET'), ('/users', 'GET')
        ]:
            with self.subTest(path=path), self.assertRaises(HTTPException) as denied:
                await access.authorize_request(person, db, request(path, method, {'type': 'quick'}))
            self.assertEqual(denied.exception.status_code, 403)

    async def test_viewing_final_does_not_synchronize_or_save(self):
        from app.api.v1 import estimates
        person = user(['estimates'])
        person.estimate_mode = 'view'
        final = O(id=uuid.uuid4(), source_estimate_id=uuid.uuid4())
        db = O(commit=AsyncMock())
        with patch.object(estimates, 'load_estimate', AsyncMock(return_value=final)), \
             patch.object(estimates, 'synchronize', AsyncMock()) as sync:
            self.assertIs(await estimates.get_estimate(final.id, db, person), final)
            sync.assert_not_awaited()
            db.commit.assert_not_awaited()

    async def test_studio_does_not_grant_unassigned_pages(self):
        employee = user(['estimates'])
        employee.studio_pilot = True
        self.assertTrue(access.studio_enabled(employee))
        self.assertFalse(access.can_use_owner_preview(employee))
        self.assertFalse(access.is_access_manager(employee))
        other = user(['estimates'])
        other.name = employee.name
        self.assertTrue(access.studio_enabled(other))
        await access.authorize_request(other, None, request('/estimates/managers'))
        other.page_access = []
        with self.assertRaises(HTTPException):
            await access.authorize_request(other, None, request('/estimates/managers'))
        employee.is_active = False
        self.assertFalse(access.studio_enabled(employee))
        employee.is_active = True
        employee.deleted_at = datetime.now(timezone.utc)
        self.assertFalse(access.studio_enabled(employee))

    async def test_mode_only_changes_and_older_clients(self):
        owner, person = user([]), user(['estimates'])
        person.estimate_mode = 'create'
        person.updated_at = datetime.now(timezone.utc)
        db = O(execute=AsyncMock(return_value=O(scalar_one_or_none=lambda: person)), commit=AsyncMock())
        with patch.object(access.settings, 'ACCESS_MANAGER_USER_ID', owner.id):
            for value, expected in [('view','view'), (None,'view'), ('create','create')]:
                data = UserAccessUpdate(pages=['estimates'], estimate_mode=value, expected_updated_at=person.updated_at)
                saved = await users.update_user_access(person.id, data, db, owner)
                self.assertEqual(saved['estimate_mode'], expected)
                self.assertEqual(saved['pages'], ['estimates'])


class ForeignZoneBoundary(IsolatedAsyncioTestCase):
    async def test_foreign_zone_cannot_be_written_through_an_allowed_estimate(self):
        from app.api.v1 import estimates
        from app.schemas.estimate import LineItemCreate, LineItemUpdate
        from unittest.mock import Mock
        own=uuid.uuid4(); foreign=uuid.uuid4(); est=O(id=uuid.uuid4(), zones=[O(id=own)])
        item=O(zone_id=own)
        db=O(add=Mock(),execute=AsyncMock(return_value=O(scalar_one_or_none=lambda:item)),commit=AsyncMock())
        with patch.object(estimates,'load_estimate',new=AsyncMock(return_value=est)):
            with self.assertRaises(HTTPException) as error:
                await estimates.create_line_item(est.id,LineItemCreate(name='Scope',zone_id=foreign),db,O())
            self.assertEqual(error.exception.status_code,404)
            with self.assertRaises(HTTPException) as error:
                await estimates.update_line_item(est.id,uuid.uuid4(),LineItemUpdate(zone_id=foreign),db,O())
            self.assertEqual(error.exception.status_code,404)
        self.assertEqual(item.zone_id,own)
        db.add.assert_not_called();db.commit.assert_not_awaited()
