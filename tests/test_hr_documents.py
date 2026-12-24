import sys
import uuid
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import IsolatedAsyncioTestCase
from unittest.mock import patch

from fastapi import HTTPException
from openpyxl import load_workbook
from starlette.requests import Request

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from app.services import hr_documents as docs, page_access
from app.services.recruitment_export import candidate_workbook, worksheet_url


class HRDocuments(IsolatedAsyncioTestCase):
    async def test_only_owner_can_import(self):
        u = SimpleNamespace(id=uuid.uuid4(), is_active=True, page_access=['hr_workspace','hr_preview_documents'])
        request = Request({'type':'http','method':'POST','path':'/api/v1/hr-preview/documents/index','headers':[]})
        with self.assertRaises(HTTPException) as error:
            await page_access.authorize_request(u, None, request)
        self.assertEqual(error.exception.status_code, 403)
        with patch.object(page_access.settings, 'ACCESS_MANAGER_USER_ID', u.id):
            await page_access.authorize_request(u, None, request)

    def test_private_references_use_folder_not_name(self):
        fid = 'abc1234567890-XYZ'
        folder = 'testFolder_123456789'
        base = 'https://drive.google.com/drive/folders/'
        data = {'rows': [{'employee_name':'Example','url':base+folder+'?usp=sharing'},
                         {'employee_name':'Example','url':base+folder+'another'}]}
        reader = uuid.uuid4()
        with TemporaryDirectory() as tmp, patch.object(docs, 'index_path', return_value=Path(tmp)/'index.json'), patch.object(docs,'get_section',return_value=data):
            with self.assertRaises(HTTPException):
                docs.save_index('', {folder+'other':[[fid,'CV']]}, reader)
            with self.assertRaises(HTTPException):
                docs.save_index('', {folder:[['https://example.com','CV']]}, reader)
            self.assertEqual(docs.save_index('',{folder:[[fid,'CV']]},reader),{'folders':1,'files':1})
            for uid, owner in [(reader, False), (uuid.uuid4(), True)]:
                rows = docs.attach_documents(data, uid, owner)['rows']
                self.assertEqual(rows[0]['drive_files'],[{'id':fid,'name':'CV'}])
                self.assertEqual(rows[1]['drive_files'],[])
            self.assertNotIn('drive_files', data['rows'][0])
            self.assertNotIn('drive_files', docs.attach_documents(data, uuid.uuid4(), False)['rows'][0])

    def test_excel_and_sources(self):
        url = 'https://docs.google.com/spreadsheets/d/1234567890abcdefghij/edit#gid=12'
        self.assertEqual(worksheet_url(url+'&range=A321'), url)
        self.assertIsNone(worksheet_url(url.replace('google.com','google.com.example.org')))
        item = SimpleNamespace(name='=1+1',created_at=datetime.now(timezone.utc),priority=False,
            status='new',answers={'Question':'=1+2'},email='',phone='+123',telegram_username='',
            location='',notes='Note',source=url)
        book = load_workbook(BytesIO(candidate_workbook('Role',[item],{'new':'Новый'})))
        self.assertEqual(book.active.max_row,2)
        self.assertEqual(book.active['D2'].value,'Новый')
        self.assertEqual(book.active['A2'].data_type,'s')
        self.assertEqual(book['Анкеты']['D2'].data_type,'s')

    def test_xlsx_handles_pdf_noncharacters_on_both_sheets(self):
        original = "Київ\ufffeSMM\uffff\x01\nRésumé\t📎\ud800"
        expected = "Київ SMM  \nRésumé\t📎 "
        item = SimpleNamespace(name='=1+1', created_at=datetime.now(timezone.utc), priority=False,
            status='new', answers={'Исходная анкета':original}, email='', phone='+123',
            telegram_username='', location='', notes=original, source='')
        book = load_workbook(BytesIO(candidate_workbook('SMM', [item], {})))
        self.assertEqual(book['Кандидаты']['K2'].value, expected)
        self.assertEqual(book['Анкеты']['D2'].value, expected)
        self.assertEqual(book['Анкеты']['A2'].data_type, 's')
        self.assertEqual(item.answers['Исходная анкета'], original)

    def test_wrapping_counts_words_on_same_line_as_well_as_hard_breaks(self):
        from app.services.hr_workbook import HRBook, lines, chunks
        paragraph = "Managed end-to-end campaigns for different markets. " * 15
        self.assertGreaterEqual(lines(paragraph, 80), 10)
        self.assertGreaterEqual(lines("Title\n" + paragraph, 80), 11)
        self.assertEqual(lines("a b c", 50), 1)
        text = ("Досвід роботи\n" + paragraph + "\n") * 5
        sections = list(chunks(text))
        self.assertEqual("".join(sections), text)
        self.assertTrue(all(lines(s, 88) <= 12 for s in sections))
        book = HRBook()
        sheet = book.table("Example", [("Notes", 80)])
        book.row(sheet, [paragraph], limit=3)
        self.assertEqual(sheet["A2"].value, "Читать")
        self.assertGreater(book.texts.row_dimensions[2].height, 100)

    def test_selection_does_not_write_omitted_fields_or_supplemental_sheets(self):
        item = SimpleNamespace(name='HiddenName', created_at=datetime.now(timezone.utc), priority=False,
            status='new', answers={'Исходная анкета':'HiddenResume','custom':'HiddenAnswer'}, email='HiddenEmail',
            phone='+123', telegram_username='', location='', notes='Note', source='HiddenSource', channel='work')
        def generate(keys):
            return load_workbook(BytesIO(candidate_workbook('SMM', [item], {}, columns=keys)))
        book = generate('phone,notes')
        self.assertEqual(book.sheetnames, ['Кандидаты'])
        self.assertEqual(list(book.active.values), [('Телефон','Заметки HR'),('+123','Note')])
        self.assertEqual(book.active.freeze_panes, 'A2')
        for key in ('', 'notes,unknown', 'name,source,'):
            with self.assertRaises(ValueError):
                generate(key)
        book = generate('original')
        self.assertEqual(list(book['Анкеты'].values)[1], ('Строка 2', 'Исходная анкета', 'HiddenResume'))
        self.assertNotIn('HiddenSource',str([list(s.values) for s in book]))

    def test_long_answers_and_notes_round_trip_without_truncation(self):
        text = ('🔥' * 16000 + '=literal\nКиїв') * 4
        item = SimpleNamespace(name='Кандидат', created_at=datetime.now(timezone.utc), priority=False,
            status='new', answers={'Исходная анкета':text, 'Ответ':0}, email='', phone='+123',
            telegram_username='', location='', notes=text, source='')
        book = load_workbook(BytesIO(candidate_workbook('SMM', [item], {})))
        self.assertEqual(book['Кандидаты'].max_row, 2)
        self.assertEqual(book['Анкеты']['D3'].value, '0')
        for ref in ('Кандидаты!K2', 'Анкеты!D2'):
            parts = [row[3] for row in book['Длинные тексты'].iter_rows(min_row=2) if row[1].hyperlink.location.replace("'", "") == ref]
            self.assertTrue(all(c.data_type == 's' for c in parts))
            self.assertEqual(''.join(c.value for c in parts), text)
