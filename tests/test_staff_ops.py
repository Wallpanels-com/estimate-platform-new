"""Synthetic isolated staff registry with SQLite, no live data or secrets."""
import importlib.util
import json
from io import BytesIO
from pathlib import Path
import sys
from types import SimpleNamespace
import unittest
from unittest.mock import patch
from uuid import uuid4

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import Workbook
from sqlalchemy import create_engine
from sqlalchemy.pool import StaticPool
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'apps/backend'))
from app.api.deps import get_current_user
from app.api.v1 import staff_ops, hr_preview
from app.services import miami_documents, staff_files
from app.models.staff_ops import StaffFile
from app.core.database import get_db
from app.models.hr import Candidate, Vacancy
from app.models.staff_ops import RosterEdit
from app.services.miami_roster import parse, TABS
from app.services.staff_ops import project_staff


class AsyncAdapter:
    def __init__(self, session):
        self.session = session

    async def get(self, *args, **kwargs):
        return self.session.get(*args, **kwargs)

    async def scalar(self, query):
        return self.session.scalar(query)

    async def scalars(self, query):
        return self.session.scalars(query)

    def add(self, instance):
        self.session.add(instance)

    async def flush(self):
        self.session.flush()

    async def execute(self, statement):
        assert 'pg_advisory_xact_lock' in str(statement)


class StaffOps(unittest.TestCase):
    def setUp(self):
        engine = create_engine('sqlite://', poolclass=StaticPool, connect_args={'check_same_thread': False})
        self.addCleanup(engine.dispose)
        spec = importlib.util.spec_from_file_location('staff_ops_migration',
                                                      ROOT / 'apps/backend/alembic/versions/0025_staff_ops.py')
        migration = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(migration)
        with engine.begin() as connection:
            Vacancy.__table__.create(connection)
            Candidate.__table__.create(connection)
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
                spec = importlib.util.spec_from_file_location(
                    'files', ROOT / 'apps/backend/alembic/versions/0029_staff_files.py')
                files = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(files)
                files.upgrade()
        self.db = Session(engine, expire_on_commit=False)
        self.addCleanup(self.db.close)
        self.actor = SimpleNamespace(id=uuid4(), is_active=True,
                                     page_access=['hr_workspace', 'hr_preview_employees'])
        self.fixture = {'main': {'rows': [{'name': 'Other'}]}, 'miami': {
            'rows': [{'name': 'Example', 'department': 'Монтаж', 'location': 'FL', 'status': 'Active'}],
            'schema_version': 1, 'section': 'employees', 'sources': [], 'notices': [],
            'mode': 'snapshot', 'as_of': '2026-12-15', 'stale': False,
        }}
        mock = patch.object(staff_ops, 'read_office', side_effect=lambda office: self.fixture[office])
        self.reader = mock.start()
        self.addCleanup(mock.stop)
        app = FastAPI()
        @app.middleware("http")
        async def bind_session(request, call_next):
            request.state.estimate_session = AsyncAdapter(self.db)
            return await call_next(request)

        app.include_router(staff_ops.router)
        app.include_router(hr_preview.router)
        app.dependency_overrides[get_db] = lambda: AsyncAdapter(self.db)
        app.dependency_overrides[get_current_user] = lambda: self.actor
        self.client = TestClient(app)
        self.addCleanup(self.client.close)

    def miami(self):
        res = self.client.get('/staff-office/miami')
        self.assertEqual(200, res.status_code)
        return res.json()['rows']

    def change(self, row, **updates):
        return self.client.patch('/staff-office/miami/' + row['staff_key'],
                                 json={'version': row['staff_version'], 'stamp': row['staff_stamp'], **updates})

    def test_private_files_and_permissions(self):
        self.actor.page_access.append('hr_preview_documents')
        form = {'data': '{"data":{"name":"Sample"}}'}
        files = [('files', ('../../cv.txt', b'private contents')), ('files', ('test.svg', b'<svg/>'))]
        url = '/staff-office/miami/documents'
        with patch.object(staff_files.settings, 'HR_DOCUMENT_KEY', 'de' * 32):
            self.actor.page_access.remove('hr_preview_employees')
            self.assertEqual(self.client.post(url, data=form, files=files).status_code, 403)
            self.actor.page_access.append('hr_preview_employees')
            with patch.object(staff_files, 'FILE_LIMIT', 5):
                self.assertEqual(self.client.post(url, data=form, files=files).status_code, 413)
            self.assertEqual(self.db.query(RosterEdit).count(), 0)
            saved = self.client.post(url, data=form, files=files)
            self.assertEqual(saved.status_code, 200)
            self.assertEqual(self.db.query(StaffFile).count(), 2)
            file = self.db.query(StaffFile).filter_by(name='cv.txt').one()
            self.assertEqual(file.roster_key, saved.json()['key'])
            self.assertNotIn(b'private contents', file.ciphertext)
            path = '/hr-preview/documents/files/' + str(file.id)
            content = self.client.get(path)
            self.assertEqual(content.content, b'private contents')
            self.assertIn('attachment', content.headers['content-disposition'])
            self.assertIn('no-store', content.headers['cache-control'])
            self.assertEqual(content.headers['x-content-type-options'], 'nosniff')
            self.assertTrue(self.client.get(path + '?preview=true').headers['content-type'].startswith('text/plain'))
            self.actor.page_access.remove('hr_preview_employees')
            self.assertEqual(self.client.get(path).status_code, 403)
            self.assertEqual(self.client.get(path + '?preview=true').status_code, 403)
            self.actor.page_access.append('hr_preview_employees')
            self.actor.page_access.remove('hr_preview_documents')
            self.assertEqual(self.client.get(path).status_code, 403)
            self.assertEqual(self.client.post(url, data=form, files=files).status_code, 403)

    def test_attach_only_equal_section_access_both_offices(self):
        from app.services.page_access import HR_PREVIEW_PAGES
        self.actor.page_access = list(HR_PREVIEW_PAGES)
        files = [('files', ('offer.pdf', b'confidential'))]
        with patch.object(staff_files.settings, 'HR_DOCUMENT_KEY', 'ab' * 32):
            for office in ('miami', 'main'):
                source = self.fixture[office]
                source['rows'][0].update(email='legacy invalid field', phone='555')
                row, = project_staff(source, [], office)['rows']
                url = f'/staff-office/{office}/documents'
                form = {'key': row['staff_key'], 'data': json.dumps({
                    'stamp': row['staff_stamp'], 'version': row['staff_version']})}
                for email, recruiter in [('hr@wallpanels.com', False), ('recruiter@example.test', True),
                                         ('other@example.test', False)]:
                    self.actor.id = uuid4()
                    self.actor.studio_pilot = not email.startswith('other')
                    self.actor.email = email
                    self.actor.hr_recruiter = recruiter
                    result = self.client.post(url, data=form, files=files)
                    self.assertEqual(result.status_code, 200, result.text)
                    record = self.db.get(RosterEdit, row['staff_key'])
                    self.assertEqual((record.changes, record.version), ({}, 0))
                    self.assertEqual(record.baseline['email'], 'legacy invalid field')
                    for f in self.db.query(StaffFile).filter_by(roster_key=row['staff_key']):
                        path = f'/hr-preview/documents/files/{f.id}'
                        self.assertEqual(self.client.get(path).content, b'confidential')
                self.assertEqual(self.db.query(StaffFile).filter_by(roster_key=row['staff_key']).count(), 3)
                source['rows'][0]['department'] = 'Changed'
                self.assertEqual(self.client.post(url, data=form, files=files).status_code, 409)
                for page in ['hr_workspace', 'hr_preview_documents', 'hr_preview_employees']:
                    self.actor.page_access.remove(page)
                    self.assertEqual(self.client.post(url, data=form, files=files).status_code, 403)
                    self.assertEqual(self.client.get(path).status_code, 403)
                    self.actor.page_access.append(page)
                self.assertEqual(self.db.query(StaffFile).filter_by(roster_key=row['staff_key']).count(), 3)

    def test_matching_staff_docs_does_not_use_name_alone(self):
        from app.services.staff_ops import source_identity
        source = dict(name='Person', source_row=4, source_id='main', source_tab='Main')
        key = source_identity(source, 'main')
        edit = SimpleNamespace(office='main', key=key, changes={'name': 'New name'},
                               archived=False, version=1)
        doc = dict(source, employee_name='Person', url='folder')
        other = dict(doc, source_row=5, url='other')
        files = [{'id': 'file', 'name': 'cv.pdf'}]
        with patch.object(staff_files, 'get_section', return_value={'rows': [source]}):
            payload = staff_files.project_documents({'rows': [doc, other]}, '', [edit], {key: files})
        self.assertEqual(payload['rows'][0]['employee_name'], 'New name')
        self.assertEqual(payload['rows'][0]['local_files'], files)
        self.assertNotIn('local_files', payload['rows'][1])
        self.assertNotIn('local_files', doc)

    def test_main_drive_resolves_even_before_first_local_edit(self):
        from app.services.staff_ops import source_identity
        row = dict(name='Person', source_row=4, source_id='main', source_tab='Main')
        source = dict(row, employee_name='Person', drive_files=[{'id': 'abc'}])
        with patch.object(staff_files, 'get_section', return_value={'rows': [row]}):
            data = staff_files.project_documents({'rows': [source]}, '', [], {})
        self.assertEqual(data['rows'][0]['staff_key'], source_identity(row, 'main'))
        self.assertNotIn('staff_key', source)

    def test_private_miami_index_separates_unassigned_and_follows_edits(self):
        path = '/hr-preview/documents?office=miami'
        self.assertEqual(self.client.get(path).status_code, 403)
        self.actor.page_access.append('hr_preview_documents')
        person, = self.miami()
        key = person['staff_key']
        file = {'id': 'sample-drive-document', 'name': 'Contract.pdf'}
        index = {'root': 'sample-root-folder', 'groups': [
            {'folder': 'sample-staff-folder', 'key': key, 'files': [file]},
            {'label': 'Other', 'files': [dict(file, id='another-drive-document')]},
        ]}
        other = {'root': index['root'], 'groups': [index['groups'].pop()]}
        with patch.object(staff_files.settings, 'HR_MIAMI_DOCUMENTS_UNASSIGNED', json.dumps(other)), patch.object(
                miami_documents, 'read_miami', return_value=self.fixture['miami']) as load, patch.object(
                staff_files.settings, 'HR_MIAMI_DOCUMENTS_INDEX', json.dumps(index)):
            self.actor.page_access.remove('hr_preview_employees')
            self.assertEqual(self.client.get(path).status_code, 403)
            load.assert_not_called()
            self.actor.page_access.append('hr_preview_employees')
            self.assertEqual(self.change(person, data={'name': 'Renamed'}).status_code, 200)
            response = self.client.get(path)
            self.assertEqual(response.status_code, 200)
            self.assertIn('no-store', response.headers['cache-control'])
            data = response.json()
            row, = data['rows']
            self.assertEqual(row['employee_name'], 'Renamed')
            self.assertEqual(row['drive_files'], [file])
            self.assertTrue(row['url'].endswith('/sample-staff-folder'))
            self.assertEqual(data['unassigned'][0]['employee_name'], 'Other')
            self.assertNotIn('drive_files', self.miami()[0])
            changed = dict(self.fixture['miami']['rows'][0], phone='+15550101000')
            load.return_value = {'rows': [changed]}
            orphaned = miami_documents.project('', [], {key: [file]})
            self.assertFalse(orphaned['rows'][0]['drive_files'])
            self.assertFalse(orphaned['rows'][0]['local_files'])
            self.assertEqual(len(orphaned['unassigned']), 2)
            other['groups'][0]['files'] = [file]
            staff_files.settings.HR_MIAMI_DOCUMENTS_UNASSIGNED = json.dumps(other)
            self.assertEqual(self.client.get(path).status_code, 503)
            self.assertNotIn('sample-drive-document', self.client.get(path).text)

    def test_preview_never_serves_active_markup(self):
        self.assertEqual(staff_files.preview_content(b'<svg/>', 'test.jpg'), (b'', 'application/octet-stream'))
        self.assertEqual(staff_files.preview_content(b'<html>', 'test.html'), (b'', 'application/octet-stream'))
        self.assertEqual(staff_files.preview_content(b'broken', 'test.docx'), (b'', 'application/octet-stream'))
        buf = BytesIO()
        book = Workbook()
        book.active.append(['Hello', 'World'])
        book.save(buf)
        self.assertEqual(staff_files.preview_content(buf.getvalue(), 'test.xlsx'), (b'Hello\tWorld', 'text/plain'))

    def test_permission(self):
        for pages in (['hr'], ['hr_workspace', 'hr_preview_recruitment'], ['hr_preview_employees']):
            self.actor.page_access = pages
            self.assertEqual(403, self.client.get('/staff-office/miami').status_code)
            self.assertEqual(403, self.client.post('/staff-office/main', json={'data': {'name': 'Test'}}).status_code)
        self.reader.assert_not_called()

    def test_isolation_edit_archive_restore_and_sheet_refresh(self):
        self.assertEqual(201, self.client.post('/staff-office/main', json={'data': {'name': 'A'}}).status_code)
        old, = self.miami()
        self.assertEqual(200, self.change(old, data={'name': 'Demo', 'location': 'FL', 'department': 'Монтаж'}).status_code)
        self.assertEqual(409, self.change(old, archived=True).status_code)
        self.assertEqual('Example', self.fixture['miami']['rows'][0]['name'])
        changed, = self.miami()
        self.assertEqual('Demo', changed['name'])
        self.fixture['miami']['rows'][0]['location'] = 'CA'
        self.assertEqual(409, self.change(changed, archived=True).status_code)
        updated, = self.miami()
        self.assertEqual('Demo', updated['name'])
        self.assertEqual('CA', updated['location'])
        self.assertEqual(200, self.change(updated, archived=True).status_code)
        archived, = self.miami()
        self.assertTrue(archived['archived'])
        self.assertEqual(200, self.change(archived, archived=False).status_code)
        self.assertFalse(self.miami()[0]['archived'])
        self.assertEqual(200, self.client.get('/staff-office/miami/export').status_code)
        main = project_staff(self.fixture['main'], self.db.query(RosterEdit).all())
        self.assertEqual(['A', 'Other'], [p['name'] for p in main['rows']])

    def test_hired_candidate_requires_both_grants_cannot_import_twice(self):
        vacancy = Vacancy(id=uuid4(), name='Example')
        candidate = Candidate(id=uuid4(), name='Test', vacancy_id=vacancy.id, status='new', fingerprint='test')
        self.db.add_all([vacancy, candidate])
        self.db.commit()
        draft = {'candidate_id': str(candidate.id), 'data': {'name': 'Test', 'email': 'test@example.invalid'}}
        self.assertEqual(403, self.client.post('/staff-office/main', json=draft).status_code)
        self.actor.page_access.append('hr_preview_recruitment')
        self.assertEqual(409, self.client.post('/staff-office/main', json=draft).status_code)
        candidate.status = 'hired'
        self.db.commit()
        self.assertEqual(201, self.client.post('/staff-office/main', json=draft).status_code)
        self.assertEqual(409, self.client.post('/staff-office/miami', json=draft).status_code)
        self.assertEqual({'office': 'main'}, self.client.get(f'/staff-office/hires/{candidate.id}').json())
        self.assertEqual(409, self.client.post('/staff-office/main', json={'data':draft['data']}).status_code)
        self.assertEqual(1, self.db.query(RosterEdit).count())

    def test_excludes_tax_and_documents_rejects_schema_drift(self):
        book = Workbook()
        book.active.append(['private invoice'])
        for tab in TABS:
            sheet = book.create_sheet(tab)
            sheet.append(['NAME', 'CONTACT', 'STATE', 'W9', 'DL', 'WORK AUTHORIZATION',
                          'SSN', 'POLICY', 'AGREEMENTS', 'TYPE', 'STATUS', 'NOTES'])
            sheet.append(['Example', '1 555 555 12 12', 'FL', 'private', 'private', 'private', 'private',
                          'private', 'private', 'LLC', 'ACTIVE', 'private note'])
        content = BytesIO()
        book.save(content)
        records = parse(content.getvalue())
        self.assertEqual(2, len(records))
        self.assertNotIn('private', str(records))
        sheet['B1'] = 'SSN'
        content = BytesIO()
        book.save(content)
        with self.assertRaises(ValueError):
            parse(content.getvalue())
