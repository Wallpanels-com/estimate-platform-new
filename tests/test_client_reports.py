import io
from datetime import date
from decimal import Decimal
from types import SimpleNamespace as O
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch
from openpyxl import load_workbook
from fastapi import HTTPException
from test_page_access import user, request
from app.services import page_access as access
from app.services.sales.client_reports import build_report, filter_report, validate_sources
from app.services.sales.report_excel import export_report

LOCATION = 'wallpanels'
HEADER = ['Date','ID','Client','Sum','What for','1st Line Sales','2nd Line Sales','Partners']
def opp(name='Jane Smith', cid='contact', ident='opp', stage='lead'):
    return {'id':ident,'name':name,'contactId':cid,'locationId':LOCATION,'pipelineId':'pipeline','pipelineStageId':stage,'assignedTo':'user','status':'open'}
def report(rows, opportunities=None, evidence=None, sales=None):
    sheets={'Payments':[HEADER,*rows]}
    if sales:sheets['Sales']=sales
    return build_report(sheets, opportunities if opportunities is not None else [opp()], [{'id':'user','name':'Owner'}], evidence or {},LOCATION,
        'https://docs.google.com/spreadsheets/d/test/edit','2026-12-08T00:00:00Z',
        [{'id':'pipeline','name':'PIPELINE','stages':[{'id':'lead','name':'NEW LEAD'}]}])
def selected(r, **kw):return filter_report(r,'2026-01-01','2026-11-30',**kw)


class ClientReports(TestCase):
    def test_default_end_tracks_the_current_new_york_date(self):
        from datetime import datetime, timezone
        from app.api.v1.client_reports import selection
        with patch('app.api.v1.client_reports.utc_now', return_value=datetime(2027, 1, 1, 3, tzinfo=timezone.utc)):
            self.assertEqual(selection()['to_date'], '2026-12-31')
            self.assertEqual(selection(to_date=date(2026, 11, 30))['to_date'], '2026-11-30')

    def test_receipts_not_contracts_and_first_payment_uses_full_history(self):
        d=report([['2025-12-10',12,'Jane Smith',5000,'deposit','Ann'],['2026-01-01',12,'Jane Smith',1000,'design','Ann'],
                  ['2026-11-30',12,'Jane Smith',500,'design','Bob'],['2026-12-01',12,'Jane Smith',10000,'final payment','Bob']])
        result=selected(d);row=result['rows'][0]
        self.assertEqual(result['totals']['design'],Decimal('1500.00'))
        self.assertEqual(len(row['payments']),2)
        self.assertEqual(row['first_project_payment']['date'],'2025-12-10')
        self.assertEqual(row['contracts'],[])
        self.assertIn('contract_unconfirmed',row['issues'])
        self.assertIn('stage_review',row['issues']) # Does not disappear because CRM stage is wrong.
        self.assertEqual(row['opportunities'][0]['stage'],'NEW LEAD')

    def test_multiple_opportunities_never_multiply_money(self):
        d=report([['2026-02-02',1,'Jane Smith',1000,'design']], [opp(ident='a'),opp(ident='b')])
        self.assertEqual(selected(d)['totals']['design'],1000)
        self.assertEqual(len(selected(d)['rows'][0]['opportunities']),2)
        ambiguous=report([['2026-02-02',1,'Jane Smith',1000,'design']], [opp(ident='a'),opp(cid='other',ident='b')])
        self.assertEqual(selected(ambiguous)['rows'],[])
        row=selected(ambiguous,brand='unconfirmed')['rows'][0]
        self.assertIn('ambiguous_contact',row['issues']);self.assertEqual(row['opportunities'],[])

    def test_verona_is_excluded_even_from_all_and_missing_name_stays_reviewable(self):
        d=report([['2026-02-02',1,'Jane Smith',1000,'design'],['2026-02-02','','',2000,'design']],
                 [opp(name='((VERONA)) Jane Smith')])
        r=selected(d,brand='all')
        self.assertEqual(len(r['rows']),1);self.assertEqual(r['totals']['design'],2000)
        self.assertIn('missing_client',r['rows'][0]['issues'])

    def test_signed_contract_and_sales_are_separate_and_dates_filter_independently(self):
        sh=['Project_ID','Project_Name','','','','','Adress','','Total_Cost']+['']*7+['Date when we got the deposit']
        sr=[1,'Jane Smith','','','','','Address','',12000]+['']*7+['2026-04-01']
        d=report([['2026-04-01',1,'Jane Smith',1200,'deposit']],sales=[sh,sr],evidence={'1':{'contracts':[{'date':'2026-03-30','amount':11000,'url':'https://example.com/signed'}]}})
        row=selected(d)['rows'][0]
        self.assertEqual(row['sales'][0]['amount'],12000)
        self.assertEqual(row['contracts'][0]['amount'],11000)
        self.assertNotEqual(row['contracts'][0]['date'],row['first_project_payment']['date'])
        march=filter_report(d,'2026-03-01','2026-03-31')
        self.assertEqual(march['totals']['contracts'],11000)
        self.assertEqual(march['rows'][0]['payments'],[])

    def test_filters_and_export_all_rows_links_and_formula_safety(self):
        d=report([['2026-01-10',i,'Jane Smith',10.10,'design','Ann'] for i in range(80)])
        result=selected(d,person='Ann',kind='design');result['source_name']='Payments'
        self.assertEqual(result['totals']['design'],808)
        self.assertEqual(selected(d,person='Unknown')['rows'],[])
        result['rows'][0]['client']='=HYPERLINK("https://bad.example")'
        wb=load_workbook(io.BytesIO(export_report(result)),data_only=False)
        self.assertEqual(wb['Клиенты']['B6'].data_type,'s')
        self.assertEqual(wb['Клиенты'].tables['Clients'].ref,'B5:X85')
        self.assertEqual(wb['Клиенты']['R6'].hyperlink.target,'https://docs.google.com/spreadsheets/d/test/edit#gid=1086902098&range=A2:J2')
        self.assertAlmostEqual(sum(wb['Платежи'].cell(r,5).value for r in range(6,86)),808)

    def test_wrong_headers_and_range_rejected_no_stage_filter(self):
        with self.assertRaises(ValueError):validate_sources({'Payments':[['wrong']]})
        with self.assertRaises(ValueError):filter_report(report([]),'2026-12-01','2026-01-01')
        d=report([['2026-01-10',1,'Jane Smith',1000,'design/project confirmation']])
        r=selected(d)
        self.assertEqual(r['totals']['design'],0)
        self.assertIn('payment_purpose_unclear',r['rows'][0]['issues'])

    def test_missing_design_amount_is_exported_as_missing_not_zero(self):
        result=selected(report([['2026-01-10',1,'Jane Smith',None,'design']]))
        wb=load_workbook(io.BytesIO(export_report(result)))
        self.assertEqual(wb['Клиенты']['E6'].value,'Не указана')
        self.assertIsNone(wb['Платежи']['E6'].value)
        self.assertIn('missing_amount',result['rows'][0]['issues'])


class Access(IsolatedAsyncioTestCase):
    async def test_reports_and_export_inherit_sales_grant_import_owner_only(self):
        employee=user(['sales_control']);outsider=user(['estimates']);owner=user([])
        with patch.object(access.settings,'ACCESS_MANAGER_USER_ID',owner.id):
            for p in ('/sales/client-reports','/sales/client-reports/export'):
                await access.authorize_request(employee,O(),request(p))
                with self.assertRaises(HTTPException):await access.authorize_request(outsider,O(),request(p))
            await access.authorize_request(employee,O(),request('/sales/client-reports/refresh','POST'))
            for p in ('/sales/client-reports/import','/sales/client-reports/workbook'):
                with self.assertRaises(HTTPException):await access.authorize_request(employee,O(),request(p,'POST'))
                await access.authorize_request(owner,O(),request(p,'POST'))

    async def test_snapshot_persists_and_filtered_export_matches_read_model(self):
        import uuid
        from datetime import datetime, timezone
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session
        from app.models.sales import SalesRecord
        from app.models.client_report import ClientReportSnapshot
        from app.api.v1.client_reports import ImportSource, save_snapshot, dataset
        engine=create_engine('sqlite:///:memory:')
        SalesRecord.__table__.create(engine);ClientReportSnapshot.__table__.create(engine)
        with Session(engine) as session:
            stamp=datetime.now(timezone.utc)
            session.add(SalesRecord(location_id=LOCATION,kind='opportunities',external_id='opp',active=True,
                payload=opp(),seen_at=stamp,changed_at=stamp))
            session.add(SalesRecord(location_id=LOCATION,kind='users',external_id='user',active=True,
                payload={'_id':'user', 'name':'Test User'},seen_at=stamp,changed_at=stamp))
            session.commit()
            class Adapter:
                async def scalars(self, stmt):return session.scalars(stmt)
                async def scalar(self, stmt):return session.scalar(stmt)
                async def commit(self):session.commit()
                def add(self, value):session.add(value)
            body=ImportSource(sheets={'Payments':[HEADER,['2026-01-10',1,'Jane Smith',1000,'design']]},source_name='Payments',fetched_at=stamp)
            actor=O(id=uuid.uuid4(),is_active=True,page_access=['sales_control'])
            with patch('app.api.v1.client_reports.loc',return_value=LOCATION):
                await save_snapshot(body,Adapter(),actor)
                result=await dataset(Adapter(),dict(from_date='2026-01-01',to_date='2026-11-30'),actor)
                self.assertEqual(result['totals']['design'],1000)
                self.assertEqual(result['totals']['projects'],1)
                self.assertFalse(result['can_import'])
                wb=load_workbook(io.BytesIO(export_report(result)))
                self.assertEqual(wb['Клиенты']['F6'].value,1000)
                from app.api.v1.client_reports import export
                filters = dict(from_date='2026-01-01', to_date='2026-11-30')
                ident = uuid.UUID(result['snapshot_id'])
                current = await export(filters, Adapter(), actor, ident)
                self.assertEqual(load_workbook(io.BytesIO(current.body))['Клиенты']['F6'].value, 1000)
                await save_snapshot(body, Adapter(), actor)
                with self.assertRaises(HTTPException) as stale:
                    await export(filters, Adapter(), actor, ident)
                self.assertEqual(stale.exception.status_code, 409)
        engine.dispose()
