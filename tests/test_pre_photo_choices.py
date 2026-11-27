"""Presentation choices work in Pre and Final without changing source images/prices."""
from copy import deepcopy
from datetime import date
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace as O
from unittest import TestCase, IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, patch
import sys, uuid
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'apps/backend'))
from fastapi import HTTPException
from PIL import Image
from pypdf import PdfReader
from app.api.v1 import estimates
from app.services import photo_pair_trial as pair, pre_estimate_v2 as v2
from app.services.pdf_optimization import render_for_user
from app.services.pre_estimate_service import generate_pre_estimate
from app.services.proposal_brands import select_brand
from test_page_access import user
from test_final_zone_photos import fixture
from test_final_layout import estimate, zone

class PrePhotoEndpoints(IsolatedAsyncioTestCase):
    async def test_both_modes_save_cover_and_ordered_pair_for_employee(self):
        for mode in ('pre', 'final'):
            est,z,_=fixture(); est.type=mode
            for image in z.images: image.id=uuid.uuid4()
            est.images=z.images
            employee=user(); db=O(commit=AsyncMock())
            with patch.object(estimates,'load_estimate',AsyncMock(return_value=est)):
                await estimates.set_zone_photo_pair(est.id,z.id,pair.PhotoPairInput(slots=[3,1]),db,employee)
                await estimates.set_cover(est.id,estimates.CoverRequest(image_id=z.images[0].id),db,employee)
                self.assertEqual(pair.slots_for(est,z),[3,1])
                self.assertEqual(est.cover_image_id,str(z.images[0].id))
                with self.assertRaises(HTTPException) as error:
                    await estimates.set_cover(est.id,estimates.CoverRequest(image_id=uuid.uuid4()),db,employee)
                self.assertEqual(error.exception.status_code,400)
                self.assertEqual(db.commit.await_count,2)

class PrePhotoRendering(TestCase):
    def test_pre_pdf_both_brands_selected_cover_and_zone_order(self):
        with TemporaryDirectory() as folder:
            images=[]
            for slot,color in enumerate(('red','green','blue'),1):
                path=Path(folder)/f'{slot}.png'; Image.new('RGB',(100+slot,140+slot),color).save(path)
                images.append(O(id=str(uuid.uuid4()),slot=slot,file_path=str(path)))
            z=zone(count=2,images=images)
            est=estimate([z]); est.type='pre'; est.images=images
            est.prepared_by='Employee'; est.estimate_date=date(2026,11,27)
            for item in est.line_items: item.zone_id=z.id; item.calc_type='sf'; item.unit='SF'
            est.cover_image_id=images[1].id
            pair.select_pair(est,z,[3,1])
            view=pair.presentation_view(est,user())
            media=v2.Media(view.zones)
            self.assertEqual([a.path for a in media.zone(view.zones[0])],[images[2].file_path,images[0].file_path])
            for brand in ('wallpanels','verona'):
                select_brand(est,brand); before=deepcopy(est)
                path=Path(folder)/f'{brand}.pdf'
                render_for_user(user(),generate_pre_estimate,est,path)
                pdf=PdfReader(path)
                self.assertIn((102,142),[i.image.size for i in pdf.pages[0].images])
                pages=[p for p in pdf.pages[1:] if z.label in p.extract_text() and any(i.image.size==(103,143) for i in p.images)]
                self.assertTrue(pages)
                for page in pages:
                    sizes=[i.image.size for i in page.images]
                    self.assertIn((101,141),sizes); self.assertNotIn((102,142),sizes)
                self.assertEqual(est,before)

    def test_explicit_shared_drawing_stays_in_its_zone(self):
        with TemporaryDirectory() as folder:
            path=Path(folder)/'plan.png'; Image.new('RGB',(100,100),'white').save(path)
            zones=[O(images=[O(slot=1,file_path=str(path))],_presentation_slots=[1]) for _ in range(2)]
            media=v2.Media(zones)
            for z in zones: self.assertEqual(len(media.zone(z)),1)

class BranchPhotoChoices(IsolatedAsyncioTestCase):
    async def test_new_branch_maps_choices_in_both_directions(self):
        from app.models.estimate import Estimate, EstimateZone, EstimateImage
        from app.services.estimate_branches import clone
        from unittest.mock import Mock
        for source_mode, target_mode in [('pre','final'),('final','pre')]:
            src=Estimate(id=uuid.uuid4(),user_id=uuid.uuid4(),type=source_mode,subtotal=0,final_total=0)
            z=EstimateZone(id=uuid.uuid4(),estimate_id=src.id,label='Kitchen')
            images=[EstimateImage(id=uuid.uuid4(),estimate_id=src.id,zone_id=z.id,slot=s,file_path=f'/fixture/{s}.jpg') for s in (1,2,3)]
            src.zones=[z]; src.images=images; src.line_items=[]
            src.cover_image_id=str(images[1].id)
            src.pdf_layout={pair.KEY:{str(z.id):[3,1]},'final_zone_photos':{str(z.id):3}}
            db=O(add=Mock(),flush=AsyncMock())
            with patch('app.services.estimate_branches.image_copy',side_effect=lambda path,*args:path):
                dst,state=await clone(db,src,target_mode)
            self.assertEqual(dst.cover_image_id,state['maps']['images'][src.cover_image_id])
            self.assertEqual(dst.pdf_layout[pair.KEY],{state['maps']['zones'][str(z.id)]:[3,1]})
            self.assertEqual(src.pdf_layout[pair.KEY],{str(z.id):[3,1]})
