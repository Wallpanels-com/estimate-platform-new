"""Zone-filtered suggestions and durable replacement use ordinary estimate guards."""
import io
import sys
import tempfile
import uuid
from pathlib import Path
from types import SimpleNamespace as O
from unittest import IsolatedAsyncioTestCase, TestCase
from unittest.mock import AsyncMock, patch
sys.path[:0] = [str(Path(__file__).resolve().parents[1] / 'apps/backend'), str(Path(__file__).parent)]
from fastapi import HTTPException
from PIL import Image
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session
from app.core.database import Base
from app.core.config import settings
from app.models.estimate import Estimate, EstimateZone, EstimateImage
from app.api.v1 import files, zones
from app.services.sales import photo_library as library
from test_estimate_branches import AsyncSessionAdapter


class Suggestions(IsolatedAsyncioTestCase):
    async def test_scope_uses_current_zone_items_and_pagination_without_ai(self):
        zone = O(label='Kitchen', line_items=[O(name='White oak cabinets')])
        with patch.object(zones, 'load_zone', AsyncMock(return_value=zone)), patch.object(library, 'completion', AsyncMock(side_effect=AssertionError('No AI for picker'))):
            first = await files.photo_choices(uuid.uuid4(), uuid.uuid4(), '', 1, O(), O())
            second = await files.photo_choices(uuid.uuid4(), uuid.uuid4(), '', 2, O(), O())
        self.assertEqual(len(first['items']), 8)
        self.assertFalse({x['id'] for x in first['items']} & {x['id'] for x in second['items']})
        self.assertLessEqual(first['total'], 48)
        self.assertEqual(set(first['items'][0]), {'id','name','category'})

    async def test_inaccessible_zone_never_searches_or_fetches_library(self):
        with patch.object(files, 'verify_reference_zone', AsyncMock(side_effect=HTTPException(404))), patch.object(files, 'verify_zone', AsyncMock(side_effect=HTTPException(404))), patch.object(files, 'reference_file', AsyncMock()) as fetch:
            with self.assertRaises(HTTPException):
                await files.reference_thumbnail(uuid.uuid4(), uuid.uuid4(), 'known', O(), O())
            with self.assertRaises(HTTPException):
                await files.attach_reference(uuid.uuid4(), uuid.uuid4(), 1, files.ReferenceInput(photo_id='known_photo_id'), O(), O())
            fetch.assert_not_awaited()

    async def test_missing_reference_never_replaces_existing_photo(self):
        with patch.object(files, 'verify_zone', AsyncMock()), patch.object(files, 'reference_file', AsyncMock(side_effect=HTTPException(503))), patch.object(files, 'upload_image', AsyncMock()) as upload:
            with self.assertRaises(HTTPException):
                await files.attach_reference(uuid.uuid4(), uuid.uuid4(), 1, files.ReferenceInput(photo_id='known_photo_id'), O(), O())
            upload.assert_not_awaited()

    async def test_unknown_catalog_id_never_downloads(self):
        with patch.object(library, 'photo_file', AsyncMock()) as fetch:
            with self.assertRaises(HTTPException): await files.reference_file('unknown_photo_id')
            fetch.assert_not_awaited()


class PickerPersistence(IsolatedAsyncioTestCase):
    async def test_replace_is_one_durable_image_in_same_slot_without_price_changes(self):
        engine=create_engine('sqlite://');self.addCleanup(engine.dispose);Base.metadata.create_all(engine)
        with tempfile.TemporaryDirectory() as directory, patch.object(settings,'STORAGE_PATH',directory):
            source=Path(directory)/'reference.jpg';Image.new('RGB',(900,600),'beige').save(source)
            eid,zid=uuid.uuid4(),uuid.uuid4()
            with Session(engine) as session:
                est=Estimate(id=eid,user_id=uuid.uuid4(),type='pre',subtotal=43770,final_total=43770)
                old=EstimateImage(id=uuid.uuid4(),estimate_id=eid,zone_id=zid,slot=1,file_path='retained-original.jpg')
                est.cover_image_id = str(old.id)
                est.pdf_layout = {'final_zone_photo_pairs_trial': {str(zid): [1]}}
                session.add_all([est,EstimateZone(id=zid,estimate_id=eid,label='Kitchen'),old]);session.commit()
                with patch.object(files,'load_estimate',AsyncMock(return_value=est)), patch.object(files,'reference_file',AsyncMock(return_value=({'category':'Kitchen'},source))):
                    await files.attach_reference(eid,zid,1,files.ReferenceInput(photo_id='known_photo_id'),AsyncSessionAdapter(session),O(name='Employee'))
            source.unlink()
            with Session(engine) as session:
                images=session.scalars(select(EstimateImage).where(EstimateImage.zone_id==zid)).all()
                self.assertEqual(len(images),1);self.assertEqual(images[0].slot,1)
                self.assertTrue(Path(images[0].file_path).is_file())
                self.assertEqual(session.get(Estimate,eid).subtotal,43770)
                self.assertEqual(session.get(Estimate,eid).updated_by_name,'Employee')
                self.assertEqual(session.get(Estimate,eid).cover_image_id, str(images[0].id))
                self.assertEqual(session.get(Estimate,eid).pdf_layout['final_zone_photo_pairs_trial'][str(zid)], [1])
                with Image.open(io.BytesIO(files.thumbnail(images[0].file_path))) as im:
                    self.assertLessEqual(im.width,480);self.assertLessEqual(im.height,360)


class Relevance(TestCase):
    def test_unknown_zone_does_not_return_random_library(self):
        self.assertEqual(library.ranked_photos('Unknown scope: xyzabc',48,relevant_only=True),[])

    def test_shortlist_is_distinct_for_each_zone_and_deduplicated(self):
        scopes=['Kitchen: cabinetry','Bar: shelves','Table: base','Island: base']
        results=[library.ranked_photos(s,48,relevant_only=True) for s in scopes]
        for photos in results:
            self.assertGreaterEqual(len(photos),8)
            self.assertEqual(len(photos),len({p['sha256'] for p in photos}))
        self.assertEqual(len({r[0]['id'] for r in results}),4)
