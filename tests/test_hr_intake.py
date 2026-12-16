import base64
import os
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from zipfile import ZipFile

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'apps/backend'))
os.environ.setdefault('DATABASE_URL','postgresql+asyncpg://unused:unused@127.0.0.1/unused')
os.environ.setdefault('SECRET_KEY','local-test')
from app.services import hr_pm, hr_inbox, hr_resume, resume_extract


class IntakeTest(unittest.TestCase):
    def test_pm(self):
        rows = [['дата','источник','Столбец 2','Столбец 3','Столбец 4','статус'],
                ['01.02.2026','джини','Test Person','+380 00 000 00 00','@test_test','Ответ'],
                ['02.02.2026','ворк',None,None,'qa@example.org'],[]]
        a,b = hr_pm.parse_pm(rows)
        self.assertEqual((a['channel'],a['telegram_username'],b['channel'],b['email']),
                         ('djinni','test_test','work','qa@example.org'))
        self.assertTrue(a['source'].endswith('gid=1370646579&range=A2'))
        self.assertIn('Без имени',b['name'])
        rows[1][-1]='Новый статус'
        self.assertEqual(a['fingerprint'],hr_pm.parse_pm(rows)[0]['fingerprint'])
        with self.assertRaises(ValueError):
            hr_pm.parse_pm([['Дата','Телефон']])

    def test_contact_update_and_shifted_pm_rows(self):
        header=['дата','источник','Столбец 2','Столбец 3','Столбец 4','статус']
        old=['01.02.2026','джини','Test Person','+380 00 000 00 00','@test_test','Ответ']
        a=hr_pm.parse_pm([header,old])[0]
        records=[(a['fingerprint'],a['name'],a['answers'],a['source'])]
        new=old[:4]+['@updated']
        self.assertEqual(hr_pm.compare(hr_pm.parse_pm([header,new]),records),([], [2]))
        additions,kept=hr_pm.compare(hr_pm.parse_pm([header,new,old]),records)
        self.assertEqual(len(additions),1)
        self.assertEqual(kept,[])

    def test_message_identity_and_thread(self):
        when=datetime.now(timezone.utc)
        def msg(sender,ref):
            return {'internalDate':int(when.timestamp()*1000)+5000,'threadId':'t',
                    'payload':{'headers':[{'name':'From','value':sender},{'name':'In-Reply-To','value':ref}]}}
        def out(cid,mid):
            return SimpleNamespace(candidate_id=cid,message_id=mid,thread_id='t',created_at=when,
                                   recipient='person@example.org',subject='Review')
        deliveries = [out(1,'<a>'),out(2,'<b>')]
        self.assertEqual(hr_inbox.match(msg('person@example.org','<b>'),deliveries),2)
        self.assertIsNone(hr_inbox.match(msg('other@example.org','<b>'),deliveries))
        self.assertIsNone(hr_inbox.match(msg('person@example.org','<a> <b>'),deliveries))
        self.assertIsNone(hr_inbox.match(msg('person@example.org',''),deliveries))
        legacy=msg('hr@wallpanels.com','')
        legacy['labelIds']=['SENT']
        legacy['payload']['headers'] += [{'name':k,'value':v} for k,v in
            [('To','person@example.org'),('Message-ID','<old>'),('Subject','Review')]]
        self.assertEqual(hr_inbox.match(msg('person@example.org','<old>'),[out(5,None)],[legacy]),5)
        self.assertIsNone(hr_inbox.match(msg('person@example.org','<old>'),[out(5,None),out(6,None)],[legacy]))

    def test_mail_mime(self):
        html = b'<script>hidden()</script><div>Hi!</div><img src="https://example.org">'
        text,files=hr_inbox.parse_parts({'parts':[{'mimeType':'text/html',
            'body':{'data':base64.urlsafe_b64encode(html).decode()}},
            {'filename':'../cv.pdf','body':{'attachmentId':'a','size':20}}]})
        self.assertEqual(text,'Hi!')
        self.assertEqual(files,[{'name':'.._cv.pdf','size':20,'key':'a'}])

    def test_work_dates_not_a_guessed_total(self):
        facts = hr_resume.extract_fields("Досвід роботи\nАрхітектор\nз 08.2024 по нині (1 рік)\n"
            "Координатор\nз 01.2022 по 01.2024\nОсвіта\nз 01.2015 по 01.2021")
        self.assertEqual(facts['Years of experience'],'Архітектор · 08.2024–нині; Координатор · 01.2022–01.2024')
        self.assertNotIn('Years of experience',hr_resume.extract_fields('Освіта\nз 01.2020 по 03.2024'))

    def test_cv(self):
        from reportlab.pdfgen.canvas import Canvas
        with TemporaryDirectory() as directory:
            path = Path(directory)/'cv'
            with ZipFile(path,'w') as doc:
                doc.writestr('word/document.xml','<doc><p><t>Figma</t></p></doc>')
            self.assertEqual(resume_extract.extract(path,'.docx'),'Figma')
            pdf = Canvas(str(path))
            pdf.drawString(10,100,'Architect')
            pdf.save()
            self.assertIn('Architect',resume_extract.extract(path,'.pdf'))
        result=hr_resume.clean('Test Person qa@example.org\nArchitect +380 11 123 4567\n'+ 'Revit '*2400,'Test Person')
        self.assertLessEqual(len(result),6200)
        self.assertNotRegex(result,r'Person|@|380')
