"""Exercise the actual mail reservation and import with isolated Postgres tables."""
import os
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps/backend"))
os.environ.setdefault('DATABASE_URL','postgresql+asyncpg://unused:unused@127.0.0.1/unused')
os.environ.setdefault('SECRET_KEY','local-test')
from fastapi import HTTPException
from sqlalchemy import text, select, func
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from app.core.database import Base
from app.core.config import settings
from app.services import recruitment as feed
from app.services.page_access import authorize_request
from app.api.v1 import recruitment as api
from app.models.hr import Vacancy, Candidate
from app.models.recruitment import Mailbox, Outgoing, MailTemplate
from app.models.employee_pilot import EmployeeAssignment
from app.models.user import User
from app.schemas.employee_pilot import AssignmentSave, AssignmentSet
from app.services.employee_assignments import assignments, save_assignment

DATA = """id,created_time,полное_имя,эл._адрес,номер_телефона,lead_status,уровень_английского?
l:1,2026-12-15T09:30:42+02:00,QA,qa@example.org,p:123456789,CREATED,b2+
l:2,,Test,<test lead: fake>,000,CREATED,b2+
l:3,,QA,qa@example.org,,CREATED,b2+
l:4,,Incomplete,,,,
""".encode()


class FeedTest(unittest.IsolatedAsyncioTestCase):
    def test_columns(self):
        rows,skipped = feed.parse_leads(DATA)
        self.assertEqual((len(rows),skipped),(2,2))
        self.assertEqual(rows[0]['created_at'].hour,7)
        self.assertEqual(rows[0]['answers'],{'уровень английского?':'b2+'})
        self.assertEqual(rows[0]['phone'],'123456789')
        with self.assertRaises(ValueError):
            feed.parse_leads(b'<html>')

    async def test_permissions(self):
        user=SimpleNamespace(id=uuid4(),is_active=True,page_access=['hr_workspace','hr_preview_recruitment'])
        async def check(path):
            await authorize_request(user,None,SimpleNamespace(url=SimpleNamespace(path='/api/v1'+path),method='GET'))
        await check('/hr/vacancies')
        await check('/hr/recruitment/feed')
        for url in ('/hr/staff','/staff-office/miami','/hr-preview/compensation','/employee-pilot/assignments'):
            with self.assertRaises(HTTPException):
                await check(url)
        user.page_access=['hr_preview_recruitment']
        with self.assertRaises(HTTPException):
            await check('/hr/vacancies')


@unittest.skipUnless(os.environ.get('TEST_EMPLOYEE_PILOT_DATABASE_URL'),'Local Postgres only')
class RecruitmentPostgres(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        url=make_url(os.environ['TEST_EMPLOYEE_PILOT_DATABASE_URL'])
        assert url.host in ('127.0.0.1','localhost','::1')
        self.schema='rc_test_'+uuid4().hex
        self.admin=create_async_engine(url)
        async with self.admin.begin() as conn:
            await conn.execute(text('CREATE SCHEMA '+self.schema))
        self.engine=create_async_engine(url,connect_args={'server_settings':{'search_path':self.schema}})
        self.db=async_sessionmaker(self.engine,expire_on_commit=False)
        async with self.engine.begin() as conn:
            await conn.run_sync(lambda c: Base.metadata.create_all(c,tables=[m.__table__ for m in
              (User,EmployeeAssignment,Vacancy,Candidate,Mailbox,Outgoing,MailTemplate)]))

    async def asyncTearDown(self):
        await self.engine.dispose()
        async with self.admin.begin() as conn:
            await conn.execute(text('DROP SCHEMA '+self.schema+' CASCADE'))
        await self.admin.dispose()

    async def test_assignment_boundaries(self):
        async with self.db.begin() as db:
            a,b,c=[User(name=n,email=n+'@example.org',password_hash='-',page_access=['employee_pilot','employee_pilot_tasks']) for n in 'abc']
            db.add_all([a,b,c])
            await db.flush()
            tid=uuid4()
            await save_assignment(db,a,AssignmentSave(action='assignment_save',task_id=tid,revision=0,assignee_id=b.id,title='Check',due_date='2027-01-05',priority='urgent'))
            self.assertTrue((await assignments(db,a))['tasks'][0]['outgoing'])
            self.assertFalse((await assignments(db,b))['tasks'][0]['outgoing'])
            self.assertFalse((await assignments(db,c))['tasks'])
            command=AssignmentSet(task_id=tid,revision=1,action='assignment_set',completed=True)
            with self.assertRaises(HTTPException):
                await save_assignment(db,c,command)
            await save_assignment(db,b,command)
            self.assertTrue((await assignments(db,a))['tasks'][0]['completed'])

    async def test_duplicate_and_send(self):
        rows,_=feed.parse_leads(DATA)
        async with self.db.begin() as db:
            self.assertEqual(await feed.import_leads(db,rows),1)
            c=await db.scalar(select(Candidate))
            c.notes='Keep'
            ident=c.id
        async with self.db.begin() as db:
            self.assertEqual(await feed.import_leads(db,rows),0)
            self.assertEqual((await db.get(Candidate,ident)).notes,'Keep')
        user=SimpleNamespace(name='QA')
        send=api.Send(subject='Hello',body='Interview',recipient='qa@example.org',version=1)
        with patch.object(settings,'HR_SMTP_PASSWORD','synthetic'),patch.object(api,'transport') as smtp:
            async with self.db() as db:
                await api.send(ident,send,user,db)
            async with self.db() as db:
                with self.assertRaises(HTTPException) as error:
                    await api.send(ident,send,user,db)
                self.assertEqual(error.exception.status_code,409)
                self.assertEqual(await db.scalar(select(func.count()).select_from(Outgoing)),1)
                self.assertEqual(await db.scalar(select(Outgoing.state)),'sent')
            self.assertEqual(smtp.call_count,1)
            self.assertEqual(smtp.call_args.args[1]['To'],'qa@example.org')
