"""Private self-service flow, strict inputs, authorization and optional real-Postgres races."""
import asyncio
from copy import deepcopy
from datetime import datetime, timezone
import os
from pathlib import Path
import sys
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase, TestCase, skipUnless
from unittest.mock import AsyncMock, patch
from uuid import uuid4

os.environ.setdefault('DATABASE_URL', 'postgresql+asyncpg://unused:unused@127.0.0.1:55432/unused')
os.environ.setdefault('SECRET_KEY', 'unit-tests-only')
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import TypeAdapter, ValidationError
from starlette.requests import Request
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from sqlalchemy.engine import make_url
from app.api.deps import get_current_user
from app.api.v1 import employee_pilot as api
from app.api.v1.auth import user_profile
from app.core.database import get_db, Base
from app.models.employee_pilot import EmployeePilotState, LeavePolicyVersion
from app.models.user import User
from app.schemas.employee_pilot import EmployeeCommand
from app.services import employee_pilot as service, page_access as access

adapter = TypeAdapter(EmployeeCommand)
NOW = '2026-12-11T20:00:00+00:00'


def command(action, **fields):
    return adapter.validate_python({'revision': 0, 'action': action, **fields})


def absence(**fields):
    return command('request_create', type='annual', start_date='2027-01-04', end_date='2027-01-06', **fields)


def person(**overrides):
    values = dict(id=uuid4(), is_active=True, deleted_at=None, page_access=[], role='user',
                  email='owner@example.com', name='Owner', onboarding_completed=True,
                  created_at=datetime.now(timezone.utc))
    return SimpleNamespace(**(values | overrides))


class EmployeePilotFlowTests(TestCase):
    def test_default_state_is_independent_and_does_not_include_personnel_data(self):
        first = service.initial_data()
        self.assertEqual(first['requests'], [])
        self.assertEqual(len(first['tasks']), 3)
        self.assertEqual(len(first['documents']), 2)
        self.assertNotIn('salary', first)
        first['tasks'][0]['completed'] = True
        self.assertFalse(service.initial_data()['tasks'][0]['completed'])

    def test_submit_then_approve_records_days_history_and_onboarding(self):
        original = service.initial_data()
        state = service.transition(original, absence(), now=NOW)
        row = state['requests'][0]
        self.assertEqual((row['days'], row['status']), (3, 'pending'))
        self.assertTrue(state['tasks'][2]['completed'])
        self.assertEqual(original['requests'], [])
        approved = service.transition(state, command('request_review', request_id=row['id'], decision='approved', comment='Тест'), now=NOW)
        self.assertEqual(approved['requests'][0]['status'], 'approved')
        self.assertEqual(approved['requests'][0]['review_comment'], 'Тест')
        self.assertEqual(approved['activity'][0]['title'], 'Заявка одобрена')
        for action in ('request_cancel', 'request_review'):
            values = {'request_id': row['id']}
            if action == 'request_review': values['decision'] = 'approved'
            with self.assertRaises(HTTPException) as error:
                service.transition(approved, command(action, **values))
            self.assertEqual(error.exception.status_code, 409)

    def test_withdraw_or_reject_releases_period_and_old_sick_days_are_allowed(self):
        for action in ('request_cancel', 'request_review'):
            state = service.transition(service.initial_data(), absence())
            values = {'request_id': state['requests'][0]['id']}
            if action == 'request_review': values.update(decision='rejected', comment='Другой период')
            result = service.transition(state, command(action, **values))
            repeated = service.transition(result, absence())
            self.assertEqual(len(repeated['requests']), 2)
        old = command('request_create', type='sick', start_date='2024-02-28', end_date='2024-03-01')
        self.assertEqual(service.transition(service.initial_data(), old)['requests'][0]['days'], 3)

    def test_overlap_including_touching_boundary_is_rejected_without_change(self):
        state = service.transition(service.initial_data(), absence())
        before = deepcopy(state)
        for start, end in [('2027-01-06','2027-01-07'),('2027-01-01','2027-01-04'),('2027-01-05','2027-01-05')]:
            with self.assertRaises(HTTPException) as error:
                service.transition(state, command('request_create', type='sick', start_date=start, end_date=end))
            self.assertEqual(error.exception.status_code, 409)
            self.assertEqual(state, before)
        self.assertEqual(len(service.transition(state, command('request_create', type='sick', start_date='2027-01-07', end_date='2027-01-07'))['requests']), 2)

    def approved(self, request=None):
        state = service.transition(service.initial_data(), request or absence())
        ident = state['requests'][0]['id']
        return service.transition(state, command('request_review', request_id=ident, decision='approved', comment='Исходное решение')), ident

    def test_early_return_preserves_approval_until_review_and_frees_only_the_tail(self):
        state, ident = self.approved(command('request_create', type='unpaid', start_date='2028-02-28', end_date='2028-03-03'))
        change = command('request_change', request_id=ident, kind='return', return_date='2028-03-01', comment='Согласовано в отделе')
        pending = service.transition(state, change)
        row = pending['requests'][0]
        self.assertEqual((row['status'],row['days'],row['end_date']), ('approved',5,'2028-03-03'))
        self.assertNotIn('changes', state['requests'][0])
        overlap = command('request_create', type='sick', start_date='2028-03-01', end_date='2028-03-01')
        for forbidden in [overlap, change, command('request_change', request_id=ident, kind='cancel')]:
            with self.assertRaises(HTTPException) as conflict:
                service.transition(pending, forbidden)
            self.assertEqual(conflict.exception.status_code,409)
        decision = command('change_review', request_id=ident, change_id=row['changes'][0]['id'], decision='approved')
        updated = service.transition(pending, decision)
        result = updated['requests'][0]
        self.assertEqual((result['days'], result['end_date']), (2, '2028-02-29'))
        self.assertEqual(result['review_comment'],'Исходное решение')
        self.assertEqual(result['changes'][0]['previous_end'], '2028-03-03')
        self.assertEqual(result['changes'][0]['status'], 'approved')
        self.assertEqual(len(service.transition(updated, overlap)['requests']),2)
        with self.assertRaises(HTTPException):
            service.transition(updated, decision)
        with self.assertRaises(HTTPException):
            service.transition(updated, command('request_create', type='sick', start_date='2028-02-29', end_date='2028-02-29'))

    def test_cancellation_rejection_withdrawal_and_approval_preserve_history(self):
        state, ident = self.approved()
        cancel = command('request_change', request_id=ident, kind='cancel')
        ids = []
        for action in ('reject','withdraw','approve'):
            state = service.transition(state, cancel)
            self.assertEqual(state['requests'][0]['status'],'approved')
            with self.assertRaises(HTTPException):
                service.transition(state, absence())
            if ids:
                with self.assertRaises(HTTPException):
                    service.transition(state, command('change_review', request_id=ident, change_id=ids[-1], decision='approved'))
            ids.append(state['requests'][0]['changes'][0]['id'])
            args = dict(request_id=ident, change_id=ids[-1])
            if action=='withdraw':
                review = command('change_withdraw', **args)
            else:
                review = command('change_review', **args, decision='approved' if action=='approve' else 'rejected', comment='Ответ')
            state = service.transition(state,review)
            row=state['requests'][0]
            if action != 'approve':
                self.assertEqual((row['status'], row['days']),('approved',3))
        self.assertEqual((row['status'],row['days']),('revoked',0))
        self.assertEqual([c['status'] for c in row['changes']], ['approved','cancelled','rejected'])
        self.assertEqual(len(service.transition(state,absence())['requests']),2)

    def test_invalid_changes_do_not_alter_dates(self):
        state, ident = self.approved()
        for return_date in ('2027-01-02', '2027-01-04', '2027-01-07'):
            with self.assertRaises(HTTPException) as error:
                service.transition(state, command('request_change', request_id=ident, kind='return', return_date=return_date))
            self.assertEqual(error.exception.status_code,422)
        for values in [dict(kind='return'), dict(kind='return',return_date='2027-02-29'), dict(kind='cancel',return_date='2027-01-06'),dict(kind='cancel',status='approved')]:
            with self.assertRaises(ValidationError):
                command('request_change', request_id=ident, **values)
        with self.assertRaises(ValidationError):
            command('change_review', request_id=ident, change_id='a', decision='rejected', comment='  ')
        sick, sick_id = self.approved(command('request_create', type='sick', start_date='2027-03-01', end_date='2027-03-04'))
        with self.assertRaises(HTTPException):
            service.transition(sick,command('request_change',request_id=sick_id,kind='cancel'))
        pending = service.transition(service.initial_data(),absence())
        with self.assertRaises(HTTPException):
            service.transition(pending,command('request_change',request_id=pending['requests'][0]['id'],kind='cancel'))

    def test_avatar_is_separate_from_contacts_and_preserves_pending_requests(self):
        state = service.transition(service.initial_data(),absence())
        expected = deepcopy(state)
        expected['profile']['avatar_handle']='example_user'
        changed = service.transition(state,command('avatar_update',avatar_handle='Example_User'))
        self.assertEqual(changed, expected)
        contacts = service.transition(changed,command('profile_update',display_name='Example'))
        self.assertEqual(contacts['profile']['avatar_handle'],'example_user')
        self.assertEqual(service.transition(contacts,command('avatar_update',avatar_handle=''))['profile']['avatar_handle'],'')
        for value in ('aa','https://example.com','@example','1234/55'):
            with self.assertRaises(ValidationError):
                command('avatar_update', avatar_handle=value)
        with self.assertRaises(ValidationError):
            command('profile_update',display_name='Example',avatar_handle='example')

    def test_date_bounds_and_strict_payloads(self):
        base = {'revision': 0, 'action': 'request_create', 'type': 'annual', 'start_date': '2027-01-04', 'end_date':'2027-01-06'}
        for change in ({'end_date':'2027-01-03'}, {'start_date':'2027-02-29'}, {'start_date':'2027-1-04'},
                       {'end_date':'2028-01-06'}, {'revision':True}, {'user_id':str(uuid4())}, {'status':'approved'},
                       {'comment':'x'*2001}, {'type':'paid'}, {'start_date':1700000000}):
            with self.assertRaises(ValidationError): adapter.validate_python(base | change)
        with self.assertRaises(ValidationError): command('task_set', task_id='profile', completed='true')
        with self.assertRaises(ValidationError): command('request_review', request_id='id', decision='rejected', comment='   ')

    def test_private_task_can_be_deleted_without_touching_onboarding(self):
        source = service.initial_data()
        created = service.transition(source, command('task_create', title='Report'))
        task_id = created['tasks'][0]['id']
        removed = service.transition(created, command('task_delete', task_id=task_id))
        self.assertEqual(removed['tasks'], source['tasks'])
        with self.assertRaises(HTTPException):
            service.transition(removed, command('task_delete', task_id=task_id))
        with self.assertRaises(ValidationError):
            command('task_delete', task_id='profile')

    def test_task_planning_preserves_legacy_rows_and_onboarding(self):
        source = service.initial_data()
        record = SimpleNamespace(data=source, revision=7)
        self.assertEqual(service.envelope(record)['tasks'][0]['priority'], 'normal')
        self.assertNotIn('priority', source['tasks'][0])
        created = service.transition(source, command('task_create', title='Report', priority='urgent',
                                                    due_date='2026-12-28'))
        task = created['tasks'][0]
        self.assertEqual(task['priority'], 'urgent')
        update = dict(task_id=task['id'], title='  Dec report ', priority='low', due_date=None)
        changed = service.transition(created, command('task_update', **update))
        self.assertEqual((changed['tasks'][0]['title'], changed['tasks'][0]['priority'],
                          changed['tasks'][0]['due_date']), ('Dec report', 'low', None))
        self.assertEqual(task['due_date'], '2026-12-28')
        self.assertEqual(changed['tasks'][0]['id'], task['id'])
        self.assertEqual(changed['activity'][0]['kind'], 'task_update')
        step = source['tasks'][0]
        with self.assertRaises(HTTPException):
            service.transition(source, command('task_update', **dict(update, task_id=step['id'])))
        planned = service.transition(source, command('task_update', **dict(update, task_id=step['id'],
                                      title=step['title'], due_date='2027-01-01')))
        self.assertEqual(planned['tasks'][0]['category'], 'onboarding')
        self.assertEqual(planned['tasks'][0]['due_date'], '2027-01-01')
        self.assertFalse(planned['tasks'][0]['completed'])
        done = service.transition(changed, command('task_set', task_id=task['id'], completed=True))
        with self.assertRaises(HTTPException):
            service.transition(done, command('task_update', **update))
        with self.assertRaises(HTTPException):
            service.transition(changed, command('task_update', **dict(update, task_id='unknown')))
        for field in [dict(priority='admin'), dict(due_date='2027-02-29'), dict(title='  '),
                      dict(category='personal')]:
            with self.assertRaises(ValidationError):
                command('task_update', **(update | field))
        with self.assertRaises(ValidationError):
            command('task_create', title='A', priority='invalid')
        self.assertEqual(command('task_create', title='A').priority, 'normal')

    def test_tasks_profile_and_document_ack_are_persistent_state_transitions(self):
        state = service.transition(service.initial_data(), command('task_create', title='  Связаться с HR  ', due_date=None), now=NOW)
        task = state['tasks'][0]
        self.assertEqual(task['title'], 'Связаться с HR')
        state = service.transition(state, command('task_set', task_id=task['id'], completed=True), now=NOW)
        self.assertTrue(state['tasks'][0]['completed'])
        state = service.transition(state, command('task_set', task_id=task['id'], completed=False), now=NOW)
        self.assertIsNone(state['tasks'][0]['completed_at'])
        state = service.transition(state, command('profile_update', display_name='Тест', phone='+1 555', contact_email='test@example.com', location='Киев'), now=NOW)
        self.assertEqual(state['profile']['display_name'], 'Тест')
        self.assertTrue(next(t for t in state['tasks'] if t['id']=='profile')['completed'])
        state = service.transition(state, command('document_ack', document_id='welcome'), now=NOW)
        self.assertEqual(state['documents'][0]['acknowledged_at'], NOW)
        self.assertTrue(next(t for t in state['tasks'] if t['id']=='handbook')['completed'])
        self.assertEqual(service.transition(state, command('document_ack', document_id='welcome')), state)

    def test_profile_validation_does_not_accept_employment_fields(self):
        for values in ({'display_name':' '}, {'display_name':'Test', 'contact_email':'bad'}, {'display_name':'Test','salary':100}):
            with self.assertRaises(ValidationError): command('profile_update', **values)

    def test_foreign_or_unknown_ids_are_not_accepted(self):
        state = service.initial_data()
        for action, values in [('request_cancel', {'request_id':str(uuid4())}),
                               ('request_review', {'request_id':str(uuid4()), 'decision':'approved'}),
                               ('task_set', {'task_id':str(uuid4()),'completed':True}),
                               ('document_ack', {'document_id':str(uuid4())})]:
            with self.assertRaises(HTTPException) as error: service.transition(state, command(action, **values))
            self.assertEqual(error.exception.status_code, 404)

    def test_caps_and_bounded_activity(self):
        state = service.initial_data()
        state['tasks'] = state['tasks']*167
        with self.assertRaises(HTTPException): service.transition(state, command('task_create', title='Test'))
        state = service.initial_data()
        state['requests'] = [{'status':'cancelled'}]*1000
        with self.assertRaises(HTTPException): service.transition(state, absence())
        state = service.initial_data()
        state['activity'] = [{'id':str(i)} for i in range(205)]
        result = service.transition(state, command('task_set', task_id='profile', completed=True))
        self.assertEqual(len(result['activity']), 200)


class EmployeePilotAccessTests(IsolatedAsyncioTestCase):
    async def test_no_implicit_access_for_admin_or_inactive_accounts(self):
        owner = person()
        with patch.object(access.settings,'ACCESS_MANAGER_USER_ID',owner.id):
            self.assertTrue(user_profile(owner).employee_pilot_enabled)
            for candidate in (person(role='admin', page_access=list(access.LEGACY_PAGES)+['hr','hr_preview','hr_preview_leave']), person(id=owner.id,is_active=False),
                              person(id=owner.id,deleted_at=datetime.now(timezone.utc)),
                              person(id=owner.id,_portal_profile={'owner':False,'module':None}),
                              person(id=owner.id,_portal_profile={'owner':True,'module':'hr'})):
                self.assertFalse(access.can_use_employee_pilot(candidate))
                for path, method in [('/employee-pilot','GET'),('/employee-pilot/actions','POST')]:
                    request=Request({'type':'http','method':method,'path':'/api/v1'+path,'headers':[],'query_string':b''})
                    with self.assertRaises(HTTPException) as error: await access.authorize_request(candidate,None,request)
                    self.assertEqual(error.exception.status_code,403)
            for path,method in [('/employee-pilot','GET'),('/employee-pilot/actions','POST')]:
                await access.authorize_request(owner,None,Request({'type':'http','method':method,'path':'/api/v1'+path,'headers':[],'query_string':b''}))
            for path,method in [('/employee-pilot','DELETE'),('/employee-pilot/actions','GET'),('/employee-pilot/users','GET')]:
                with self.assertRaises(HTTPException):
                    await access.authorize_request(owner,None,Request({'type':'http','method':method,'path':'/api/v1'+path,'headers':[],'query_string':b''}))


class EmployeePilotApiTests(TestCase):
    def setUp(self):
        self.owner=person()
        self.current=self.owner
        app=FastAPI()
        app.include_router(api.router,prefix='/api/v1')
        app.dependency_overrides[get_current_user]=lambda:self.current
        app.dependency_overrides[get_db]=lambda:object()
        self.client=TestClient(app)
        manager=patch.object(access.settings,'ACCESS_MANAGER_USER_ID',self.owner.id)
        manager.start();self.addCleanup(manager.stop)

    def test_authenticated_read_and_command_use_only_current_user(self):
        with patch.object(api,'read_state',new=AsyncMock(return_value=service.envelope())) as read:
            response=self.client.get('/api/v1/employee-pilot')
            self.assertEqual(response.status_code,200)
            self.assertEqual(response.headers['cache-control'],'private, no-store')
            self.assertEqual(read.call_args.args[1],self.owner.id)
        with patch.object(api,'apply_command',new=AsyncMock(return_value=service.envelope())) as apply:
            response=self.client.post('/api/v1/employee-pilot/actions',json={'action':'task_set','revision':0,'task_id':'profile','completed':True})
            self.assertEqual(response.status_code,200)
            self.assertEqual(apply.call_args.args[1],self.owner.id)

    def test_directory_applies_to_reads_and_commands_without_copying_inherited_contacts(self):
        entry = dict(display_name="Test User", phone="+1234567890", location="Украина", contact_email="",
                     department="Design", title="Designer", telegram="test_user", employment="", start_date="")
        with patch.object(api, "directory_entry", return_value=entry) as get, \
                patch.object(api, "read_state", new=AsyncMock(return_value=service.envelope())), \
                patch.object(api, "apply_command", new=AsyncMock(return_value=service.envelope())) as apply:
            response = self.client.get('/api/v1/employee-pilot')
            get.assert_called_once_with(self.owner.id, self.owner.email)
            self.assertEqual(response.json()['profile']['phone'], entry['phone'])
            update = dict(action="profile_update", revision=0, display_name=entry['display_name'],
                          phone=entry['phone'], location="Львов")
            result = self.client.post('/api/v1/employee-pilot/actions', json=update)
            self.assertEqual(result.status_code, 200)
            self.assertEqual(result.json()['directory']['telegram'], 'test_user')
            saved = apply.call_args.args[2]
            self.assertEqual((saved.phone, saved.display_name, saved.location), ('', '', 'Львов'))
            self.current = person(role='admin',page_access=list(access.LEGACY_PAGES)+['hr','hr_preview','hr_preview_leave'])
            self.assertEqual(self.client.get('/api/v1/employee-pilot').status_code, 403)
            self.assertEqual(get.call_count, 2)

    def test_review_endpoint_only_accepts_hr_decisions(self):
        other = person()
        self.current = person(page_access=['employee_pilot', 'employee_pilot_leave'])
        path = f'/api/v1/employee-pilot/team/{other.id}'
        review = dict(action='request_review', revision=1, request_id='abc', decision='approved')
        self.assertEqual(self.client.post(path,json=review).status_code,403)
        self.current.page_access = ['hr_workspace', 'hr_preview_leave']
        db = AsyncMock()
        db.get.return_value = other
        self.client.app.dependency_overrides[get_db] = lambda:db
        with patch.object(api,'apply_command',new=AsyncMock()) as apply:
            self.assertEqual(self.client.post(path,json=dict(action='task_create',revision=1,title='Rejected')).status_code,422)
            self.assertEqual(self.client.post(path,json=review).status_code,204)
            self.assertEqual(apply.await_args.args[1],other.id)
            apply.assert_awaited_once()

    def test_validation_and_denial_never_touch_persistence(self):
        with patch.object(api,'apply_command',new=AsyncMock()) as apply, patch.object(api,'read_state',new=AsyncMock()) as read:
            self.assertEqual(self.client.post('/api/v1/employee-pilot/actions',json={'action':'profile_update','revision':0,'display_name':'Name','user_id':str(uuid4())}).status_code,422)
            self.current=person(role='admin',page_access=list(access.LEGACY_PAGES)+['hr','hr_preview','hr_preview_leave'])
            self.assertEqual(self.client.get('/api/v1/employee-pilot').status_code,403)
            self.assertEqual(self.client.post('/api/v1/employee-pilot/actions',json={'action':'document_ack','revision':0,'document_id':'welcome'}).status_code,403)
            apply.assert_not_called();read.assert_not_called()


@skipUnless(os.environ.get('TEST_EMPLOYEE_PILOT_DATABASE_URL'), 'Set a local PostgreSQL URL for integration checks')
class EmployeePilotPostgresTests(IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url=make_url(os.environ['TEST_EMPLOYEE_PILOT_DATABASE_URL'])
        if url.host not in ('127.0.0.1','localhost','::1'):
            raise RuntimeError('Pilot integration tests only accept loopback PostgreSQL')
        self.schema='employee_pilot_test_'+uuid4().hex
        self.admin=create_async_engine(url)
        async with self.admin.begin() as connection:
            await connection.execute(text(f'CREATE SCHEMA "{self.schema}"'))
        self.engine=create_async_engine(url,connect_args={'server_settings':{'search_path':self.schema}})
        self.sessions=async_sessionmaker(self.engine,expire_on_commit=False)
        async with self.engine.begin() as connection:
            await connection.run_sync(lambda sync: Base.metadata.create_all(sync,tables=[User.__table__,EmployeePilotState.__table__,LeavePolicyVersion.__table__]))
        self.owner,self.other=uuid4(),uuid4()
        async with self.sessions.begin() as db:
            db.add_all([User(id=ident,email=str(ident)+'@example.com',name='Synthetic',password_hash='not-a-password') for ident in (self.owner,self.other)])

    async def asyncTearDown(self):
        await self.engine.dispose()
        async with self.admin.begin() as connection:
            await connection.execute(text(f'DROP SCHEMA "{self.schema}" CASCADE'))
        await self.admin.dispose()

    async def test_persistence_isolation_read_without_write_and_rollback(self):
        async with self.sessions.begin() as db:
            self.assertEqual((await service.read_state(db,self.owner))['revision'],0)
            self.assertIsNone(await db.get(EmployeePilotState,self.owner))
            result=await service.apply_command(db,self.owner,absence())
            self.assertEqual(result['revision'],1)
        async with self.sessions.begin() as db:
            self.assertEqual(len((await service.read_state(db,self.owner))['requests']),1)
            self.assertEqual((await service.read_state(db,self.other))['requests'],[])
        with self.assertRaises(HTTPException):
            async with self.sessions.begin() as db:
                await service.apply_command(db,self.owner,absence())
        async with self.sessions.begin() as db:
            self.assertEqual((await service.read_state(db,self.owner))['revision'],1)

    async def test_avatar_update_requires_verified_employee_handle(self):
        cmd = command('avatar_update',avatar_handle='Example_User')
        with patch('app.services.hr_avatars.validate_avatar_handle', new_callable=AsyncMock) as validate:
            validate.return_value=False
            with self.assertRaises(HTTPException) as error:
                async with self.sessions.begin() as db:
                    await service.apply_command(db,self.owner,cmd)
            self.assertEqual(error.exception.status_code,422)
            validate.assert_awaited_once_with('example_user')
            validate.return_value=True
            async with self.sessions.begin() as db:
                state=await service.apply_command(db,self.owner,cmd)
            self.assertEqual(state['revision'],1)
            self.assertEqual(state['profile']['avatar_handle'],'example_user')
            self.assertEqual(state['activity'],[])
            self.assertFalse(state['tasks'][0]['completed'])

    async def test_two_first_writers_same_revision_have_exactly_one_winner(self):
        async def writer(title):
            try:
                async with self.sessions.begin() as db:
                    return await service.apply_command(db,self.owner,command('task_create',title=title))
            except HTTPException as exc:
                return exc.status_code
        results=await asyncio.gather(writer('A'),writer('B'))
        self.assertEqual(sum(isinstance(result,dict) for result in results),1)
        self.assertIn(409,results)
        async with self.sessions.begin() as db:
            result=await service.read_state(db,self.owner)
            self.assertEqual(result['revision'],1)
            self.assertEqual(len(result['tasks']),4)

    async def test_hr_review_across_accounts_with_immediate_revocation(self):
        from fastapi import Response
        async with self.sessions.begin() as db:
            employee = await db.get(User, self.other)
            employee.page_access = ['employee_pilot', 'employee_pilot_leave']
            hr = await db.get(User, self.owner)
            hr.page_access = ['hr_workspace', 'hr_preview_leave']
            created = await api.act(absence(), Response(), employee, db)
            self.assertEqual(created['requests'][0]['status'], 'pending')
            request_id = created['requests'][0]['id']
        async with self.sessions.begin() as db:
            hr = await db.get(User, self.owner)
            employee = await db.get(User, self.other)
            inbox = await api.team(Response(), hr, db)
            self.assertEqual(await api.team(Response(),hr,db,pending_only=True),{'pending_count':1})
            with self.assertRaises(HTTPException):
                await api.team(Response(),employee,db,pending_only=True)
            self.assertEqual(inbox['requests'][0]['person']['id'], str(employee.id))
            decision = adapter.validate_python(dict(action='request_review',request_id=request_id,
                                                    revision=1,decision='approved'))
            with self.assertRaises(HTTPException):
                await api.team(Response(), employee, db)
            employee.page_access = list(access.PAGES)
            with self.assertRaises(HTTPException):
                await api.review(employee.id, decision, employee, db)
            with self.assertRaises(HTTPException):
                await api.act(decision, Response(), employee, db)
            await api.review(employee.id, decision, hr, db)
            self.assertEqual(await api.team(Response(),hr,db,pending_only=True),{'pending_count':0})
            hr.page_access = []
            with self.assertRaises(HTTPException):
                await api.team(Response(), hr, db)
        async with self.sessions.begin() as db:
            state = await service.read_state(db, self.other)
            self.assertEqual(state['requests'][0]['status'], 'approved')
            self.assertEqual((await service.read_state(db, self.owner))['requests'], [])

    async def test_additive_migration_creates_usable_state_table(self):
        import importlib.util
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        migration_path=Path(__file__).resolve().parents[1]/'apps/backend/alembic/versions/0022_employee_pilot.py'
        spec=importlib.util.spec_from_file_location('pilot_migration',migration_path)
        migration=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        async with self.engine.begin() as connection:
            await connection.run_sync(lambda sync: EmployeePilotState.__table__.drop(sync))
            def upgrade(sync):
                with Operations.context(MigrationContext.configure(sync)):
                    migration.upgrade()
            await connection.run_sync(upgrade)
        async with self.sessions.begin() as db:
            self.assertEqual((await service.apply_command(db,self.owner,command('document_ack',document_id='welcome')))['revision'],1)
            self.assertIsNotNone(await db.get(User,self.other))


class WorkspacePermissions(TestCase):
    def test_independent_sections_and_revocation(self):
        actor = person(page_access=['employee_pilot', 'employee_pilot_tasks'])
        self.assertEqual(user_profile(actor).employee_sections, ['tasks'])
        state = service.envelope()
        state['profile']['phone'] = 'private'
        state['requests'].append({'comment': 'private'})
        limited = api.project(state, api.authorize(actor))
        self.assertNotIn('private', str(limited))
        self.assertEqual(limited['tasks'], [])
        self.assertEqual(limited['documents'], [])
        api.authorize(actor, command('task_create', title='Private'))
        for action in [absence(), command('document_ack', document_id='welcome'),
                       command('task_set', task_id='profile', completed=True),
                       command('request_review', request_id='abc', decision='approved')]:
            with self.assertRaises(HTTPException) as denied:
                api.authorize(actor, action)
            self.assertEqual(denied.exception.status_code, 403)
        actor.page_access = ['employee_pilot_tasks']
        self.assertFalse(user_profile(actor).employee_pilot_enabled)
        actor.page_access = ['employee_pilot', 'employee_pilot_tasks', 'hr_workspace', 'hr_preview_leave']
        self.assertEqual(user_profile(actor).hr_preview_sections, ['leave'])
        self.assertEqual(user_profile(actor).employee_sections, ['tasks'])
        actor.page_access = ['hr_workspace', 'hr_preview_leave']
        self.assertFalse(user_profile(actor).employee_pilot_enabled)
        self.assertTrue(access.can_read_team(actor))

    def test_hr_roles_never_expose_personal_notes_or_employee_profile(self):
        actor = person(page_access=['hr_workspace','hr_preview_documents'])
        account = person(page_access=list(access.EMPLOYEE_PAGES))
        state = service.transition(service.initial_data(), command('task_create', title='private'))
        state = service.transition(state, absence(comment='leave only'))
        state['profile']['contact_email'] = 'private'
        rows = [(account, SimpleNamespace(data=state, revision=2))]
        team = api.team_projection(actor, rows)
        self.assertNotIn('private', str(team))
        self.assertNotIn('leave only', str(team))
        self.assertNotIn('steps', team['people'][0])
        self.assertEqual(len(team['people'][0]['documents']),2)
        actor.page_access = ['hr_workspace', 'hr_preview_onboarding']
        self.assertEqual(len(api.team_projection(actor, rows)['people'][0]['steps']), 3)
        actor.page_access = ['hr_workspace', 'hr_preview_analytics']
        self.assertEqual(api.team_projection(actor, rows), {'requests': [], 'people': [], 'active_count': 0})
        actor.page_access = ['hr_workspace', 'hr_preview_leave']
        team = api.team_projection(actor, rows)
        self.assertIn('leave only', str(team))
        self.assertNotIn('private', str(team))
        self.assertEqual(team['people'], [])
