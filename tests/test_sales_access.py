"""Sales Control is opt-in, revocable, and independent of owner-private QA."""
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace as O
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch
from fastapi import HTTPException
from test_page_access import user, request
from app.services import page_access as access
from app.services.photo_pair_trial import private_available, can_read, PRIVATE_KEY
from app.schemas.auth import UserAccessUpdate, UserCreate
from app.api.v1 import users, sales_preestimates


class SalesAccess(IsolatedAsyncioTestCase):
    async def test_owner_grants_and_revokes_sales_without_granting_other_pages(self):
        owner=user([])
        employee=user([]);employee.updated_at=datetime.now(timezone.utc)
        db=O(execute=AsyncMock(return_value=O(scalar_one_or_none=lambda:employee)),commit=AsyncMock())
        with patch.object(access.settings,'ACCESS_MANAGER_USER_ID',owner.id):
            self.assertFalse(access.can_view_sales(employee))
            result=await users.update_user_access(employee.id,UserAccessUpdate(pages=['sales_control'],expected_updated_at=employee.updated_at),db,owner)
            self.assertEqual(result['pages'],['sales_control'])
            self.assertTrue(access.can_view_sales(employee))
            self.assertFalse(access.is_access_manager(employee))
            self.assertFalse(private_available(employee))
            self.assertFalse(can_read({PRIVATE_KEY:str(employee.id)},employee))
            for path in ('/sales/status','/sales/export','/sales/contacts/example','/sales/recordings/call'):
                await access.authorize_request(employee,db,request(path))
            for path in ('/estimates','/users','/hr/candidates'):
                with self.assertRaises(HTTPException):await access.authorize_request(employee,db,request(path))
            with self.assertRaises(HTTPException):
                await users.update_user_access(owner.id,UserAccessUpdate(pages=list(access.PAGES),expected_updated_at=employee.updated_at),db,employee)
            await users.update_user_access(employee.id,UserAccessUpdate(pages=[],expected_updated_at=employee.updated_at),db,owner)
            self.assertFalse(access.can_view_sales(employee))
            with self.assertRaises(HTTPException):await access.authorize_request(employee,db,request('/sales/status'))
            self.assertTrue(access.can_view_sales(owner))
        self.assertEqual(db.commit.await_count,2)

    async def test_default_disabled_inactive_and_portal_boundaries(self):
        for pages in (None,[],['estimates'],['users'],['sales']):
            self.assertFalse(access.can_view_sales(user(pages)))
        employee=user(['sales_control']);employee.is_active=False
        self.assertFalse(access.can_view_sales(employee));employee.is_active=True
        employee._portal_profile={'owner':False,'module':'estimating','pages':[]}
        self.assertFalse(access.can_view_sales(employee))
        employee._portal_profile['pages']=['sales_control']
        self.assertTrue(access.can_view_sales(employee))
        employee._portal_profile['module']='hr'
        self.assertFalse(access.can_view_sales(employee))
        # Both create and update schemas accept all seven grants.
        UserAccessUpdate(pages=list(access.PAGES),expected_updated_at=datetime.now(timezone.utc))
        UserCreate(email='qa.employee',name='QA',password='long-test-password',page_access=list(access.PAGES))

    async def test_private_tests_remain_owner_only_and_crm_is_readonly(self):
        employee=user(['sales_control'])
        await access.authorize_request(employee,O(),request('/sales/preestimates/source','POST'))
        for path,method,code in [('/sales/preestimates/test','POST',403),('/sales/numbers','DELETE',405)]:
            with self.assertRaises(HTTPException) as error:
                await access.authorize_request(employee,O(),request(path,method))
            self.assertEqual(error.exception.status_code,code)
        db=O(get=AsyncMock(return_value=O(source_kind='test',status='error')))
        with patch.object(sales_preestimates.settings,'SALES_PREESTIMATE_ENABLED',True):
            with self.assertRaises(HTTPException) as error:
                await sales_preestimates.retry('a'*64,db,employee)
            self.assertEqual(error.exception.status_code,404)

    async def test_private_drafts_are_filtered_before_count_and_pagination(self):
        db=O(scalar=AsyncMock(return_value=0),scalars=AsyncMock(return_value=O(all=lambda:[])))
        employee=user(['sales_control'])
        with patch.object(sales_preestimates,'library_status',return_value={}),patch.object(sales_preestimates,'usage_status',return_value={}):
            result=await sales_preestimates.listing(None,1,db,employee)
        self.assertFalse(result['test_import_enabled'])
        for call in (db.scalar.call_args,db.scalars.call_args):
            query=call.args[0].compile(compile_kwargs={'literal_binds':True})
            self.assertIn("source_kind != 'test'",str(query))
