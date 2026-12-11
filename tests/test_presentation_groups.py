"""Shared access, restricted account isolation and real PDF work-group pagination."""
import sys, uuid, tempfile
from pathlib import Path
from types import SimpleNamespace as O
from copy import deepcopy
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import patch
from decimal import Decimal

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from pydantic import ValidationError
from fastapi import HTTPException
from pypdf import PdfReader
from app.core.config import settings
from app.services import presentation_groups as groups
from app.services import final_estimate_layout as final, pre_estimate_v2 as pre
from app.services import final_zone_layout as layout
from app.services.pdf_optimization import render_for_user
from app.services.proposal_display import presentation_view, select_display_options
from app.services.final_pricing import quote
from app.services.proposal_brands import select_brand, initial_layout
from app.api.v1 import estimates
from test_final_layout import estimate, zone, item, AuditedCanvas

OWNER = O(id=uuid.uuid4(), is_active=True, name='Owner', page_access=['estimates'])
OTHER = O(id=uuid.uuid4(), is_active=True, name='Employee', page_access=['estimates'])
RESTRICTED = O(id=uuid.uuid4(), is_active=True, name='HR', page_access=['hr'])


def fixture(mode='final'):
    z = zone('Living room wall 1', count=0)
    z.line_items = [item(name=name, description='', section=section, sort_order=n, zone_id=z.id)
                    for n, (section, name) in enumerate([
                        ('Wainscoting', 'Wall 1'), ('Wainscoting', 'Wall 2'),
                        ('TV Wall', 'Shelving units'), ('TV Wall', 'Slat panels'),
                        ('TV Wall', 'Marble panels'), ('TV Wall', 'TV stand'),
                        ('TV Wall', 'Electrical fireplace')])]
    est = estimate([z]); est.id = uuid.uuid4()
    est.type = mode; est.prepared_by = 'QA'
    return est


class WorkGroups(TestCase):
    def setUp(self):
        self.owner_config = patch.object(settings, 'ACCESS_MANAGER_USER_ID', OWNER.id)
        self.owner_config.start(); self.addCleanup(self.owner_config.stop)
        final._fonts()

    def test_strict_input_and_account_record_boundaries(self):
        for value in [None, 'true', 1, {}, []]:
            with self.assertRaises(ValidationError): groups.WorkGroupsInput(enabled=value)
        est = fixture()
        self.assertEqual(groups.snapshot(est, OWNER), {'enabled': False})
        groups.select_groups(est, True)
        self.assertEqual(groups.snapshot(est, OWNER), {'enabled': True})
        for user in [OWNER, OTHER, O(id=uuid.uuid4(), is_active=True, page_access=None),
                     O(**vars(OTHER), _portal_profile={'owner': False, 'module': 'estimating', 'pages': ['estimates']}),
                     O(**vars(OTHER), _portal_profile={'owner': False, 'module': None, 'pages': ['estimates']})]:
            self.assertEqual(groups.snapshot(est, user), {'enabled': True})
        for user in [RESTRICTED, O(id=OWNER.id, is_active=False),
                     O(**vars(OTHER), deleted_at='deleted'),
                     O(**vars(OTHER), _portal_profile={'owner': False, 'pages': ['hr']}),
                     O(**vars(OWNER), _portal_profile={'owner': True, 'module': 'hr', 'pages': ['estimates']})]:
            self.assertIsNone(groups.snapshot(est, user))
            self.assertIs(groups.presentation_view(est, user), est)
        est.id = uuid.uuid4(); est.title = 'Any customer presentation'
        self.assertEqual(groups.snapshot(est, OTHER), {'enabled': True})
        est.source_estimate_id = uuid.uuid4()
        self.assertTrue(groups.available(OTHER, est))
        est.type = 'quick'; self.assertFalse(groups.available(OWNER, est))
        est.type = 'final'; est.deleted_at = 'deleted'
        self.assertFalse(groups.available(OWNER, est))

    def test_existing_trial_values_are_shared_and_private_estimates_stay_private(self):
        est = fixture()
        est.pdf_layout = {groups.KEY: {'enabled': True, 'owner': str(OWNER.id)}}
        before = deepcopy(est)
        self.assertEqual(groups.snapshot(est, OTHER), {'enabled': True})
        self.assertTrue(groups.presentation_view(est, OTHER)._show_work_groups)
        self.assertEqual(est, before)
        est.pdf_layout['private_preview_owner'] = str(OWNER.id)
        self.assertTrue(groups.available(OWNER, est))
        self.assertIsNone(groups.snapshot(est, OTHER))
        self.assertIs(groups.presentation_view(est, OTHER), est)

    def test_pdfs_shared_choice_prices_and_source_immutability(self):
        with tempfile.TemporaryDirectory() as directory:
            for mode, module, renderer in [('pre', pre, pre.generate_pre_estimate), ('final', final, final.generate_final_client)]:
                for brand in ['wallpanels', 'verona']:
                    for prices, calculations in [(True, True), (True, False), (False, False)]:
                        est = fixture(mode); select_brand(est, brand)
                        select_display_options(est, {'show_prices': prices, 'show_calculations': calculations})
                        path = Path(directory) / 'groups.pdf'
                        def render(view, destination):
                            return renderer(presentation_view(view), destination)
                        render_for_user(OWNER, render, est, path)
                        baseline = path.read_bytes()
                        groups.select_groups(est, True)
                        source = deepcopy(est)
                        AuditedCanvas.records = []; AuditedCanvas.rules = []
                        with patch.object(module.canvas, 'Canvas', AuditedCanvas):
                            render_for_user(OWNER, render, est, path)
                        text = '\n'.join(p.extract_text() for p in PdfReader(path).pages)
                        self.assertIn('Wainscoting:', text); self.assertIn('TV Wall:', text)
                        for i in est.line_items: self.assertEqual(text.count(i.name), 1, (mode, i.name))
                        if prices: self.assertIn('$6,300', text)
                        else: self.assertNotIn('$', text)
                        self.assertEqual(est, source)
                        for page, left, bottom, right, top, value in AuditedCanvas.records:
                            self.assertGreaterEqual(bottom, 25, (mode, value))
                            self.assertLessEqual(right, 1400, (mode, value))
                        enabled_pdf = path.read_bytes()
                        render_for_user(OTHER, render, est, path)
                        self.assertEqual(path.read_bytes(), enabled_pdf)
                        groups.select_groups(est, False)
                        render_for_user(OWNER, render, est, path)
                        self.assertEqual(path.read_bytes(), baseline)

    def test_final_headers_stay_with_items_and_repeat_at_continuations(self):
        from PIL import Image
        with tempfile.TemporaryDirectory() as directory:
            for photo_mode in ['landscape', 'portrait', 'pair', 'none']:
                est = fixture(); z = est.zones[0]
                if photo_mode == 'portrait':
                    photo = Path(directory) / 'portrait.png'; Image.new('RGB', (400, 700), '#ddd').save(photo)
                    z.images = [O(id=uuid.uuid4(), slot=1, file_path=str(photo))]
                elif photo_mode == 'pair': z.images += [O(id=uuid.uuid4(), slot=2, file_path=z.images[0].file_path)]
                elif photo_mode == 'none': z.images = []
                z._presentation_slots = [i.slot for i in z.images]
                z.line_items[2].description = 'Long finish specification and installation details. ' * 50
                z.line_items[-1].section = 'Wall 2 (with a shelving unit)'
                z._presentation_notes = ['Note after the final group.']
                groups.select_groups(est, True)
                view = presentation_view(groups.presentation_view(est, OWNER)); zone_view = view.zones[0]
                pages = layout.paginate(zone_view, 1, quote(view), photo_required=False, show_descriptions=True)
                seen = []
                for page in pages:
                    for col in range(page.columns):
                        rows = [r for r in page.rows if getattr(r, 'column', 0) == col]
                        if not rows: continue
                        if not rows[0].note: self.assertTrue(rows[0].group_heading)
                        self.assertLessEqual(sum(r.height for r in rows), page.body_top - page.body_bottom)
                        for n, r in enumerate(rows):
                            if r.group_heading:
                                self.assertLess(n, len(rows)-1)
                                self.assertIsNotNone(rows[n+1].item)
                            elif r.item and not r.continued: seen.append(r.item.id)
                self.assertEqual(seen, [i.id for i in z.line_items])
                self.assertTrue(pages[-1].final)
                self.assertEqual(sum(p.final for p in pages), 1)

    def test_pre_heading_pagination_and_new_final_inherits_choice(self):
        for count in [1, 3, 9]:
            for images in [None, []]:
                est = fixture('pre'); z = zone('Pantry', count=count, images=images)
                est.zones = [z]; est.line_items = z.line_items
                for n, i in enumerate(z.line_items):
                    i.sort_order = n
                    i.section = 'Wall 1 (where the washing machines are)' if n < 2 else 'Wall 2 (with a shelving unit)'
                z.line_items[-1].description = 'Finish and fitting specification. ' * 80
                groups.select_groups(est, True)
                inherited = initial_layout(est)
                self.assertEqual(inherited[groups.KEY], est.pdf_layout[groups.KEY])
                view = presentation_view(groups.presentation_view(est, OWNER))
                media = pre.Media(view.zones)
                pages = pre.zone_pages(view.zones[0], Decimal(1), media)
                for page in pages:
                    if page.kind != 'zone': continue
                    capacity = page.top - (184 if page.mode == 'scope' else pre.CONTENT_BOTTOM)
                    # Sparse scopes are vertically centred after pagination.
                    if page.mode != 'scope': self.assertLessEqual(sum(r.height for r in page.rows), capacity)
                    self.assertNotEqual(page.rows[-1].kind, 'section')
                    self.assertEqual(page.rows[0].kind, 'section')


class WorkGroupsEndpoint(IsolatedAsyncioTestCase):
    async def test_database_reload_revision_conflicts_reset_and_bypass(self):
        from sqlalchemy import create_engine
        from sqlalchemy.orm import Session
        from app.core.database import Base
        from app.models.estimate import Estimate
        from test_estimate_branches import AsyncSessionAdapter
        engine = create_engine('sqlite://')
        try:
            Base.metadata.create_all(engine)
            with Session(engine, expire_on_commit=False) as session, patch.object(settings, 'ACCESS_MANAGER_USER_ID', OWNER.id), patch.object(settings, 'REQUIRE_ESTIMATE_REVISION', True):
                db = AsyncSessionAdapter(session)
                est = Estimate(id=uuid.uuid4(), user_id=OWNER.id, type='pre', subtotal=Decimal(6300), final_total=Decimal(6300))
                session.add(est); session.commit()
                initial = await estimates.load_estimate(est.id, OWNER, db); revision = initial.revision
                session.info.update(write_request=True)
                with self.assertRaises(HTTPException) as missing:
                    await estimates.update_presentation_work_groups(est.id, groups.WorkGroupsInput(enabled=True), db, OWNER)
                self.assertEqual(missing.exception.status_code, 428)
                session.info.clear(); session.info.update(write_request=True, expected_revision=revision)
                await estimates.update_presentation_work_groups(est.id, groups.WorkGroupsInput(enabled=True), db, OTHER)
                session.expire_all(); session.info.clear()
                saved = await estimates.load_estimate(est.id, OWNER, db)
                self.assertEqual(saved.work_groups_trial, {'enabled': True})
                session.info.clear(); session.info.update(write_request=True, expected_revision=revision)
                with self.assertRaises(HTTPException) as stale:
                    await estimates.update_presentation_work_groups(est.id, groups.WorkGroupsInput(enabled=False), db, OWNER)
                self.assertEqual(stale.exception.status_code, 409)
                session.info.clear(); session.info.update(write_request=True, expected_revision=saved.revision)
                with self.assertRaises(HTTPException) as denied:
                    await estimates.update_presentation_work_groups(est.id, groups.WorkGroupsInput(enabled=False), db, RESTRICTED)
                self.assertEqual(denied.exception.status_code, 403)
                session.info.clear(); session.info.update(write_request=True, expected_revision=saved.revision)
                await estimates.update_estimate(est.id, estimates.EstimateUpdate(pdf_layout={groups.KEY: {'enabled': False}}), db, OTHER)
                self.assertEqual(groups.snapshot(est, OWNER), {'enabled': True})
                session.info.clear()
                self.assertEqual((await estimates.load_estimate(est.id, OTHER, db)).work_groups_trial, {'enabled': True})
                session.info.clear(); session.info.update(write_request=True, expected_revision=est.revision)
                await estimates.update_presentation_work_groups(est.id, groups.WorkGroupsInput(enabled=False), db, OTHER)
                session.expire_all(); session.info.clear()
                restored = await estimates.load_estimate(est.id, OWNER, db)
                self.assertEqual(restored.work_groups_trial, {'enabled': False})
                self.assertEqual(restored.final_total, Decimal(6300))
                self.assertNotIn(groups.KEY, initial_layout(restored) or {})
        finally:
            engine.dispose()
