"""Shared agreement permissions, reversible fill, frozen scope, payments and PDF assembly."""
from copy import deepcopy
from datetime import date
from decimal import Decimal
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch, AsyncMock
import asyncio
import re
import sys
import uuid
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT/'apps/backend'), str(ROOT/'tests')]
from pydantic import ValidationError
from pypdf import PdfReader
from test_final_layout import estimate, zone
from app.services import service_agreement as sa
from app.services.flattened_pdf import render_presentation
from app.api.v1.agreements import load, save_agreement, Save
from fastapi import HTTPException


class Agreement(TestCase):
    def fixture(self):
        est = estimate([zone(count=3)])
        est.id = uuid.uuid4();est.source_estimate_id=None
        est.type='pre';est.prepared_by='QA';est.client_name='Test Client'
        est.estimate_date=date(2026,11,30);est.pdf_layout={}
        user=SimpleNamespace(id=uuid.uuid4(),is_active=True)
        return est,user

    def test_all_accounts_and_estimates_follow_existing_page_grants(self):
        est, user = self.fixture()
        for mode in ('pre', 'final', 'quick'):
            est.type = mode
            for role in ('admin', 'sales', 'user'):
                user.id = uuid.uuid4(); user.role = role; est.id = uuid.uuid4()
                user.page_access = ['estimates']
                self.assertTrue(sa.available(user, est))
        user.is_active = False
        self.assertFalse(sa.available(user, est)); user.is_active = True
        for grants in ([], ['hr'], ['price_book']):
            user.page_access = grants
            self.assertFalse(sa.available(user))
            self.assertFalse(sa.available(user, est))
        user.page_access = ['quick_estimate']; est.type = 'quick'
        self.assertTrue(sa.available(user, est))
        est.type = 'pre'; self.assertFalse(sa.available(user, est))
        user._portal_profile = {'pages': ['estimates'], 'module': 'estimating'}
        self.assertTrue(sa.available(user, est))
        user._portal_profile['module'] = 'hr'
        self.assertFalse(sa.available(user, est))
        with patch('app.api.v1.agreements.load_estimate',new_callable=AsyncMock) as query:
            with self.assertRaises(HTTPException) as error:
                asyncio.run(load(est.id, user, None))
            self.assertEqual(error.exception.status_code,404);query.assert_not_called()
        del user._portal_profile; user.page_access = ['estimates']; est.deleted_at = None
        with patch('app.api.v1.agreements.load_estimate', AsyncMock(return_value=est)) as query:
            self.assertIs(asyncio.run(load(est.id, user, None)), est)
            query.assert_awaited_once()
        est.deleted_at = date.today()
        with patch('app.api.v1.agreements.load_estimate', AsyncMock(return_value=est)):
            with self.assertRaises(HTTPException): asyncio.run(load(est.id, user, None))

    def test_final_inherits_each_projects_own_agreement_without_aliasing(self):
        from app.services.proposal_brands import initial_layout
        first, _ = self.fixture(); second, _ = self.fixture()
        first.pdf_layout[sa.KEY] = {'document': sa.Document(fields=sa.Fields(client='First')).model_dump(mode='json')}
        second.pdf_layout[sa.KEY] = {'document': sa.Document(fields=sa.Fields(client='Second')).model_dump(mode='json')}
        layout = initial_layout(first)
        self.assertEqual(layout[sa.KEY], first.pdf_layout[sa.KEY])
        self.assertEqual(initial_layout(second)[sa.KEY]['document']['fields']['client'], 'Second')
        layout[sa.KEY]['document']['fields']['client'] = 'Edited final'
        self.assertEqual(first.pdf_layout[sa.KEY]['document']['fields']['client'], 'First')
        first.pdf_layout = {}; self.assertNotIn(sa.KEY, initial_layout(first) or {})

    def test_fill_never_invents_and_undo_keeps_manual_changes(self):
        est,_=self.fixture();before=deepcopy(est)
        current={'document':sa.Document().model_dump(mode='json')}
        filled=sa.apply_fill(current,est)
        self.assertEqual(filled['document']['fields']['client'],'Test Client')
        self.assertEqual(filled['document']['fields']['address'],'')
        self.assertEqual(filled['document']['fields']['deposit'],'')
        self.assertEqual(est,before)
        filled['document']['fields']['client']='Manually corrected'
        undone=sa.apply_fill(filled,est)
        self.assertEqual(undone['document']['fields']['client'],'Manually corrected')
        self.assertEqual(undone['document']['fields']['total'],'')
        self.assertEqual(undone['autofill'],{})
        est.client_name='Changed';est.line_items[0].total_price += Decimal('10')
        updated=sa.apply_fill(filled,est,update=True)
        self.assertEqual(updated['document']['fields']['client'],'Manually corrected')
        self.assertNotEqual(updated['document']['fields']['total'],filled['document']['fields']['total'])

    def test_explicit_save_shares_contract_across_pre_and_final(self):
        est, user = self.fixture()
        user.name = 'Dmitry'
        est.revision = 'pre-revision'
        final = deepcopy(est)
        final.id = uuid.uuid4(); final.source_estimate_id = est.id
        final.revision = 'final-revision'
        final.pdf_layout = {'proposal_brand': 'verona'}
        final.line_items[0].total_price = Decimal('123')
        pricing_before = deepcopy(final.line_items)
        rows = SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [est.id, final.id]))
        db = SimpleNamespace(execute=AsyncMock(return_value=rows), commit=AsyncMock())
        async def lookup(ident, *args):
            return est if ident == est.id else final
        with patch('app.api.v1.agreements.load', side_effect=lookup), patch('app.api.v1.agreements.load_estimate', side_effect=lookup):
            result = asyncio.run(save_agreement(est.id, Save(document=sa.Document(), action='fill'), db, user))
        self.assertEqual(sa.state(est), sa.state(final))
        self.assertEqual(result['document']['fields']['client'], 'Test Client')
        self.assertEqual(final.pdf_layout['proposal_brand'], 'verona')
        self.assertEqual(final.line_items, pricing_before)
        self.assertEqual(result['revision'], 'pre-revision')

    def test_autosave_keeps_incomplete_drafts_but_never_exports_invalid_financials(self):
        est, user = self.fixture(); user.name = 'Employee'; est.revision = 'r1'
        db = SimpleNamespace(execute=AsyncMock(return_value=SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: [est.id]))), commit=AsyncMock())
        raw = sa.Document().model_dump(mode='json')
        raw['fields']['client'] = 'Auto draft'; raw['fields']['total'] = '100.'
        raw['payments'][0]['title'] = ''; raw['payments'][0]['percent'] = ''
        raw['enabled'] = True
        async def check():
            with patch('app.api.v1.agreements.load', AsyncMock(return_value=est)), patch('app.api.v1.agreements.load_estimate', AsyncMock(return_value=est)), patch.object(sa, 'capture') as capture:
                result = await save_agreement(est.id, Save(document=raw, action='autosave'), db, user)
                self.assertEqual(result['document'], raw)
                self.assertEqual(sa.state(est)['document'], raw)
                capture.assert_not_called()
                with self.assertRaises(ValueError):
                    sa.render_if_enabled(user, est, Path('/tmp/invalid-agreement-must-not-render.pdf'), 'pre')
                with self.assertRaises(HTTPException):
                    await save_agreement(est.id, Save(document=raw, action='save'), db, user)
                db.commit.assert_awaited_once()
                raw['enabled'] = False
                await save_agreement(est.id, Save(document=raw, action='autosave'), db, user)
                self.assertIsNone(sa.render_if_enabled(user, est, Path('/tmp/disabled-agreement.pdf'), 'final'))
                raw['fields']['total'] = '1000'; raw['payments'][0]['title'] = 'Deposit'; raw['payments'][0]['percent'] = '10'
                await save_agreement(est.id, Save(document=raw, action='autosave'), db, user)
                sa.Document.model_validate(sa.state(est)['document'])
        asyncio.run(check())

    def test_preview_releases_edit_lock_and_uses_current_unsaved_draft(self):
        from app.api.v1.agreements import preview_agreement, PreviewDraft
        est, user = self.fixture()
        est.revision = 'current-revision'
        est.pdf_layout[sa.KEY] = {'snapshot': {'id': 'frozen'}, 'document': sa.Document().model_dump(mode='json')}
        before = deepcopy(est.pdf_layout)
        db = SimpleNamespace(info={'last_estimate': est}, rollback=AsyncMock())
        draft = sa.Document(fields=sa.Fields(client='Unsaved client'))
        def compose(current, mode, destination):
            db.rollback.assert_awaited_once()
            self.assertNotIn('last_estimate', db.info)
            self.assertEqual(current['document']['fields']['client'], 'Unsaved client')
            destination.write_bytes(b'pdf fixture')
            return destination
        async def check():
            with patch('app.api.v1.agreements.load', AsyncMock(return_value=est)), patch.object(sa, 'compose', side_effect=compose), patch('app.services.flattened_pdf.prepare_pdf', side_effect=lambda path, **kw: path) as prepare:
                result = await preview_agreement(est.id, draft, 'final', db, user)
                self.assertEqual(result.headers['x-estimate-revision'], est.revision)
                self.assertEqual(result.headers['cache-control'], 'no-store')
                self.assertTrue(prepare.call_args.kwargs['cache_pages'])
                self.assertEqual(est.pdf_layout, before)
                await result.background()
                self.assertFalse(Path(result.path).exists())
            db.rollback.reset_mock()
            with patch('app.api.v1.agreements.load', AsyncMock(return_value=est)), patch.object(sa, 'compose', side_effect=compose), patch('app.services.flattened_pdf.preview_pages', return_value={'pages': [], 'images': {}}) as pages:
                result = await preview_agreement(est.id, PreviewDraft(document=draft, known_pages=['a'*64]), 'pre', db, user)
                self.assertEqual(result.headers['content-type'], 'application/json')
                self.assertEqual(pages.call_args.args[1], ['a'*64])
                self.assertEqual(est.pdf_layout, before)
                await result.background()
        asyncio.run(check())

    def test_template_fields_match_formatted_pdf(self):
        for block in sa.template():
            self.assertEqual(re.findall(r"\{\{\w+\}\}", block["text"]), re.findall(r"\{\{\w+\}\}", block["html"]), block["id"])
        with TemporaryDirectory() as folder:
            doc = sa.Document(fields=sa.Fields(total="43770.00"))
            path = Path(folder)/"terms.pdf"
            sa.render_text(doc, "after", path)
            text = " ".join(p.extract_text() for p in PdfReader(path).pages)
            self.assertIn("$43,770.00 (USD)", text)

    def test_schedule_deposit_and_rounding(self):
        doc=sa.Document(fields=sa.Fields(total='165232',deposit='10000',credit_stage=1),payments=[sa.Payment(title='Stage',percent=p) for p in (60,20,20)])
        self.assertEqual(sa.payment_amounts(doc),[Decimal('99139.20'),Decimal('33046.40'),Decimal('33046.40')])
        text=sa.replacements(doc)['payment_schedule']
        self.assertIn('$23,046.40',text);self.assertNotIn('10% Project Confirmation',text)
        rounded=sa.Document(fields=sa.Fields(total='0.05'))
        self.assertEqual(sum(sa.payment_amounts(rounded)),Decimal('.05'))
        self.assertTrue(all(v >= 0 for v in sa.payment_amounts(rounded)))
        with self.assertRaises(ValidationError):sa.Document(payments=[sa.Payment(title='Stage',percent=90)])
        with self.assertRaises(ValidationError):sa.Document(fields=sa.Fields(total='100',deposit='101'))
        fixed=sa.Document(fields=sa.Fields(total='100'),payments=[sa.Payment(title='Deposit',mode='amount',amount=30),sa.Payment(title='Balance',percent=70)])
        self.assertEqual(sa.payment_amounts(fixed),[Decimal(30),Decimal(70)])
        with self.assertRaises(ValidationError):sa.Document(fields=sa.Fields(total='100'),payments=[sa.Payment(title='Stage',mode='amount',amount=99)])

    def test_snapshot_and_exports_do_not_change_with_estimate(self):
        est,user=self.fixture()
        with TemporaryDirectory() as folder,patch.object(sa.settings,'STORAGE_PATH',folder):
            snap=sa.capture(est,user)
            current=sa.apply_fill({},est);current['document']['enabled']=True;current['snapshot']=snap
            before=deepcopy(est);self.assertEqual(snap['fingerprint'],sa.fingerprint(est))
            for mode in ('pre','final'):
                text=' '.join(p.extract_text() for p in PdfReader(sa.snapshot_path(snap,mode)).pages)
                self.assertNotIn('SERVICE AGREEMENT',text);self.assertNotIn('PROJECT OVERVIEW',text)
                self.assertIn('investment summary',' '.join(text.lower().split()))
                rendered=sa.compose(current,mode,Path(folder)/f'{mode}-agreement.pdf')
                reader=PdfReader(rendered)
                self.assertIn('SERVICE AGREEMENT',reader.pages[0].extract_text())
                self.assertIn('SIGNATURES',reader.pages[-1].extract_text())
                self.assertTrue(float(reader.pages[0].mediabox.height)>float(reader.pages[0].mediabox.width))
                landscape=[i for i,p in enumerate(reader.pages) if float(p.mediabox.width)>float(p.mediabox.height)]
                self.assertEqual(landscape,list(range(3,3+len(snap['pages'][mode]))))
                self.assertEqual(len(reader.pages),17+len(snap['pages'][mode]))
            self.assertEqual(est,before)
            est.title='Changed after capture';est.line_items[0].name='Not in saved scope'
            self.assertNotEqual(snap['fingerprint'],sa.fingerprint(est))
            frozen=sa.compose(current,'pre',Path(folder)/'frozen.pdf')
            self.assertNotIn('Not in saved scope',' '.join(p.extract_text() for p in PdfReader(frozen).pages))
            est.pdf_layout[sa.KEY]=current
            with patch('app.services.flattened_pdf.prepare_pdf',side_effect=lambda p:p),patch('app.services.pdf_optimization.render_for_user') as normal:
                def generate_pre_estimate(*args):raise AssertionError('must use frozen pages')
                render_presentation(user,generate_pre_estimate,est,Path(folder)/'private.pdf')
                normal.assert_not_called()
                normal.return_value=Path(folder)/'normal.pdf'
                render_presentation(SimpleNamespace(id=uuid.uuid4(),is_active=True),generate_pre_estimate,est,Path(folder)/'other.pdf')
                normal.assert_not_called()
                # Existing estimates without an enabled agreement keep normal exports.
                est.pdf_layout[sa.KEY]['document']['enabled'] = False
                render_presentation(user,generate_pre_estimate,est,Path(folder)/'disabled.pdf')
                normal.assert_called_once()

    def test_long_manual_text_flows_safely_and_is_escaped(self):
        with TemporaryDirectory() as folder:
            doc=sa.Document(overrides={'p3':'Long editable text <b>not markup</b> & details. '*350})
            out=Path(folder)/'long.pdf';sa.render_text(doc,'before',out)
            text=' '.join(p.extract_text() for p in PdfReader(out).pages)
            self.assertIn('<b>not markup</b>',text)
            self.assertIn('final acceptance of Exhibit A',text)
            self.assertGreater(len(PdfReader(out).pages),3)
