"""Economic replay, bounded spend and free-form evidence without a note template."""
import sys,json,tempfile
from pathlib import Path
from unittest import TestCase,IsolatedAsyncioTestCase
from unittest.mock import patch,AsyncMock
import httpx
sys.path[:0]=[str(Path(__file__).resolve().parents[1]/'apps/backend'),str(Path(__file__).parent)]
from app.core.config import settings
from app.services.sales import ai_usage as u, preestimates as p
from app.services.sales.number_words import normalize_number_words as normalize
from test_sales_preestimates import row

class WrittenNumbers(TestCase):
    def test_supported_number_phrases(self):
        cases={'seventeen point six':'17.6','one thousand two hundred':'1200','twelve hundred':'1200',
               'two hundred and fifty-five':'255','семнадцать целых шесть':'17.6',
               'двадцать одна тысяча двести':'21200','две тысячи пятьсот пятьдесят':'2550',
               'одна целая шесть сотых':'1.06','zero point zero five':'0.05',
               'минус пять':'-5','minus five':'-5','4 x 550':'4 x 550','twenty-five':'25',
               'Kitchen cabinets':'Kitchen cabinets','стоимость пятьсот':'стоимость 500',
               'two and a half LF':'2.5 LF','девять с половиной футов':'9.5 футов','полтора фута':'1.5 фута'}
        for source,expected in cases.items():self.assertEqual(normalize(source),expected,source)

    def test_inline_items_use_disjoint_original_fragments(self):
        first='кухня семнадцать целых шесть погонных футов по тысяча двести'
        second='две полки за шестьсот'
        a=row();a.update(source_quote=first,quantity='17.6',unit_price='1200',total_price=None)
        b=row();b.update(source_quote=second,name='Полки',quantity='2',unit='ea',unit_price=None,total_price='600')
        items,_=p.verified({'is_estimate':True,'rows':[a,b]},first+'; '+second,[])
        self.assertEqual([x['total'] for x in items],['21120.00','600.00'])
        self.assertEqual(items[0]['source'],first)
        for text,entries in [(first+'; стол 900; '+second,[a,b]),(first+'; '+second,[a,a,b]),(first,[a,b])]:
            with self.assertRaises(ValueError):p.verified({'is_estimate':True,'rows':entries},text,[])

    def test_only_verified_word_numbers_are_allowed_and_word_notes_queue(self):
        a=row();a.update(source_quote='Kitchen cabinets nine LF at five hundred fifty',quantity='9',unit_price='550',total_price=None)
        items,_=p.verified({'is_estimate':True,'rows':[a]},a['source_quote'],[])
        self.assertEqual(items[0]['total'],'4950.00')
        a['unit_price']='650'
        with self.assertRaises(ValueError):p.verified({'is_estimate':True,'rows':[a]},a['source_quote'],[])
        self.assertTrue(p.candidate('notes',{'body':'Kitchen cabinets nine LF at five hundred fifty'}))
        self.assertFalse(p.candidate('messages',{'messageType':'TYPE_SMS','body':'Kitchen nine LF'}))

    def test_sentence_punctuation_does_not_change_numeric_evidence(self):
        text='Cabinets nine LF at five hundred fifty.'
        a=row();a.update(source_quote=text,quantity='9',unit_price='550',total_price=None)
        rows,_=p.verified({'is_estimate':True,'rows':[a]},text,[])
        self.assertEqual(rows[0]['total'],'4950.00')

class EconomicalAI(IsolatedAsyncioTestCase):
    def setUp(self):
        directory=tempfile.TemporaryDirectory();self.addCleanup(directory.cleanup)
        patcher=patch.object(settings,'STORAGE_PATH',directory.name);patcher.start();self.addCleanup(patcher.stop)
        patcher=patch.object(settings,'SALES_PREESTIMATE_DAILY_TOKEN_LIMIT',50000);patcher.start();self.addCleanup(patcher.stop)

    async def test_verified_extract_replay_never_calls_ai(self):
        text='Kitchen cabinets - 17,6 Lin x 1200 = 21120'
        data=row();data['source_quote']=text
        response=httpx.Response(200,json={'usage':{'total_tokens':100},'choices':[{'finish_reason':'stop','message':{'content':json.dumps({'is_estimate':True,'rows':[data]})}}]})
        with patch.object(httpx.AsyncClient,'post',AsyncMock(return_value=response)) as send:
            first=await p.extract(text);second=await p.extract(text)
        self.assertEqual(first,second);self.assertEqual(send.await_count,1)
        self.assertEqual(u.usage_status()['tokens'],100);self.assertEqual(u.usage_status()['cache_hits'],1)

    async def test_invalid_extraction_is_not_cached(self):
        response=httpx.Response(200,json={'usage':{'total_tokens':100},'choices':[{'finish_reason':'length','message':{'content':'{}'}}]})
        with patch.object(httpx.AsyncClient,'post',AsyncMock(return_value=response)) as send:
            for _ in range(2):
                with self.assertRaises(ValueError):await p.extract('Kitchen cabinets 1200')
        self.assertEqual(send.await_count,2)
        self.assertEqual(len(list(u.root().glob('*.json'))),0)

    async def test_budget_prevents_request_and_rate_limit_does_not_spend_tokens(self):
        client=AsyncMock();client.post.return_value=httpx.Response(429,json={})
        payload={'model':'test','max_completion_tokens':100,'messages':[{'content':'Hello'}]}
        await u.completion(client,payload)
        self.assertEqual(u.usage_status()['tokens'],0)
        self.assertEqual(u.usage_status()['reserved'],0)
        with patch.object(settings,'SALES_PREESTIMATE_DAILY_TOKEN_LIMIT',1):
            with self.assertRaises(u.BudgetReached):await u.completion(client,payload)
        self.assertEqual(client.post.await_count,1)

    async def test_timeout_is_accounted_conservatively(self):
        client=AsyncMock();client.post.side_effect=httpx.ReadTimeout('test')
        payload={'max_completion_tokens':100,'messages':[{'content':'Hello'}]}
        with self.assertRaises(httpx.ReadTimeout):await u.completion(client,payload)
        self.assertEqual(u.usage_status()['tokens'],u.reserve_tokens(payload))
        self.assertEqual(u.usage_status()['reserved'],0)

    def test_cache_key_includes_model_and_content(self):
        self.assertNotEqual(u.cache_key('extract',['one','text']),u.cache_key('extract',['two','text']))
        self.assertNotEqual(u.cache_key('extract',['one','text']),u.cache_key('extract',['one','new text']))
