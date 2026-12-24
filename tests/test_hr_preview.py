"""Private HR snapshot boundaries and exports; no source or database access."""
import io
import json
import os
import sys
import tempfile
import unittest
import uuid
from concurrent.futures import ThreadPoolExecutor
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

    def test_parallel_sections_parse_once_but_never_share_projected_objects(self):
        data = snapshot()
        data['versions'] = {'employees': 'v1'}
        self.write(data)
        with patch('app.services.hr_preview.json.loads', wraps=json.loads) as decode:
            with ThreadPoolExecutor(max_workers=6) as workers:
                results = list(workers.map(lambda _: get_section(self.path, 'employees', now=NOW), range(12)))
            self.assertEqual(decode.call_count, 1)
            results[0]['rows'][0]['name'] = 'changed'
            results[0]['sources'][0]['tabs'].clear()
            results[0]['columns'].clear()
            results[0]['metrics'][0]['value'] = -1
            self.assertEqual(get_section(str(self.path), 'employees', now=NOW), results[1])
            self.assertEqual(results[1]['version'], 'v1')
            self.assertEqual(get_section(self.path, 'compensation', now=NOW)['rows'], [])
            self.assertTrue(get_section(self.path, 'employees', now=NOW + timedelta(days=2))['stale'])
            self.assertEqual(decode.call_count, 1)

    def test_atomic_replacement_invalidates_same_size_and_mtime_and_rejects_bad_reads(self):
        data = snapshot()
        self.write(data)
        self.assertEqual(get_section(self.path, 'employees', now=NOW)['rows'][0]['name'], 'Example')
        original = self.path.stat()
        replacement = self.path.with_suffix('.tmp')
        data['sections']['employees']['rows'][0]['name'] = 'Updated'
        replacement.write_text(json.dumps(data), encoding='utf-8')
        os.utime(replacement, ns=(original.st_atime_ns, original.st_mtime_ns))
        self.assertEqual(replacement.stat().st_size, original.st_size)
        os.replace(replacement, self.path)
        self.assertEqual(get_section(self.path, 'employees', now=NOW)['rows'][0]['name'], 'Updated')
        self.path.write_text('invalid', encoding='utf-8')
        self.assertEqual(get_section(self.path, 'employees', now=NOW)['state'], 'error')
        self.write(snapshot())
        self.assertEqual(get_section(self.path, 'employees', now=NOW)['rows'][0]['name'], 'Example')
        self.path.unlink()
        self.assertEqual(get_section(self.path, 'employees', now=NOW)['state'], 'unavailable')

    def test_only_latest_file_is_retained_and_invalid_version_metadata_never_leaks(self):
        data = snapshot()
        data['versions'] = {'employees': {'untrusted': 'secret'}}
        self.write(data)
        other = self.path.with_name('other.json')
        other.write_text(json.dumps(snapshot()), encoding='utf-8')
        with patch('app.services.hr_preview.json.loads', wraps=json.loads) as decode:
            for path in (self.path, other, self.path):
                self.assertIsNone(get_section(path, 'employees', now=NOW)['version'])
            self.assertEqual(decode.call_count, 3)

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
        answers = [c for sheet in book for row in sheet for c in row if isinstance(c.value, str) and c.value.startswith('=Question')]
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
        self.assertEqual(len(headings), 1)
        pointer = book.active.cell(headings[0].row + 1, headings[0].column)
        self.assertIn("Длинные тексты", pointer.hyperlink.location)
        cells = [r[3] for r in book["Длинные тексты"].iter_rows(min_row=2)
                 if r[1].hyperlink.location.replace("'", "") == f"{book.active.title}!{pointer.coordinate}"]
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

    def test_only_authorized_roster_includes_prepared_portraits(self):
        photos = {'2': {'handle': 'example', 'image': 'data:image/jpeg;base64,AA=='}}
        with patch.object(self.api.hr_avatars, 'cached_portraits', return_value=photos) as read, \
                patch.object(self.api.hr_avatars, 'cached_missing', return_value=['3']):
            result = self.client.get('/api/v1/hr-preview/employees')
            self.assertEqual(result.json()['portraits'], photos)
            self.assertEqual(result.json()['missing_portraits'], ['3'])
            self.assertIn('no-store', result.headers['cache-control'])
            self.assertNotIn('portraits', self.client.get('/api/v1/hr-preview/overview').json())
            self.person.id = uuid.uuid4()
            self.person.page_access = ['hr_workspace', 'hr_preview_employees']
            with patch.object(self.access.settings, 'HR_PREVIEW_TEAM_ENABLED', True):
                team = self.client.get('/api/v1/hr-preview/employees')
                self.assertEqual(team.status_code, 200)
                self.assertEqual(team.json()['portraits'], photos)
                self.assertEqual(team.json()['missing_portraits'], ['3'])
            self.assertEqual(read.call_count,2)

    def test_overview_does_not_expose_ungranted_sections(self):
        from app.services.hr_preview_sources import EMPLOYEES_ID, VACATIONS_ID
        preview = dict(section="overview",
                       sources=[dict(id=key) for key in [EMPLOYEES_ID, VACATIONS_ID, "recruitment"]],
                       rows=[dict(kind="department", count=2, source_id=EMPLOYEES_ID, source_url="private"),
                             dict(kind="absence", source_id=VACATIONS_ID, name="private"),
                             dict(kind="vacancy", source_id="recruitment", name="private")],
                       metrics=[dict(label="Записи отсутствий"),dict(label="Записи подбора")])
        overview = self.api.restrict_overview(preview, set())
        self.assertNotIn("private",str(overview))
        self.assertEqual(overview["sources"],[])
        self.assertEqual(len(overview["rows"]),1)
        self.assertEqual(overview["metrics"],[])
        leave = self.api.restrict_overview(preview, {"leave"})
        self.assertEqual(leave["sources"],[dict(id=VACATIONS_ID)])
        self.assertEqual([row["kind"] for row in leave["rows"]],["department","absence"])

    def test_owner_get_export_and_no_mutation_routes(self):
        response = self.client.get('/api/v1/hr-preview/employees')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['rows'][0]['name'], 'Example')
        self.assertIn('no-store', response.headers['cache-control'])
        exported = self.client.get('/api/v1/hr-preview/export/employees')
        self.assertEqual(exported.status_code, 200)
        self.assertIn('spreadsheetml', exported.headers['content-type'])
        self.assertEqual(self.client.get('/api/v1/hr-preview/export/compensation').status_code, 403)
        for method in ('post', 'patch', 'put', 'delete'):
            self.assertEqual(getattr(self.client, method)('/api/v1/hr-preview/employees').status_code, 405)

    def test_denied_section_never_opens_snapshot_and_future_grants_are_separate(self):
        self.person.id = uuid.uuid4()
        self.person.page_access = ['hr', 'hr_preview', 'hr_preview_employees']
        with patch.object(self.api, 'project_section') as reader:
            self.assertEqual(self.client.get('/api/v1/hr-preview/employees').status_code, 403)
            reader.assert_not_called()
        self.person.page_access = ['hr_workspace', 'hr_preview_employees']
        with patch.object(self.access.settings, 'HR_PREVIEW_TEAM_ENABLED', False):
            self.assertEqual(self.client.get('/api/v1/hr-preview/employees').status_code, 200)
            self.assertEqual(self.client.get('/api/v1/hr-preview/documents').status_code, 403)
            self.assertEqual(self.client.get('/api/v1/hr-preview/export/documents').status_code, 403)
            self.person.page_access = ['hr_preview_employees']
            self.assertEqual(self.client.get('/api/v1/hr-preview/employees').status_code, 403)


if __name__ == '__main__':
    unittest.main()
