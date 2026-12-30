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
from fastapi import HTTPException, Response
from sqlalchemy import text, select, func
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine, async_sessionmaker
from app.core.database import Base
from app.core.config import settings
from app.services import recruitment as feed
from app.services.page_access import authorize_request
from app.api.v1 import recruitment as api, hr
from app.models.hr import Vacancy, Candidate, ImportBatch
from app.models.recruitment import Mailbox, Outgoing, MailTemplate, CandidateMessage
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
    def test_default_interior_letter_is_editable_and_scoped(self):
        default = api.vacancy_letter(feed.VACANCY, None)
        self.assertIn('Архитектор-координатор', default['body'])
        self.assertIn('https://www.instagram.com/wallpanels_com', default['body'])
        self.assertEqual(default['revision'], 0)
        self.assertIsNone(api.vacancy_letter(uuid4(), None))
        custom = SimpleNamespace(subject="New",body="Edited",revision=2)
        self.assertEqual(api.vacancy_letter(feed.VACANCY, custom), vars(custom))


    def test_formatted_mail_is_safe_and_matches_plain_text(self):
        from email.message import EmailMessage
        from pydantic import ValidationError
        from app.services.hr_mail_format import MailBody
        message = EmailMessage()
        body = MailBody(body='Привет <b>\n\nПортфолио', formatting=[
            [{'text':'Привет <b>', 'bold':True}], [],
            [{'text':'Портфолио', 'href':'https://example.org/?x=1&y=2', 'italic':True,'underline':True}]])
        body.attach_to(message)
        html = message.get_body(('html',)).get_content()
        self.assertIn('<strong>Привет &lt;b&gt;</strong><br><br>', html)
        self.assertIn('<a href="https://example.org/?x=1&amp;y=2"><u><em>Портфолио</em></u></a>', html)
        self.assertIn('Портфолио (https://example.org/?x=1&y=2)',message.get_body(('plain',)).get_content())
        for run in [{'text':'other'}, {'text':'ok','href':'javascript:alert(0)'},
                    {'text':'ok','href':'https://example.org/interview#secret'},
                    {'text':'ok','href':'https://example.org/interview%23secret'},
                    {'text':'ok','html':'oops'}]:
            with self.assertRaises(ValidationError):
                MailBody(body='ok',formatting=[[run]])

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
        await check('/employee-pilot/assignments')
        for url in ('/hr/staff','/staff-office/miami','/hr-preview/compensation','/employee-pilot'):
            with self.assertRaises(HTTPException):
                await check(url)
        user.page_access=['hr_preview_recruitment']
        with self.assertRaises(HTTPException):
            await check('/hr/vacancies')


from app.models.hr import CandidateStatus, CandidateAttachment, CandidateAIReview, HiddenVacancy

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
              (User,EmployeeAssignment,Vacancy,Candidate,ImportBatch,Mailbox,Outgoing,MailTemplate,CandidateMessage,api.Incoming,CandidateStatus,CandidateAttachment,CandidateAIReview,HiddenVacancy)]))

    async def asyncTearDown(self):
        await self.engine.dispose()
        async with self.admin.begin() as conn:
            await conn.execute(text('DROP SCHEMA '+self.schema+' CASCADE'))
        await self.admin.dispose()


    async def test_candidate_calendar_search_export_and_unchanged_pages(self):
        from datetime import datetime, timezone
        from io import BytesIO
        from openpyxl import load_workbook
        from app.api.v1 import hr_ai
        from app.services.hr_match import DEFAULT
        async with self.db.begin() as db:
            actor = SimpleNamespace(name='QA')
            job = Vacancy(name='SMM')
            db.add(job)
            await db.flush()
            # This Kyiv calendar day is only 23 hours long.
            stamps = ('2025-03-29T21:59:59', '2025-03-29T22:00:00',
                      '2025-03-30T20:59:59', '2025-03-30T21:00:00')
            people = [Candidate(vacancy_id=job.id, name='Person '+str(i), fingerprint=str(i),
                                created_at=datetime.fromisoformat(stamp).replace(tzinfo=timezone.utc),
                                answers={}, channel='work') for i, stamp in enumerate(stamps)]
            person = people[1]
            person.phone = '+380 (50) 111-22-33'
            db.add_all(people)
            await db.flush()
            day = datetime(2025, 3, 30, tzinfo=timezone.utc)
            params = dict(channel=None, status=None, q='', contact='', sort='oldest', created_from=day,
                          created_to=day, score_min=None, score_max=None, page=1, page_size=20,
                          db=db, user=actor)

            async def page(**kwargs):
                return await hr.candidates(job.id, **(params | kwargs))

            original = await page()
            self.assertEqual([r['id'] for r in original['items']], [person.id, people[2].id])
            self.assertEqual(original['items'], [hr.candidate_out(c,job) for c in people[1:3]])
            result = await page(export='all', ids=None)
            sheet = load_workbook(BytesIO(result.body)).active
            self.assertEqual([r[0].value for r in list(sheet.rows)[1:]], [person.name, people[2].name])
            found = await page(q='050-111-22-33')
            self.assertEqual([r['id'] for r in found['items']], [person.id])
            with self.assertRaises(HTTPException) as caught:
                await page(created_from=day.replace(day=31))
            self.assertEqual(caught.exception.status_code, 422)

            token = original['page_token']
            with patch.object(hr, 'match_candidate', side_effect=AssertionError('Unnecessary rescore')):
                self.assertEqual(await page(known_page=token), {'unchanged': True})
            self.assertFalse((await hr_ai.get_review(person.id, db, actor))['ready'])
            for obj, key, value in [
                (person, 'notes', 'Interview'),
                (person, 'cv_facts', {'fields': {'English level': 'B2'}}),
                (person, 'answers', {'English level': 'B2'}),
                (person, 'score_overrides', {'english': 'C1'}),
                (job, 'rubric', {**DEFAULT, 'level': 'B2'}),
            ]:
                setattr(obj, key, value)
                await db.flush()
                changed = await page(known_page=token)
                self.assertNotEqual(changed['page_token'], token)
                self.assertEqual(changed['items'][0], hr.candidate_out(person,job))
                token = changed['page_token']
            self.assertTrue((await hr_ai.get_review(person.id, db, actor))['ready'])

    async def test_manual_contacts_and_partial_edits(self):
        from app.api.v1 import hr_tools
        from app.services import hr_pm
        actor = SimpleNamespace(name='QA')
        role = hr_pm.JOB
        async with self.db.begin() as db:
            db.add(Vacancy(id=role, name='QA'))
        revision = feed.health['revision']
        async with self.db.begin() as db:
            person = await hr_tools.add_candidate(role, hr_tools.ManualCandidate(
                name='A', email='mistyped@example.org', phone='+380 (50) 111-22-33',
                telegram_username='@First_user', notes='retain me'), db, actor)
            self.assertEqual(feed.health['revision'], revision)
        self.assertNotEqual(feed.health['revision'], revision)
        revision = feed.health['revision']
        async with self.db() as db:
            await db.begin()
            async with db.begin_nested():
                await hr_tools.add_candidate(role, hr_tools.ManualCandidate(
                    name='Rollback', email='qa@example.org'), db, actor)
            await db.rollback()
            async with db.begin():
                self.assertEqual(await db.scalar(select(func.count()).select_from(Candidate)), 1)
        self.assertEqual(feed.health['revision'], revision)
        for other in [dict(phone='00380501112233'), dict(phone='050 111 22 33'), dict(telegram_username='t.me/FIRST_USER')]:
            with self.assertRaises(HTTPException) as caught:
                async with self.db.begin() as db:
                    await hr_tools.add_candidate(role, hr_tools.ManualCandidate(
                        name='B', email='other@example.org', **other), db, actor)
            self.assertEqual(caught.exception.status_code, 409)
        async with self.db.begin() as db:
            patch_body = dict(priority=True, status='review')
            await hr.edit_candidate(person['id'], hr.CandidateInput(
                **patch_body, version=1, location='Kyiv', location_verified=True), db, actor)
            updated = await hr.edit_candidate(person['id'], hr.CandidateInput(
                **patch_body, version=2, email='correct@example.org'), db, actor)
            self.assertEqual((updated['location'], updated['location_verified'], updated['notes']),
                             ('Kyiv', True, 'retain me'))
            other = await hr_tools.add_candidate(role, hr_tools.ManualCandidate(
                name='B', email='mistyped@example.org'), db, actor)
            with self.assertRaises(HTTPException) as caught:
                await hr.edit_candidate(other['id'], hr.CandidateInput(
                    **patch_body, version=1, telegram_username='@first_USER'), db, actor)
            self.assertEqual(caught.exception.status_code, 409)
            with self.assertRaises(HTTPException) as caught:
                await hr.edit_candidate(person['id'], hr.CandidateInput(
                    **patch_body, version=1, notes='stale'), db, actor)
            self.assertEqual(caught.exception.status_code, 409)
            rows = hr_pm.parse_pm([['дата','источник','фио','контакт','телега','статус'],
                        ['15.12.2026','ворк','A','correct@example.org']])
            self.assertEqual(await hr_pm.append_pm(db, rows), 0)
            self.assertEqual(await db.scalar(select(func.count()).select_from(Candidate)), 2)
            found = await hr.candidates(role, channel=None, status=None, q='@first_user', contact='', sort='latest',
                score_min=None, score_max=None, page=1, page_size=20, db=db, user=actor)
            self.assertEqual([p['id'] for p in found['items']], [person['id']])

    async def test_manual_import_race_and_excel_replay(self):
        import asyncio
        from app.api.v1 import hr_tools
        actor = SimpleNamespace(name='QA')
        role = uuid4()
        async with self.db.begin() as db:
            db.add(Vacancy(id=role, name='QA'))
        async def manual(user):
            async with self.db.begin() as db:
                try:
                    await hr_tools.add_candidate(role, hr_tools.ManualCandidate(
                        name=user, email=user+'@example.org', telegram_username='@same_account'), db, actor)
                except HTTPException as exc:
                    return exc.status_code
                return 201
        self.assertEqual(sorted(await asyncio.gather(manual('first'), manual('second'))), [201, 409])
        selection = hr.ImportInput(sheet='Sheet', mapping={
            'name':'Name','email':'Email','phone':'Phone','telegram':'Telegram'})
        async with self.db.begin() as db:
            batch = ImportBatch(vacancy_id=role, filename='Candidates.xlsx', payload={'sheets': [
                dict(name='Sheet', columns=['Name','Email','Phone','Telegram'], rows=[
                    {'Name':'Same', 'Telegram':'@SAME_account'},
                    {'Name':'Third', 'Email':'-', 'Phone':'123456789'},
                    {'Name':'Fourth', 'Email':'-', 'Phone':'987654321'}])]})
            db.add(batch)
        revision = feed.health['revision']
        async with self.db.begin() as db:
            preview = await hr.preview_import(batch.id, selection, db, actor)
            self.assertEqual((preview['duplicates'], preview['added']), (1,2))
            saved = await hr.confirm_import(batch.id, selection, db, actor)
            self.assertEqual((saved['duplicates'], saved['added']), (1,2))
        self.assertNotEqual(feed.health['revision'], revision)
        async with self.db.begin() as db:
            self.assertEqual(await hr.confirm_import(batch.id, selection, db, actor), saved)
            self.assertEqual(await db.scalar(select(func.count()).select_from(Candidate)), 3)

    async def test_private_visibility_and_filtered_excel(self):
        from io import BytesIO
        from openpyxl import load_workbook
        async with self.db.begin() as db:
            user=User(email='qa@example.org',password_hash='qa')
            peer=User(email='peer@example.org',password_hash='qa')
            job=Vacancy(name='Test role')
            db.add_all([user,peer,job])
            await db.flush()
            for n,channel,status,tags in [('First','target','new',[]), ('Second','work','review',['contacted']),
                                           ('Third','djinni','new',[]),('Fourth','target','rejected',[])]:
                answers={'English level':'B2','Years of experience':'1 рік 8 місяців'} if channel=='work' else {
                    'уровень_английского?':'B2','сколько_лет_опыта?':'от_1_года_до_3_лет'}
                db.add(Candidate(vacancy_id=job.id, channel=channel, name=n,status=status,
                                 extra_statuses=tags, fingerprint=n,answers=answers))
            await db.flush()
            await hr.list_visibility(job.id,hr.ListPreference(muted=True),db,user)
            self.assertTrue((await hr.vacancies(db,user))[0]['muted'])
            self.assertFalse((await hr.vacancies(db,peer))[0]['muted'])
            self.assertFalse(job.archived)
            await hr.list_visibility(job.id,hr.ListPreference(muted=False),db,user)
            self.assertFalse((await hr.vacancies(db,user))[0]['muted'])
            result=await hr.candidates(job.id,channel=['work','target'],q='',status=['contacted','new'],
                sort='name',contact='',score_min=None,score_max=None,page=1,page_size=20,export='all',ids=None,db=db,user=user)
            sheet=load_workbook(BytesIO(result.body)).active
            self.assertEqual([r[0].value for r in list(sheet.rows)[1:]],['First','Second'])
            self.assertEqual([sheet['F2'].value,sheet['F3'].value],[25,28])
            self.assertEqual(sheet['O2'].value,sheet['O3'].value)
            self.assertEqual(sheet['N3'].value,'1 рік 8 місяців')

    async def test_local_cv_then_atomic_rescore(self):
        from app.api.v1 import hr_tools
        from app.services.hr_match import Rubric
        from tempfile import TemporaryDirectory
        from io import BytesIO
        from fastapi import UploadFile
        actor = SimpleNamespace(name='QA')
        with TemporaryDirectory() as root, patch.object(settings,'STORAGE_PATH',root):
            async with self.db() as db:
                job,other = Vacancy(name='Designer'),Vacancy(name='Other')
                db.add_all([job,other])
                await db.flush()
                common=dict(name='QA',status='contacted',answers={'English level':'B2'}, score=20, fingerprint='qa')
                person = Candidate(vacancy_id=job.id,**common)
                peer = Candidate(vacancy_id=other.id,**common)
                db.add_all([person,peer])
                await db.commit()
                await db.refresh(person)
                original=(person.version, person.updated_at, person.status, person.answers)
                file=UploadFile(BytesIO(b'Work experience\nArchitect\n01.2020 - 12.2021\nSales\n01.2010 - 12.2019'),filename='cv.txt')
                uploaded=await hr_tools.upload_file(person.id,file,db,actor,True)
                self.assertEqual(uploaded['profile']['score'],45)
                rules=Rubric(experience=60,english=40,us_market=0,drawings=0,years=4,roles='Architect')
                body=hr.VacancyInput(name=job.name,expected_updated_at=job.updated_at,rubric=rules)
                result=await hr.edit_vacancy(job.id,body,db,actor)
                self.assertEqual(result['rubric'],rules.model_dump())
                await db.refresh(person)
                await db.refresh(peer)
                self.assertEqual(person.score,62)
                self.assertEqual(peer.score,20)
                self.assertEqual(original,(person.version, person.updated_at, person.status, person.answers))
                self.assertEqual(hr.candidate_out(person,job)['score'],62)
                ident,other_id=person.id,peer.id
                update_cv=UploadFile(BytesIO(b'Work experience\nArchitect\n01.2020 - 12.2020'),filename='cv2.txt')
                next_file=await hr_tools.upload_file(ident,update_cv,db,actor,False)
                with self.assertRaises(HTTPException) as err:
                    await hr_tools.select_resume(other_id,next_file['id'],db,actor)
                self.assertEqual(err.exception.status_code,404)
                profile=await hr_tools.select_resume(ident,next_file['id'],db,actor)
                self.assertEqual(profile['score'],47)
                self.assertEqual(profile['evidence'][0]['origin'],'cv')

    async def test_recruiter_facts_partial_edits_reset_cv_rescore_and_excel(self):
        from io import BytesIO
        from openpyxl import load_workbook
        from app.services.recruitment_export import candidate_workbook
        from app.services.hr_match import Rubric
        from app.api.v1 import hr_tools
        from fastapi import UploadFile
        from tempfile import TemporaryDirectory
        actor = SimpleNamespace(name='QA')
        rules = Rubric(experience=25, english=25, drawings=10, us_market=15,
                       skills=25, tools='Canva, Figma', years=2, level='C1')
        async with self.db() as db:
            job = Vacancy(name='SMM', rubric=rules.model_dump())
            db.add(job)
            await db.flush()
            answers = {'English level':'B2', 'Skills':'Canva', 'Исходная анкета':'CV text'}
            person = Candidate(vacancy_id=job.id, name='Example', source='Telegram',
                               fingerprint='qa', answers=answers.copy(), notes='Private')
            db.add(person)
            await db.commit()
            await db.refresh(job)
            await db.refresh(person)
            async def edit(version, changes):
                return await hr.edit_candidate(person.id, hr.CandidateInput(
                    version=version, status='new', priority=False, score_overrides=changes), db, actor)
            result = await edit(1, dict(english='C1', experience=18, us_market='under_year',
                                        drawings='basic', skills=['Canva','FIGMA','Canva']))
            self.assertEqual(result['score'], 19+25+6+5+25)
            self.assertEqual(result['coverage'], 5)
            self.assertEqual(result['evidence'][1]['automatic']['short'], 'B2')
            self.assertTrue(all(e['origin']=='hr' for e in result['evidence']))
            self.assertEqual(person.score, result['score'])
            self.assertEqual(person.answers, answers)
            self.assertEqual(person.notes, 'Private')
            with self.assertRaises(HTTPException) as conflict:
                await edit(1, {'english':'A1'})
            self.assertEqual(conflict.exception.status_code, 409)
            with self.assertRaises(HTTPException):
                await edit(2, {'skills':['Other']})
            result = await edit(2, {'skills':[], 'drawings':'none'})
            self.assertEqual(result['score'], 50)
            self.assertEqual(result['coverage'], 5)
            self.assertEqual(result['score_overrides']['english'], 'C1')
            book = load_workbook(BytesIO(candidate_workbook(job.name, [person], {}, job.rubric)))
            cols, row = list(book['Кандидаты'].values)
            data = dict(zip(cols,row))
            self.assertEqual((data['Оценка'],data['Английский'],data['Стаж, мес.']), (50,'C1',18))
            self.assertTrue(any(r[-1]=='B2' for r in book['Анкеты'].values))
            disabled = Rubric(us_market=100, english=0, experience=0, drawings=0)
            disabled_book = load_workbook(BytesIO(candidate_workbook(job.name, [person], {}, disabled.model_dump())))
            cols, row = list(disabled_book['Кандидаты'].values)
            data = dict(zip(cols, row))
            self.assertEqual((data['Английский'], data['Стаж, мес.'], data['Английский · баллы']), ('C1',18,None))
            self.assertEqual(data['Навыки и инструменты'], 'Нет из списка')
            with TemporaryDirectory() as folder, patch.object(settings,'STORAGE_PATH',folder):
                file = UploadFile(BytesIO(b'Work experience\nEditor\n01.2020 - 12.2023'), filename='cv.txt')
                uploaded = await hr_tools.upload_file(person.id,file,db,actor,True)
                self.assertEqual(uploaded['profile']['score'], 50)
            rules.years = 3
            await hr.edit_vacancy(job.id, hr.VacancyInput(name=job.name, rubric=rules,
                                  expected_updated_at=job.updated_at), db, actor)
            await db.refresh(person)
            self.assertEqual(person.score, 44)
            result = await edit(person.version, {'english':None,'experience':None})
            self.assertEqual(result['evidence'][1]['short'],'B2')
            self.assertEqual(result['evidence'][0]['origin'],'cv')
            self.assertEqual(result['score'], 51)
            self.assertEqual(person.answers, answers)

    async def test_smm_score_migration_only_changes_derived_scores(self):
        await self.check_smm_refresh('0054_smm_scores', {}, 40)

    async def test_smm_market_migration_only_changes_derived_scores(self):
        await self.check_smm_refresh('0055_smm_market', {'О себе':'4 роки роботи на ринку США'}, 65)

    async def check_smm_refresh(self, revision, extra, expected):
        from importlib.util import spec_from_file_location, module_from_spec
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        from app.services.hr_match import DEFAULT
        spec = spec_from_file_location(revision, f'apps/backend/alembic/versions/{revision}.py')
        migration = module_from_spec(spec)
        spec.loader.exec_module(migration)

        def apply(connection):
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()

        async with self.db.begin() as db:
            rules = DEFAULT | {'level': 'B2', 'drawings': 0, 'skills': 25, 'tools': 'Canva'}
            jobs = [Vacancy(name=name, rubric=rules) for name in ['SMM', 'Other']]
            db.add_all(jobs)
            await db.flush()
            rows = [Candidate(vacancy_id=job.id, name='Sample', hidden=True, status='contacted',
                              score=0, fingerprint='qa', answers={'English level':'середній',
                                                               'Skills':'Design in Canva', **extra})
                    for job in jobs]
            db.add_all(rows)
            await db.flush()
            def snapshot(c):
                return (c.updated_at, c.version, c.answers, c.status, c.hidden)
            before = list(map(snapshot, rows))
            for _ in range(2):
                await (await db.connection()).run_sync(apply)
                for c in rows:
                    await db.refresh(c)
                self.assertEqual([c.score for c in rows], [expected, 0])
                self.assertEqual(before, list(map(snapshot, rows)))

    async def test_evidence_migration_all_rows_and_idempotence(self):
        from importlib.util import spec_from_file_location,module_from_spec
        from alembic.migration import MigrationContext
        from alembic.operations import Operations
        from app.services.hr_match import DEFAULT, ORIGINAL_INTERIOR_ROLES
        path=Path('apps/backend/alembic/versions/0038_application_evidence.py')
        spec=spec_from_file_location('score_migration',path)
        migration=module_from_spec(spec)
        spec.loader.exec_module(migration)

        def run(connection):
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()

        async with self.db.begin() as db:
            custom=DEFAULT|{'roles':'Manager'}
            job=Vacancy(id=feed.VACANCY,name='Interior',rubric=DEFAULT|{'roles':ORIGINAL_INTERIOR_ROLES})
            other=Vacancy(name='Other',archived=True,rubric=custom)
            db.add_all([job,other])
            await db.flush()
            a=Candidate(vacancy_id=job.id,name='Sample',status='contacted',score=0,fingerprint='qa',
                        answers={'Исходная анкета':'Робота з кресленнями.'})
            b=Candidate(vacancy_id=other.id,name='Sample',hidden=True,score=99,fingerprint='qa',answers={})
            db.add_all([a,b])
            await db.flush()
            before=a.updated_at,a.version,a.answers,a.status
            for _ in range(2):
                await (await db.connection()).run_sync(run)
                for row in [a,b,other,job]:
                    await db.refresh(row)
                self.assertEqual((a.score,b.score),(12,None))
                self.assertEqual(before,(a.updated_at,a.version,a.answers,a.status))
                self.assertTrue(b.hidden and other.archived)
                self.assertEqual(custom,other.rubric)
                self.assertIn('координатор бригад',job.rubric['roles'])

    async def test_review_follows_committed_corrections_only(self):
        import asyncio
        from app.api.v1 import hr_ai as ai
        from app.models.hr import CandidateAIReview
        actor = SimpleNamespace(name='QA')
        with patch.object(settings,'GROQ_API_KEY','test'), patch.object(ai,'AsyncSessionLocal',self.db):
            async with self.db.begin() as db:
                job = Vacancy(name='SMM')
                db.add(job)
                await db.flush()
                person = Candidate(name='QA',vacancy_id=job.id,source='Meta',fingerprint='english',
                                   answers={'English level':'B2'}, version=1)
                db.add(person)
                await db.flush()
                ident = person.id
                await ai.generate(ident,ai.GenerateInput(),db,actor)
                review = await db.get(CandidateAIReview,ident)
                review.message_draft = 'Keep draft'
            async def change(db, level):
                await hr.edit_candidate(ident,hr.CandidateInput(version=1,status='new',priority=False,
                                        score_overrides={'english':level}),db,actor)
            async with self.db() as db:
                await change(db,'B1')
                await db.rollback()
                self.assertFalse(ai._refresh_tasks)
            async with self.db.begin() as db:
                await change(db,'C1')
                self.assertTrue((await ai.get_review(ident,db,actor))['review']['stale'])
                self.assertFalse(ai._refresh_tasks)
            await asyncio.gather(*ai._refresh_tasks)
            async with self.db.begin() as db:
                result = (await ai.get_review(ident,db,actor))['review']
                self.assertFalse(result['stale'])
                self.assertIn('C1',result['content']['summary'])
                self.assertNotIn('B2',result['content']['summary'])
                self.assertEqual(result['message_draft'],'Keep draft')
                self.assertEqual((await db.get(Candidate,ident)).answers,{'English level':'B2'})
                await hr.edit_candidate(ident,hr.CandidateInput(version=2,status='new',priority=False,
                                        score_overrides={'english':None}),db,actor)
            await asyncio.gather(*ai._refresh_tasks)
            async with self.db() as db:
                self.assertIn('B2',(await ai.get_review(ident,db,actor))['review']['content']['summary'])

    async def test_late_cv_keeps_target_form_and_previous_review_on_failure(self):
        from app.api.v1 import hr_tools, hr_ai as ai
        from tempfile import TemporaryDirectory
        from io import BytesIO
        from fastapi import UploadFile
        from unittest.mock import AsyncMock
        actor = SimpleNamespace(name='QA')
        form = {'English level':'B2'}
        fake = AsyncMock(side_effect=[dict(summary='B2',message_uk='Keep this'),
                                      dict(summary='Architect',message_uk='Replacement')])
        with TemporaryDirectory() as root, patch.object(settings,'STORAGE_PATH',root),patch.object(ai.hr_ai,'generate_review',fake):
            async with self.db.begin() as db:
                job=Vacancy(name='Designer')
                db.add(job)
                await db.flush()
                person=Candidate(name='QA',vacancy_id=job.id,source='Meta',fingerprint='meta-qa',answers=form)
                db.add(person)
                await db.flush()
                ident=person.id
                initial=await ai.generate(ident,ai.GenerateInput(),db,actor)
            async with self.db() as db:
                file=UploadFile(BytesIO(b'Interior architect\nExperience: 5 years\nDrawings in AutoCAD'),filename='cv.txt')
                cv=await hr_tools.upload_file(ident,file,db,actor)
            async with self.db.begin() as db:
                result=await ai.generate(ident,ai.GenerateInput(resume_id=cv['id']),db,actor)
                self.assertIn('AutoCAD',str(fake.await_args.args[0]['answers']))
                self.assertEqual(result['profile']['answers'],form)
                self.assertEqual(result['review']['message_draft'],initial['review']['message_draft'])
                self.assertTrue(result['review']['resume'])
            async with self.db() as db:
                bad=await hr_tools.upload_file(ident,UploadFile(BytesIO(b'not PDF'),filename='bad.pdf'),db,actor)
            async with self.db.begin() as db:
                with self.assertRaises(HTTPException) as err:
                    await ai.generate(ident,ai.GenerateInput(resume_id=bad['id']),db,actor)
                self.assertEqual(err.exception.status_code,422)
            async with self.db.begin() as db:
                cached=await ai.generate(ident,ai.GenerateInput(),db,actor)
                self.assertEqual(cached['review']['content']['summary'],'Architect')
                self.assertFalse(cached['review']['stale'])
                self.assertEqual(fake.await_count,2)

    async def test_choose_existing_resume_only_from_same_profile(self):
        from app.api.v1 import hr_ai as ai
        from tempfile import TemporaryDirectory
        from unittest.mock import AsyncMock
        fake=AsyncMock(return_value={'summary':'QA','message_uk':'Test'})
        actor=SimpleNamespace(name="QA")
        with TemporaryDirectory() as root, patch.object(settings,'STORAGE_PATH',root),patch.object(ai.hr_ai,'generate_review',fake):
            async with self.db.begin() as db:
                job=Vacancy(name='Test role')
                db.add(job)
                await db.flush()
                person=Candidate(name='QA',vacancy_id=job.id,source='Manual',fingerprint='1',answers={'English level':'B2','Исходная анкета':'Робота з кресленнями.'},status='contacted')
                other=Candidate(name='QA2',vacancy_id=job.id,fingerprint='2')
                db.add_all([person,other])
                await db.flush()
                cv=CandidateAttachment(candidate_id=person.id,name='profile.txt',resume=False,size=120,created_by='QA')
                db.add(cv)
                await db.flush()
                folder=Path(root)/'hr-files'/str(person.id)
                folder.mkdir(parents=True)
                (folder/str(cv.id)).write_text('English: C1\nExperience: 5 years\nSkills: SketchUp, Revit')
                req=ai.GenerateInput(resume_id=cv.id)
                with self.assertRaises(HTTPException) as err:
                    await ai.generate(other.id,req,db,actor)
                self.assertEqual(err.exception.status_code,404)
                response=await ai.generate(person.id,req,db,actor)
                self.assertEqual(response['profile']['status'],'contacted')
                self.assertEqual(response['profile']['answers']['English level'],'B2')
                self.assertEqual(response['profile']['answers']['Years of experience'],'5 years')
                self.assertTrue(response['review']['resume'])
                await ai.generate(person.id,req,db,actor)
                self.assertEqual(fake.await_count,1)
                evidence=fake.await_args.args[0]['answers']
                self.assertIn('B2',evidence.values())
                self.assertIn('Робота з кресленнями.',evidence.values())
                self.assertTrue(any(k.startswith('CV ·') for k in evidence))
                self.assertEqual(response['profile']['score'],57)

    async def test_fetch_sync(self):
        from datetime import datetime,timezone
        import httpx
        from unittest.mock import AsyncMock
        from app.services import hr_inbox as ib
        job, applicant = uuid4(),uuid4()
        now = datetime.now(timezone.utc)
        async with self.db.begin() as db:
            db.add(Vacancy(id=job,name='QA'))
            await db.flush()
            db.add(Candidate(id=applicant,vacancy_id=job,name='QA',fingerprint='abc',email='qa@example.org'))
            await db.flush()
            sent=Outgoing(candidate_id=applicant,digest='a',recipient='qa@example.org',subject='Test',body='Test',actor='QA',state='sent',message_id='<qa>',thread_id='th',created_at=now)
            db.add(sent)
        msg={'id':'mid','threadId':'th','internalDate':str(int(now.timestamp()*1000)+4000),
             'payload':{'headers':[{'name':'From','value':'QA <qa@example.org>'},{'name':'In-Reply-To','value':'<qa>'},{'name':'Subject','value':'Re: Test'}],
             'parts':[{'mimeType':'text/plain','body':{'data':'SGVsbG8='}},{'filename':'cv.pdf','body':{'size':3,'attachmentId':'file'}}]}}
        def mock(req):
            return httpx.Response(200,json={'messages':[{'id':'mid'}]} if req.url.path.endswith('/messages') else msg)
        async with httpx.AsyncClient(transport=httpx.MockTransport(mock)) as client:
            for _ in range(2):
                async with self.db.begin() as db:
                    await ib.fetch(client,db,[sent],0)
        async with self.db.begin() as db:
            from fastapi import Response, HTTPException
            user=SimpleNamespace(id=uuid4())
            data=await api.messages(applicant,Response(),user,db)
            self.assertEqual(len(data['replies']),1)
            self.assertEqual(data['replies'][0]['body'],'Hello')
            self.assertEqual(data['replies'][0]['files'],[{'name':'cv.pdf','size':3}])
            self.assertEqual(len(await api.unread(Response(),user,db)),1)
            recruiter=SimpleNamespace(id=uuid4(), is_active=True, page_access=['hr_workspace','hr_preview_recruitment'])
            self.assertEqual(await api.unread_counts(Response(),recruiter,db),
                             [dict(candidate=applicant, name='QA', vacancy=job, count=1)])
            with self.assertRaises(HTTPException):
                await api.unread_counts(Response(),SimpleNamespace(id=uuid4(),is_active=True,page_access=['crm_reports']),db)
            with self.assertRaises(HTTPException):
                await api.reply_file(uuid4(),'mid',0,user,db)
            with patch.object(ib,'attachment',AsyncMock(return_value=b'123')):
                file=await api.reply_file(applicant,'mid',0,user,db)
                self.assertEqual(file.body,b'123')
            await api.mark_seen(applicant,'mid',user,db)
            self.assertEqual(len(await api.unread(Response(),user,db)),0)
            self.assertEqual(await api.unread_counts(Response(),recruiter,db), [])

    async def test_resume_cache_invalidation(self):
        from app.api.v1 import hr_ai as ai
        from app.services import hr_resume
        from tempfile import TemporaryDirectory
        from unittest.mock import AsyncMock
        actor=SimpleNamespace(name="QA")
        fake=AsyncMock(return_value={'summary':'QA','message_uk':'Text'})
        with TemporaryDirectory() as root, patch.object(settings,'STORAGE_PATH',root), patch.object(ai.hr_ai,'generate_review',fake):
            async with self.db.begin() as db:
                job=Vacancy(name='Design')
                db.add(job)
                await db.flush()
                person=Candidate(name='Applicant',vacancy_id=job.id,fingerprint='qa',answers={})
                db.add(person)
                await db.flush()
                ident=person.id
                folder=Path(root)/'hr-files'/str(ident)
                folder.mkdir(parents=True)
            for index in (1,2):
                async with self.db.begin() as db:
                    cv=CandidateAttachment(candidate_id=ident,name='cv.txt',resume=True,size=120,created_by='QA')
                    db.add(cv)
                    await db.flush()
                    (folder/str(cv.id)).write_text('Applicant qa@example.org\nArchitect with 5 years of relevant technical drafting experience.')
                for _ in range(2):
                    async with self.db.begin() as db:
                        report=await ai.generate(ident,ai.GenerateInput(),db,actor)
                        self.assertTrue(report['review']['resume'])
                        self.assertFalse(report['review']['stale'])
                self.assertEqual(fake.await_count,index)
                self.assertNotIn('qa@example.org',str(fake.call_args))
                self.assertIn('Architect',str(fake.call_args))

    async def test_pm_partial_row_completed_without_duplicate(self):
        from app.services import hr_pm
        header=['дата','источник','Столбец 2','Столбец 3','Столбец 4','статус']
        initial=hr_pm.parse_pm([header,['','','Example One']])
        current=hr_pm.parse_pm([header,['15.12.2026','телеграм','Example One','','','Ответ'],
            ['15.12.2026','ворк','Example Two','qa@example.org']])
        async with self.db.begin() as db:
            self.assertEqual(await hr_pm.append_pm(db,initial),1)
            original=await db.scalar(select(Candidate))
            self.assertEqual(len(await hr_pm.additions(db,current)),1)
            self.assertEqual(await hr_pm.append_pm(db,current),1)
            self.assertEqual(await hr_pm.append_pm(db,initial),0)
            self.assertEqual(await hr_pm.append_pm(db,current),0)
            self.assertEqual(original.channel,'telegram')
            self.assertEqual(original.status,'sheet')
            self.assertEqual(original.answers['Статус в таблице'],'Ответ')

    async def test_private_tab_and_manual_profile(self):
        from app.services import hr_pm
        from app.api.v1 import hr_tools, hr
        user = SimpleNamespace(name='QA')
        rows=hr_pm.parse_pm([['дата','источник','Столбец 2','Столбец 3','Столбец 4','статус'],
            ['01.10.2026','ворк','QA','qa@example.org'],['02.10.2026','джини',None,None,'@abc']])
        async with self.db.begin() as db:
            self.assertEqual(await hr_pm.append_pm(db,rows),2)
            self.assertEqual(await hr_pm.append_pm(db,rows),0)
            c=await hr_tools.add_candidate(hr_pm.JOB,hr_tools.ManualCandidate(
                name='Another',email='example@example.org',experience='Full text',notes='unchanged',
                status='contacted',extra_statuses=['review','contacted','review']),db,user)
            saved=await hr.edit_candidate(c['id'],hr.CandidateInput(version=1,status='contacted',
                channel='work',notes=c['notes'],priority=False,details=hr.Details(
                 experience='Short',english='',us_market='',drawings='',skills='AutoCAD')),db,user)
            self.assertEqual(saved['extra_statuses'],['review'])
            self.assertEqual(saved['status'],'contacted')
            self.assertEqual(saved['notes'],'unchanged')
            self.assertIn('Full text',saved['answers']['Исходная анкета'])
            self.assertEqual(saved['channel'],'work')
            counts=await hr_tools.list_statuses(db,user)
            self.assertEqual(next(s for s in counts if s['key']=='review')['count'],1)

    async def test_message_scope_and_vacancy_lifecycle(self):
        user = SimpleNamespace(name='Recruiter')
        async with self.db.begin() as db:
            earlier = await hr.create_vacancy(hr.VacancyInput(name='First'), db, user)
            job = await hr.create_vacancy(hr.VacancyInput(name='Second', description='Keep',
                                                         message='Hi {name}'), db, user)
            self.assertEqual((await hr.vacancies(db, user))[0]['id'], job['id'])
            a, b, other = [Candidate(name=n, fingerprint=n, vacancy_id=vid) for n, vid in
                           [('A', job['id']), ('B', job['id']), ('C', earlier['id'])]]
            db.add_all([a,b,other])
            await db.flush()
            a_id, b_id, other_id = a.id, b.id, other.id
            saved = await hr.edit_vacancy(job['id'], hr.VacancyInput(name='Updated',
                                            expected_updated_at=job['updated_at']), db, user)
            self.assertEqual(saved['description'], 'Keep')
            self.assertEqual(saved['template']['body'], 'Hi {name}')
        async with self.db.begin() as db:
            personal = api.MessageChange(body='For A', formatting=[[{'text':'For A','bold':True}]], scope='candidate', revision=0, template_revision=1)
            self.assertTrue((await api.write_message(a_id, personal, user, db))['personal'])
            self.assertEqual((await api.messages(a_id, Response(), user, db))['personal'], 'For A')
            self.assertEqual((await api.messages(a_id, Response(), user, db))['personal_format'], [[{'text':'For A','bold':True}]])
            self.assertEqual((await api.read_message(b_id, Response(), user, db))['body'], 'Hi {name}')
            with self.assertRaises(HTTPException) as stale:
                await api.write_message(a_id, personal, user, db)
            self.assertEqual(stale.exception.status_code, 409)
            with self.assertRaises(HTTPException) as invite:
                await api.write_message(b_id, api.MessageChange(body='https://example.org/interview#private',
                    scope='vacancy', revision=0, template_revision=1), user, db)
            self.assertEqual(invite.exception.status_code, 422)
            style = [[{'text': 'New', 'italic': True}]]
            await api.save_template(job['id'], api.TemplateChange(body='New', subject='Hello',
                                    formatting=style, revision=1), user, db)
            with self.assertRaises(HTTPException) as mismatch:
                await api.write_message(b_id, personal, user, db)
            self.assertEqual(mismatch.exception.status_code, 409)
        async with self.db.begin() as db:
            new = Candidate(name='Future', fingerprint='Future', vacancy_id=job['id'])
            db.add(new)
            await db.flush()
            for cid in (a_id, b_id, new.id):
                result = await api.read_message(cid, Response(), user, db)
                self.assertFalse(result['personal'])
                self.assertEqual(result['body'], 'New')
                mailbox = await api.messages(cid, Response(), user, db)
                self.assertIsNone(mailbox['personal'])
                self.assertIsNone(mailbox['personal_format'])
                self.assertEqual(mailbox['template_format'], style)
            self.assertEqual((await api.read_message(other_id, Response(), user, db))['body'], '')
            self.assertEqual(await db.scalar(select(func.count()).select_from(Outgoing)), 0)
            await hr.remove_vacancy(job['id'], hr.VisibilityChange(expected_updated_at=saved['updated_at']), db, user)
        async with self.db.begin() as db:
            hidden = (await hr.vacancies(db, user))[0]
            self.assertTrue(hidden['archived'])
            await hr.restore_vacancy(job['id'], hr.VisibilityChange(expected_updated_at=hidden['updated_at']), db, user)
            restored = (await hr.vacancies(db, user))[0]
            self.assertFalse(restored['archived'])
            self.assertEqual(restored['count'], 3)

    async def test_google_flow_is_single_use_and_does_not_replace_on_failure(self):
        from app.services import hr_gmail as google
        from urllib.parse import parse_qs, urlsplit
        import httpx
        profile = {'email': 'info@wallpanels.com', 'email_verified': True}
        grants = {'access_token':'test-access', 'refresh_token':'private-test-refresh',
                  'scope': 'openid email ' + google.SEND}
        calls = []

        def endpoint(req):
            calls.append(req.url)
            if req.url == google.TOKEN:
                params = parse_qs(req.content.decode())
                self.assertEqual(google._digest(params['code_verifier'][0]), challenge)
                return httpx.Response(200, json=grants)
            self.assertEqual(req.url, google.INFO)
            self.assertEqual(req.headers['Authorization'], 'Bearer test-access')
            return httpx.Response(200, json=profile)

        async with self.db.begin() as db:
            owner = User(name='QA',email='test@example.org',password_hash='-')
            db.add(owner)
            await db.flush()
        async def start(inbox=False):
            async with self.db() as db:
                response = await api.google_start(Response(), owner, db, inbox)
                values = parse_qs(urlsplit(response['url']).query)
                self.assertEqual(set(values['scope'][0].split()), {'openid', 'email', google.SEND} | ({google.READ} if inbox else set()))
                self.assertEqual(values['access_type'], ['offline'])
                self.assertEqual(values['code_challenge_method'], ['S256'])
                self.assertNotIn('client_secret', values)
                return values['state'][0], values['code_challenge'][0]

        async def finish(state, code='qa-code'):
            async with self.db.begin() as db:
                return await google.finish(db, state, code)

        with patch.object(settings, 'HR_GOOGLE_CLIENT_ID', 'test'), \
             patch.object(settings, 'HR_GOOGLE_CLIENT_SECRET', 'server-only'), \
             patch.object(settings, 'ACCESS_MANAGER_USER_ID', owner.id), \
             patch.object(google, '_client', lambda: httpx.AsyncClient(transport=httpx.MockTransport(endpoint))):
            async with self.db() as db:
                with self.assertRaises(HTTPException) as e:
                    await api.google_start(Response(), SimpleNamespace(id=uuid4(),is_active=True), db)
                self.assertEqual(e.exception.status_code, 403)
            old, _ = await start()
            state, challenge = await start()
            self.assertEqual(await finish(old), 'expired')
            self.assertEqual(await finish('forged'), 'expired')
            self.assertEqual(calls, [])
            self.assertEqual(await finish(state), 'wrong')
            self.assertEqual(await finish(state), 'expired')
            profile.update(email=api.SENDER, email_verified=False)
            state, challenge = await start()
            self.assertEqual(await finish(state), 'wrong')
            profile.update(email_verified=True)
            state, challenge = await start()
            self.assertEqual(await finish(state), 'connected')
            state, challenge = await start()
            self.assertEqual(await finish(state, ''), 'cancelled')
            state, challenge = await start(True)
            self.assertEqual(await finish(state), 'permission')
            grants['scope'] += ' ' + google.READ
            state, challenge = await start(True)
            self.assertEqual(await finish(state), 'connected')
            async with self.db() as db:
                self.assertTrue((await db.get(Mailbox,api.SENDER)).can_read)
            state, challenge = await start()
            grants.update(scope='openid email')
            self.assertEqual(await finish(state), 'permission')
            state, challenge = await start()
            with patch.object(google, 'TTL', -1):
                self.assertEqual(await finish(state), 'expired')
            async with self.db() as db:
                box = await db.get(Mailbox,api.SENDER)
                self.assertNotIn('private-test-refresh',box.credential)
                self.assertEqual(google.refresh_token(box),'private-test-refresh')
                self.assertNotIn(state,box.google_pending)
                self.assertTrue((await api.google_status(Response(), owner, db))['google_connected'])

    async def test_gmail_reservation_refresh_and_revocation(self):
        import base64
        import json
        from email.parser import BytesParser
        from email.policy import default
        import httpx
        from app.services import hr_gmail as google
        rows,_=feed.parse_leads(DATA)
        async with self.db.begin() as db:
            await feed.import_leads(db,rows)
            ident = await db.scalar(select(Candidate.id))
            db.add(Mailbox(sender=api.SENDER,credential=google._pack('test-refresh')))
        messages = []
        state = 'ok'
        def handle(req):
            if req.url == google.TOKEN:
                self.assertIn(b'refresh_token=test-refresh',req.content)
                if state=='revoked':
                    return httpx.Response(400,json={'error':'invalid_grant'})
                return httpx.Response(200,json={'access_token':'temporary'})
            self.assertEqual(req.url,google.OUTBOX)
            self.assertEqual(req.headers['Authorization'],'Bearer temporary')
            raw = base64.urlsafe_b64decode(json.loads(req.content)['raw'])
            messages.append(BytesParser(policy=default).parsebytes(raw))
            if state=='timeout':
                raise httpx.ReadTimeout('test')
            return httpx.Response(200,json={'id':'mail-1'})
        async def send(body, formatting=None):
            async with self.db() as db:
                letter=api.Send(subject='Тема',body=body,formatting=formatting,recipient='qa@example.org',version=1,attachments=[{'name':'role.pdf','data':'dGVzdA=='}] if formatting else [])
                return await api.send(ident,letter,SimpleNamespace(name='HR'),db)
        with patch.object(google, '_client', lambda: httpx.AsyncClient(transport=httpx.MockTransport(handle))), \
             patch.object(api, 'transport') as smtp:
            self.assertEqual((await send('Привет'))['state'],'sent')
            self.assertEqual(messages[0]['From'],google.SENDER)
            self.assertEqual(messages[0]['To'],'qa@example.org')
            self.assertEqual(messages[0]['Subject'],'Тема')
            self.assertEqual(messages[0].get_content().strip(),'Привет')
            with self.assertRaises(HTTPException):
                await send('Привет')
            rich = [[{'text':'Ссылка','bold':True,'href':'https://example.org'}]]
            self.assertEqual((await send('Ссылка',rich))['state'],'sent')
            self.assertEqual(next(messages[-1].iter_attachments()).get_payload(decode=True),b'test')
            self.assertIn('<strong>Ссылка</strong>',messages[-1].get_body(('html',)).get_content())
            async with self.db() as db:
                history = await api.messages(ident, Response(), SimpleNamespace(id=uuid4()), db)
                self.assertEqual(history['items'][0]['formatting'], rich)
            state = 'timeout'
            with self.assertRaises(HTTPException):
                await send('Second')
            with self.assertRaises(HTTPException):
                await send('Second')
            state = 'revoked'
            with self.assertRaises(HTTPException):
                await send('Third')
            self.assertEqual(len(messages), 3)
            smtp.assert_not_called()
            async with self.db() as db:
                self.assertFalse(google.refresh_token(await db.get(Mailbox,api.SENDER)))
                self.assertEqual(set(await db.scalars(select(Outgoing.state))),{'sent','unknown','failed'})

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

    async def test_mailbox_connection_and_rotation(self):
        owner = SimpleNamespace(id=uuid4(), is_active=True)
        recruiter = SimpleNamespace(id=uuid4(), is_active=True)
        first = api.Account(secret='abcd efgh ijkl mnop')
        second = api.Account(secret='qrst uvwx yzab cdef')
        with patch.object(settings, 'ACCESS_MANAGER_USER_ID', owner.id), \
             patch.object(settings, 'HR_SMTP_PASSWORD', ''), \
             patch.object(settings, 'HR_SMTP_HOST', 'smtp.gmail.com'), \
             patch.object(api, 'transport') as smtp:
            async with self.db.begin() as db:
                with self.assertRaises(HTTPException) as forbidden:
                    await api.connect(first, recruiter, db)
                self.assertEqual(forbidden.exception.status_code, 403)
                smtp.assert_not_called()
                await api.connect(first, owner, db)
                smtp.assert_called_once_with('abcdefghijklmnop')
            async with self.db.begin() as db:
                self.assertNotIn('abcdefgh', (await db.get(Mailbox,api.SENDER)).credential)
                smtp.side_effect = api.smtplib.SMTPAuthenticationError(535,b'Bad credentials')
                with self.assertRaises(HTTPException):
                    await api.connect(second, owner, db)
                self.assertEqual(await api.password(db), 'abcdefghijklmnop')
                smtp.side_effect = None
                await api.connect(second, owner, db)
            async with self.db.begin() as db:
                self.assertEqual(await api.password(db), 'qrstuvwxyzabcdef')

    async def test_duplicate_and_send(self):
        rows,_=feed.parse_leads(DATA)
        async with self.db.begin() as db:
            self.assertEqual(await feed.import_leads(db,rows),1)
            c=await db.scalar(select(Candidate))
            c.notes='Keep'
            ident=c.id
        async with self.db.begin() as db:
            self.assertEqual(await feed.import_leads(db,rows),0)
            self.assertEqual(await feed.import_leads(db,[]),0)
        async with self.db.begin() as db:
            self.assertEqual(await db.scalar(select(func.count()).select_from(Candidate)),1)
            self.assertEqual((await db.get(Candidate,ident)).notes,'Keep')
        user=SimpleNamespace(name='QA')
        send=api.Send(subject='Hello',body='Interview',recipient='qa@example.org',version=1)
        with patch.object(settings,'HR_SMTP_PASSWORD','synthetic'),patch.object(api,'transport') as smtp:
            async with self.db() as db:
                sent=await api.send(ident,send,user,db)
                self.assertEqual(sent['body'],send.body)
                self.assertEqual(sent['state'],'sent')
                self.assertIsNotNone(sent['created_at'])
            async with self.db() as db:
                with self.assertRaises(HTTPException) as error:
                    await api.send(ident,send,user,db)
                self.assertEqual(error.exception.status_code,409)
                self.assertEqual(await db.scalar(select(func.count()).select_from(Outgoing)),1)
                self.assertEqual(await db.scalar(select(Outgoing.state)),'sent')
            self.assertEqual(smtp.call_count,1)
            self.assertEqual(smtp.call_args.args[1]['To'],'qa@example.org')

class VacancySheetTest(unittest.IsolatedAsyncioTestCase):
    async def test_tab_preview_and_mapping(self):
        import httpx
        html = b'items.push({name: "First", pageUrl: "a", gid: "0",initialSheet: 0});items.push({name: "Second", pageUrl: "b", gid: "123",initialSheet: 0});'
        with patch.object(feed, 'download_google', side_effect=[html,DATA]) as fetch:
            preview = await feed.preview_sheet(feed.BASE+'/edit?usp=sharing#gid=123')
        self.assertEqual(len(preview['tabs']),2)
        self.assertEqual(preview['url'],feed.BASE+'/edit#gid=123')
        self.assertEqual(fetch.call_args.args[1],feed.BASE+'/export?format=csv&gid=123')
        self.assertEqual(preview['mapping']['name'],'полное_имя')
        rows,skipped = feed.parse_custom(DATA,preview['url'],preview['mapping'])
        self.assertEqual(skipped,2)
        self.assertEqual(rows[0]['source'],preview['url']+'&range=A2')
        self.assertEqual(rows[0]['answers'],{'уровень английского?':'b2+'})
        with self.assertRaises(ValueError):
            feed.parse_custom(DATA,preview['url'],dict(preview['mapping'],phone='id'))
        with self.assertRaises(ValueError):
            feed.parse_custom(DATA,preview['url'],dict(preview['mapping'],email='missing'))
        for url in ['http://docs.google.com/spreadsheets/d/123',feed.LINK+'abc',
                    feed.LINK.replace('google.com','google.com.example.org'),feed.BASE+'/edit#gid=4x']:
            with self.assertRaises(ValueError):
                feed.sheet_parts(url)
        async with httpx.AsyncClient() as client:
            with self.assertRaises(ValueError):
                await feed.download_google(client,'https://other.example.org/download')

    async def test_board_wakes_after_commit(self):
        import asyncio
        cursor = feed.health['cursor']
        watch=asyncio.create_task(feed.wait_for_feed(cursor))
        await asyncio.sleep(0)
        feed.notify_boards()
        await asyncio.wait_for(watch,1)
        self.assertNotEqual(feed.health['cursor'],cursor)
        await asyncio.wait_for(feed.wait_for_feed(cursor),1)
