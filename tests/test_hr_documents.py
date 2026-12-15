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
