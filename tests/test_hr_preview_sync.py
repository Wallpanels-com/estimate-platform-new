"""Collector safety and heterogeneous-sheet regression checks; no personal data."""
import importlib.util
import io
from datetime import datetime, time
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

MODULE = Path(__file__).resolve().parents[1] / 'scripts/hr_preview_sync.py'
spec = importlib.util.spec_from_file_location('hr_preview_sync', MODULE)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


class SyncTests(unittest.TestCase):
    def source(self, ident=None, values=None):
        return {'id':ident or next(i for i in sync.SOURCE_ALLOWLIST if i not in {sync.EMPLOYEES_ID,sync.VACATIONS_ID,sync.ARCHIVE_ID,sync.VACANCIES_ID}),
                'title':'Fixture','last_success_at':'2026-01-01T00:00:00+00:00','state':'ready',
                'tabs':[{'title':'Data','sheet_id':0,'read':True,'values':values or []}]}

    def snapshot(self, source):
        return sync.build_snapshot({'captured_at':'2026-01-01T00:00:00+00:00','sources':[source]})

    def test_repeated_header_changes_mapping_and_does_not_invent_stage(self):
        source = self.source(values=[['full_name','phone_number','lead_status'],['Candidate A','11111111','CREATED'],
                                   ['email','full_name','phone_number'],['a@example.test','Candidate B','22222222']])
        rows = self.snapshot(source)['sections']['recruitment']['rows']
        self.assertEqual(len(rows),2)
        self.assertEqual(rows[1]['name'],'Candidate B')
        self.assertEqual(rows[1]['email'],'a@example.test')
        self.assertTrue(all(row['stage']=='' for row in rows))
        self.assertEqual(rows[0]['raw_status'],'CREATED')

    def test_placeholder_columns_and_formula_rows_are_not_candidates(self):
        source = self.source(values=[['Столбец 1','Столбец 2'],['Candidate','11111111']])
        self.assertEqual(self.snapshot(source)['sections']['recruitment']['rows'],[])
        source['tabs'][0]['values'] = [['Имя','Телефон'],['FALSE','11111111'],['12345','22222222']]
        self.assertEqual(self.snapshot(source)['sections']['recruitment']['rows'],[])

    def test_error_preserves_last_good_and_timestamp(self):
        source = self.source(values=[['Имя','Телефон'],['Candidate','11111111']])
        raw = {'captured_at':'2026-01-01T00:00:00+00:00','sources':[source]}
        with patch.object(sync,'fetch_source',side_effect=ValueError('not_xlsx')):
            result = sync.refresh(raw)
        self.assertEqual(result['sources'][0]['tabs'],source['tabs'])
        self.assertEqual(result['sources'][0]['last_success_at'],source['last_success_at'])
        self.assertEqual(result['sources'][0]['state'],'stale')
        self.assertEqual(result['captured_at'],raw['captured_at'])

    def test_payment_and_birth_data_do_not_leave_employee_projection(self):
        source = self.source(sync.EMPLOYEES_ID, [['ФИО'],['Employee','Active','','','Role','11111111','Team','','','', 'PayPal: payments@example.test','2000-01-01','https://drive.google.com/drive/folders/example']])
        source['tabs'][0]['title']='Main'
        sections = self.snapshot(source)['sections']
        employee = sections['employees']['rows'][0]
        self.assertEqual(employee['email'],'')
        self.assertNotIn('birth_date',employee)
        self.assertNotIn('url',employee)
        self.assertEqual(len(sections['documents']['rows']),1)

    def test_atomic_failure_does_not_replace_good_file(self):
        with tempfile.TemporaryDirectory() as directory:
            path=Path(directory)/'snapshot.json'
            sync.atomic_json(path,{'good':True})
            with self.assertRaises(TypeError):
                sync.atomic_json(path,{'bad':object()})
            self.assertEqual(path.read_text(),'{"good":true}')
            self.assertEqual(path.stat().st_mode & 0o777,0o600)

    def test_export_preserves_dates_time_and_hyperlinks(self):
        from openpyxl import Workbook
        book=Workbook()
        sheet=book.active
        sheet.title='Data'
        sheet.append(['Name','Date','Time','Document'])
        sheet.append(['Candidate',datetime(2026,12,11),time(9,30),'Document'])
        sheet['D2'].hyperlink='https://drive.google.com/drive/folders/example'
        stream=io.BytesIO()
        book.save(stream)
        with patch.object(sync,'request',return_value=stream.getvalue()):
            result=sync.fetch_source(self.source())
        tab=result['tabs'][0]
        self.assertEqual(tab['values'][1][1:3],['2026-12-11','09:30:00'])
        self.assertEqual(tab['links']['2:4'],'https://drive.google.com/drive/folders/example')
        self.assertEqual(result['mode'],'public_export_readonly')

    def test_changed_tab_manifest_is_not_silently_mapped(self):
        from openpyxl import Workbook
        book=Workbook()
        book.active.title='New unexpected title'
        stream=io.BytesIO()
        book.save(stream)
        with patch.object(sync,'request',return_value=stream.getvalue()):
            with self.assertRaisesRegex(ValueError,'tab_manifest_changed'):
                sync.fetch_source(self.source())

    def test_header_only_export_preserves_existing_rows(self):
        from openpyxl import Workbook
        source = self.source(values=[['Name', 'Phone'], ['Test', '11111111']])
        book = Workbook()
        book.active.title = 'Data'
        book.active.append(['Name', 'Phone'])
        stream = io.BytesIO()
        book.save(stream)
        with patch.object(sync, 'request', return_value=stream.getvalue()):
            saved = sync.refresh({'sources': [source]})['sources'][0]
        self.assertEqual(saved['error'], 'empty_export')
        self.assertEqual(saved['tabs'], source['tabs'])
        self.assertEqual(saved['last_success_at'], source['last_success_at'])

    def test_private_reader_keeps_its_timestamp_until_handled_by_authenticated_worker(self):
        source = self.source()
        source.update(mode='connector_readonly', last_success_at=sync.now())
        with patch.object(sync, 'fetch_source', return_value=source) as fetch:
            self.assertEqual(sync.refresh({'sources': [source]})['sources'][0], source)
            fetch.assert_not_called()
            sync.refresh({'sources': [source]}, 'test-token')
            fetch.assert_called_once_with(source, 'test-token')

    def test_slow_recruitment_does_not_block_leave_or_overwrite_its_result(self):
        from threading import Event, Thread
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            candidate = self.source()
            raw = {'captured_at': sync.now(), 'sources': [self.source(sync.VACATIONS_ID), candidate]}
            sync.atomic_json(folder / 'raw.json', raw)
            started, release, stop = Event(), Event(), Event()
            def fetch(source, token):
                if source['id'] == candidate['id']:
                    started.set()
                    release.wait(10)
                return {**source, 'last_success_at': raw['captured_at']}
            with patch.object(sync, 'fetch_source', side_effect=fetch), patch.dict(sync.os.environ, {'HR_PREVIEW_GOOGLE_SERVICE_ACCOUNT_FILE': ''}):
                runner = Thread(target=sync.watch, args=(folder, 300), kwargs={'stop':stop})
                runner.start()
                try:
                    self.assertTrue(started.wait(3))
                    for _ in range(100):
                        if (folder / 'leave.checked').exists():
                            break
                        sync.time.sleep(0.03)
                    self.assertTrue((folder / 'leave.checked').exists())
                    self.assertTrue((folder / 'recruitment.pending').exists())
                    self.assertTrue((folder / 'health.json').exists())
                finally:
                    stop.set()
                    release.set()
                    runner.join(5)
                self.assertFalse(runner.is_alive())
                self.assertTrue((folder / 'recruitment.checked').exists())
                merged = sync.json.loads((folder / 'raw.json').read_text())
                self.assertEqual([s['last_success_at'] for s in merged['sources']], [raw['captured_at']] * 2)

    def test_interactive_reads_prioritize_operational_sources_and_rotate_only_accessible_books(self):
        sources = [self.source(ident) for ident in sync.SOURCE_ALLOWLIST]
        sources[0].update(error='http_401', state='stale')
        sources[1].update(mode='connector_readonly')
        sources[2].update(checked_at=sync.now())
        raw = {'sources': sources}
        self.assertEqual(sync.select_sources(raw, {'leave'}), [sync.VACATIONS_ID])
        self.assertEqual(sync.select_sources(raw, {'employees'}), [sync.EMPLOYEES_ID])
        selected = sync.select_sources(raw, {'leave', 'employees', 'recruitment'})
        self.assertEqual(set(selected[:2]), {sync.EMPLOYEES_ID, sync.VACATIONS_ID})
        self.assertEqual(len(selected), 6)
        self.assertTrue(set(selected).isdisjoint(s['id'] for s in sources[:3]))
        with patch.object(sync, 'fetch_source', side_effect=lambda source, token: {**source, 'checked_at':sync.now()}) as fetch:
            updated = sync.refresh(raw, selected=selected)
        self.assertEqual(fetch.call_count, len(selected))
        self.assertTrue(set(sync.select_sources(updated, {'recruitment'})).isdisjoint(selected))
        self.assertEqual([s['id'] for s in updated['sources']], [s['id'] for s in sources])

    def test_source_answers_keep_questions_but_not_meta_identifiers(self):
        header=['id','created_time','ad_id','ad_name','adset_id','adset_name','campaign_id','campaign_name','form_id','form_name','is_organic','platform','Опыт работы?','full_name','phone_number','Столбец 1']
        row=['id-1','2026-01-01','a','b','c','d','e','f','g','h',False,'fb','5 лет','Candidate','11111111','Обсудить график']
        source=self.source(values=[header,row])
        fields=self.snapshot(source)['sections']['recruitment']['rows'][0]['source_fields']
        self.assertEqual(fields,[{'label':'Опыт работы?','value':'5 лет'}, {'label':'Дополнительная заметка · колонка P','value':'Обсудить график'}])

    def test_overview_aggregates_active_departments_and_source_records(self):
        people=self.source(sync.EMPLOYEES_ID,[['ФИО'],['Employee A','Active','','','','','Sales'],
                       ['Employee B','Active','','','','','Sales'],['Employee C','Paused','','','','','Sales']])
        people['tabs'][0]['title']='Main'
        candidates=self.source(values=[['Имя','Телефон'],['Candidate','11111111'],['Candidate','11111111']])
        raw={'captured_at':'2026-01-01T00:00:00+00:00','sources':[people,candidates]}
        rows=sync.build_snapshot(raw)['sections']['overview']['rows']
        department=next(r for r in rows if r['kind']=='department')
        vacancy=next(r for r in rows if r['kind']=='vacancy')
        self.assertEqual(department['count'],2)
        self.assertEqual(vacancy['count'],2)
        self.assertIn('не уникальные',vacancy['detail'])


if __name__ == '__main__':
    unittest.main()
