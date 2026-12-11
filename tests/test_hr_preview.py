"""Private HR snapshot boundaries and exports; no source or database access."""
import io
import json
import sys
import tempfile
import unittest
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch
from types import SimpleNamespace

from openpyxl import load_workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.services.hr_preview import get_section, export_section, SECTIONS, SOURCE_ALLOWLIST

SOURCE = '1A3kr57Wfa8i2RMdPa9d__BFpUOVoB83vOsoKhBdyVHI'
NOW = datetime(2026, 12, 11, 14, 30, tzinfo=timezone.utc)


def snapshot():
    return {
        'schema_version': 1, 'captured_at': NOW.isoformat(),
        'sources': [{'id': SOURCE, 'title': 'Untrusted title', 'url': 'https://untrusted.invalid',
                     'tabs': [{'title': 'Main', 'sheet_id': 0}], 'state': 'ready',
                     'updated_at': NOW.isoformat()}],
        'sections': {
            'employees': {
                'state': 'ready', 'source_ids': [SOURCE], 'summary': 'Employee source snapshot',
                'columns': [{'key': 'name', 'label': 'Employee'}, {'key': 'status', 'label': 'Status'},
                            {'key': 'bank_account', 'label': 'Bank account'}],
                'rows': [{'id': 'row-2', 'source_id': SOURCE, 'source_tab': 'Main', 'source_row': 2,
                          'name': 'Example', 'status': 'Active', 'bank_account': 'private-bank',
                          'emergency_contact': 'private-contact', 'document_url': 'private-document',
                          'source_url': 'javascript:alert(1)'}],
                'metrics': [{'label': 'Source rows', 'value': 1, 'detail': 'Not unique people'}],
                'notices': [],
            },
            'compensation': {'state': 'unavailable', 'source_ids': [], 'rows': [],
                             'notices': ['No verified payroll source.']},
        },
    }


class PreviewSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'snapshot.json'

    def write(self, data):
        self.path.write_text(json.dumps(data), encoding='utf-8')

    def test_section_projection_removes_private_fields_and_untrusted_urls(self):
        self.write(snapshot())
        result = get_section(self.path, 'employees', now=NOW)
        self.assertEqual(result['state'], 'ready')
        self.assertEqual(result['mode'], 'snapshot')
        self.assertEqual(result['rows'][0]['name'], 'Example')
        self.assertEqual([c['key'] for c in result['columns']], ['name', 'status'])
        encoded = json.dumps(result)
        for secret in ['private-bank', 'private-contact', 'private-document', 'javascript:', 'untrusted.invalid']:
            self.assertNotIn(secret, encoded)
        self.assertEqual(result['sources'][0]['title'], SOURCE_ALLOWLIST[SOURCE])
        self.assertEqual(result['rows'][0]['source_url'], f'https://docs.google.com/spreadsheets/d/{SOURCE}/edit#gid=0&range=A2')
        self.assertNotIn('compensation', result)

    def test_missing_invalid_and_unknown_section_are_not_empty_success(self):
        self.assertEqual(get_section(self.path, 'employees')['state'], 'unavailable')
        self.path.write_text('not json', encoding='utf-8')
        self.assertEqual(get_section(self.path, 'employees')['state'], 'error')
        invalid = snapshot()
        invalid['captured_at'] = 'not a date'
        self.write(invalid)
        self.assertEqual(get_section(self.path, 'employees')['state'], 'error')
        with self.assertRaises(KeyError):
            get_section(self.path, '../../raw')

    def test_bad_provenance_is_rejected_without_leaking_content(self):
        data = snapshot()
        data['sections']['employees']['rows'].append({'name': 'untrusted-person', 'source_id': 'unapproved'})
        data['sources'].append({'id': 'unapproved', 'title': 'Unknown'})
        data['sections']['employees']['source_ids'].append('unapproved')
        self.write(data)
        result = get_section(self.path, 'employees', now=NOW)
        self.assertEqual(result['state'], 'partial')
        self.assertEqual(len(result['rows']), 1)
        self.assertNotIn('untrusted-person', json.dumps(result))

    def test_snapshot_age_and_failed_refresh_remain_visible(self):
        data = snapshot()
        self.write(data)
        self.assertFalse(get_section(self.path, 'employees', now=NOW)['stale'])
        self.assertTrue(get_section(self.path, 'employees', now=NOW + timedelta(days=2))['stale'])
        data['sources'][0].update(state='stale', error='Secret credential/provider details')
        self.write(data)
        result = get_section(self.path, 'employees', now=NOW)
        self.assertTrue(result['stale'])
        self.assertEqual(len(result['rows']), 1)
        self.assertNotIn('Secret credential', json.dumps(result))

    def test_successful_refresh_uses_section_source_time_not_initial_capture(self):
        data = snapshot()
        data['captured_at'] = (NOW - timedelta(days=3)).isoformat()
        data['sources'][0]['last_success_at'] = NOW.isoformat()
        data['sources'][0]['checked_at'] = NOW.isoformat()
        self.write(data)
        result = get_section(self.path, 'employees', now=NOW)
        self.assertFalse(result['stale'])
        self.assertEqual(result['as_of'], NOW.isoformat())
        self.assertEqual(result['checked_at'], NOW.isoformat())
        self.assertNotEqual(result['captured_at'], result['as_of'])

    def test_all_nine_sections_have_honest_unavailable_defaults(self):
        self.write(snapshot())
        for section in SECTIONS:
            result = get_section(self.path, section, now=NOW)
            self.assertEqual(result['section'], section)
            if section != 'employees':
                self.assertEqual(result['state'], 'unavailable')
                self.assertEqual(result['rows'], [])

    def test_document_links_only_allow_known_google_hosts(self):
        data = snapshot()
        data['sections']['documents'] = {
            'state': 'ready', 'source_ids': [SOURCE],
            'rows': [{'source_id': SOURCE, 'name': str(i), 'url': url} for i, url in enumerate([
                'https://drive.google.com/file/d/example/view',
                'https://drive.google.com.evil.invalid/file/d/example',
                'javascript:alert(1)', 'https://user:secret@docs.google.com/document/d/example',
                'https://docs.google.com:444/document/d/example',
            ])],
        }
        self.write(data)
        rows = get_section(self.path, 'documents', now=NOW)['rows']
        self.assertEqual(rows[0]['url'], 'https://drive.google.com/file/d/example/view')
        self.assertTrue(all(row['url'] is None for row in rows[1:]))

    def test_questionnaire_fields_are_typed_bounded_and_recruitment_only(self):
        data = snapshot()
        extras = [{'label': '=Question\x00', 'value': '=1+1', 'private': 'must-not-appear'},
                  {'label': 'x' * 200, 'value': 'y' * 3000}, {'label': {'bad': 'shape'}, 'value': 'secret'}]
        extras += [{'label': 'Other', 'value': 'Answer'} for _ in range(60)]
        data['sections']['employees']['rows'][0]['source_fields'] = extras
        data['sections']['recruitment'] = dict(data['sections']['employees'], rows=[dict(data['sections']['employees']['rows'][0])])
        self.write(data)
        employee = get_section(self.path, 'employees', now=NOW)
        self.assertNotIn('source_fields', employee['rows'][0])
        recruitment = get_section(self.path, 'recruitment', now=NOW)
        fields = recruitment['rows'][0]['source_fields']
        self.assertEqual(len(fields), 49)
        self.assertEqual(fields[0], {'label': '=Question', 'value': '=1+1'})
        self.assertEqual(len(fields[1]['label']), 160)
        self.assertEqual(len(fields[1]['value']), 2000)
        self.assertNotIn('must-not-appear', json.dumps(recruitment))
        book = load_workbook(io.BytesIO(export_section(recruitment)))
        answers = [c for row in book.active for c in row if isinstance(c.value, str) and c.value.startswith('=Question')]
        self.assertEqual(len(answers), 1)
        self.assertEqual(answers[0].data_type, 's')

    def test_long_questionnaires_export_without_excel_cell_truncation(self):
        data = snapshot()
        row = dict(data['sections']['employees']['rows'][0])
        row['source_fields'] = [{'label': f'Question {i}', 'value': '=' + ('x' * 1990) + str(i)} for i in range(50)]
        data['sections']['recruitment'] = dict(data['sections']['employees'], rows=[row])
        self.write(data)
        payload = get_section(self.path, 'recruitment', now=NOW)
        book = load_workbook(io.BytesIO(export_section(payload)))
        headings = [c for values in book.active for c in values if isinstance(c.value, str) and c.value.startswith('Ответы анкеты')]
        self.assertGreater(len(headings), 1)
        cells = [book.active.cell(c.row + 1, c.column) for c in headings]
        combined = ''.join(c.value or '' for c in cells)
        self.assertEqual(combined, '\n\n'.join(f"{f['label']}: {f['value']}" for f in row['source_fields']))
        self.assertTrue(all(c.data_type == 's' and len(c.value or '') <= 32000 for c in cells))

    def test_file_read_does_not_change_snapshot_and_size_is_bounded(self):
        self.write(snapshot())
        before = self.path.read_bytes()
        get_section(self.path, 'employees', now=NOW)
        self.assertEqual(self.path.read_bytes(), before)
        with patch('app.services.hr_preview.MAX_BYTES', 10):
            result = get_section(self.path, 'employees', now=NOW)
        self.assertEqual(result['state'], 'error')

    def test_malformed_nested_metadata_cannot_crash_or_leak_extra_fields(self):
        data = snapshot()
        data['sources'].append({'id': {'invalid': True}})
        data['sections']['employees']['rows'].append({'source_id': [], 'name': 'bad-row'})
        data['sections']['employees']['columns'].append({'key': ['name']})
        data['sections']['employees']['columns'][0]['type'] = {'bad': 'shape'}
        data['sections']['employees']['state'] = []
        self.write(data)
        result = get_section(self.path, 'employees', now=NOW)
        self.assertEqual(result['state'], 'partial')
        self.assertEqual(len(result['rows']), 1)
        self.assertNotIn('bad-row', json.dumps(result))

    def test_export_is_scoped_and_formula_injection_stays_text(self):
        data = snapshot()
        data['sections']['employees']['rows'][0]['name'] = '=HYPERLINK("https://example.invalid","Click")\x00'
        data['sections']['employees']['columns'][0]['label'] = '=1+1'
        self.write(data)
        payload = get_section(self.path, 'employees', now=NOW)
        book = load_workbook(io.BytesIO(export_section(payload)), data_only=False)
        values = [c for row in book.active for c in row if c.value is not None]
        formula_text = [c for c in values if isinstance(c.value, str) and c.value.startswith('=')]
        self.assertEqual(len(formula_text), 2)
        self.assertTrue(all(c.data_type == 's' for c in formula_text))
        self.assertNotIn('private-bank', str([c.value for c in values]))
        self.assertFalse(any(c.data_type == 'f' for c in values))
        with self.assertRaises(ValueError):
            export_section(get_section(self.path, 'compensation', now=NOW))


class PreviewApiTests(unittest.TestCase):
    def setUp(self):
        from fastapi import FastAPI
        from fastapi.testclient import TestClient
        from app.api.v1 import hr_preview as api
        from app.api.deps import get_current_user
        from app.services import page_access
        self.api = api
        self.access = page_access
        self.owner_id = uuid.uuid4()
        self.person = SimpleNamespace(id=self.owner_id, is_active=True, page_access=[], deleted_at=None)
        app = FastAPI()
        app.include_router(api.router, prefix='/api/v1')
        app.dependency_overrides[get_current_user] = lambda: self.person
        self.client = TestClient(app)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'snapshot.json'
        self.path.write_text(json.dumps(snapshot()), encoding='utf-8')
        for context in (
            patch.object(api.settings, 'HR_PREVIEW_SNAPSHOT_PATH', str(self.path)),
            patch.object(page_access.settings, 'ACCESS_MANAGER_USER_ID', self.owner_id),
            patch.object(page_access.settings, 'HR_PREVIEW_TEAM_ENABLED', False),
        ):
            context.start()
            self.addCleanup(context.stop)

    def test_owner_get_export_and_no_mutation_routes(self):
        response = self.client.get('/api/v1/hr-preview/employees')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['rows'][0]['name'], 'Example')
        self.assertIn('no-store', response.headers['cache-control'])
        exported = self.client.get('/api/v1/hr-preview/export/employees')
        self.assertEqual(exported.status_code, 200)
        self.assertIn('spreadsheetml', exported.headers['content-type'])
        self.assertEqual(self.client.get('/api/v1/hr-preview/export/compensation').status_code, 409)
        for method in ('post', 'patch', 'put', 'delete'):
            self.assertEqual(getattr(self.client, method)('/api/v1/hr-preview/employees').status_code, 405)

    def test_denied_section_never_opens_snapshot_and_future_grants_are_separate(self):
        self.person.id = uuid.uuid4()
        self.person.page_access = ['hr', 'hr_preview', 'hr_preview_employees']
        with patch.object(self.api, 'get_section') as reader:
            self.assertEqual(self.client.get('/api/v1/hr-preview/employees').status_code, 403)
            reader.assert_not_called()
        with patch.object(self.access.settings, 'HR_PREVIEW_TEAM_ENABLED', True):
            self.assertEqual(self.client.get('/api/v1/hr-preview/employees').status_code, 200)
            self.assertEqual(self.client.get('/api/v1/hr-preview/documents').status_code, 403)
            self.assertEqual(self.client.get('/api/v1/hr-preview/export/documents').status_code, 403)
            self.person.page_access = ['hr_preview_employees']
            self.assertEqual(self.client.get('/api/v1/hr-preview/employees').status_code, 403)


if __name__ == '__main__':
    unittest.main()
