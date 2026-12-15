from fastapi import APIRouter, Depends, UploadFile, File, HTTPException, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
import uuid, os, aiofiles
import asyncio
import io
import httpx
from pydantic import BaseModel, ConfigDict, Field
from starlette.datastructures import Headers

from app.core.database import get_db
from app.core.config import settings
from app.models.user import User
from app.models.estimate import Estimate, EstimateZone, EstimateImage
from app.schemas.estimate import ImageOut
from app.api.deps import get_current_user
from app.api.v1.estimates import load_estimate, touch
from app.core.estimate_routes import EstimateRoute

router = APIRouter(prefix="/estimates/{estimate_id}/zones/{zone_id}", tags=["files"], route_class=EstimateRoute)

ALLOWED_IMG = {"image/jpeg", "image/png", "image/webp"}


@router.get('/photo-library')
async def photo_choices(estimate_id: uuid.UUID, zone_id: uuid.UUID,
                        q: str = Query('', max_length=160), page: int = Query(1, ge=1, le=6),
                        db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    from app.api.v1.zones import load_zone
    from app.services.sales.photo_library import ranked_photos
    zone = await load_zone(estimate_id, zone_id, current_user, db)
    scope = (zone.label or zone.room_name or zone.zone_type) + ': ' + '; '.join(
        i.name + ' ' + (getattr(i, 'description', None) or '')[:500] for i in zone.line_items)
    photos = ranked_photos(scope + ('; ' + q if q else ''), 48, relevant_only=True)
    return {'items': [{k: p[k] for k in ('id', 'name', 'category')} for p in photos[(page-1)*8:page*8]],
            'page': page, 'total': len(photos), 'page_size': 8}


async def reference_file(ident):
    from app.services.sales.photo_library import photo_catalog, photo_file
    photo = next((p for p in photo_catalog() if p['id'] == ident), None)
    if photo is None:
        raise HTTPException(404, 'Reference photo not found.')
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(8, connect=4), follow_redirects=False) as client:
            path = await asyncio.wait_for(photo_file(photo, client), timeout=20)
    except TimeoutError:
        path = None
    if path is None:
        raise HTTPException(503, 'This reference is unavailable. Choose another photo or upload your own.')
    return photo, path


def thumbnail(path):
    from PIL import Image, ImageOps
    with Image.open(path) as source:
        image = ImageOps.contain(source.convert('RGB'), (480, 360))
        output = io.BytesIO()
        image.save(output, 'JPEG', quality=78)
        return output.getvalue()


@router.get('/photo-library/{photo_id}')
async def reference_thumbnail(estimate_id: uuid.UUID, zone_id: uuid.UUID, photo_id: str,
                              db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    # Thumbnail network requests must not hold the estimate's editing row lock.
    await verify_reference_zone(estimate_id, zone_id, current_user, db)
    _, path = await reference_file(photo_id)
    content = await asyncio.to_thread(thumbnail, path)
    from app.services.sales.photo_library import prune_cache
    await asyncio.to_thread(prune_cache)
    return Response(content, media_type='image/jpeg')


async def verify_reference_zone(estimate_id, zone_id, user, db):
    from app.services.photo_pair_trial import require_read
    row = (await db.execute(select(Estimate.pdf_layout).join(EstimateZone).where(
        Estimate.id == estimate_id, EstimateZone.id == zone_id, Estimate.deleted_at.is_(None)))).first()
    if row is None:
        raise HTTPException(404, 'Zone not found')
    require_read(row.pdf_layout, user)


class ReferenceInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    photo_id: str = Field(pattern=r'^[A-Za-z0-9_-]{10,128}$')


@router.post('/images/{slot}/reference', response_model=ImageOut)
async def attach_reference(estimate_id: uuid.UUID, zone_id: uuid.UUID, slot: int, data: ReferenceInput,
                           db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    if slot not in (1, 2, 3, 4):
        raise HTTPException(400, 'Slot must be 1-4')
    await verify_zone(estimate_id, zone_id, current_user, db)
    photo, path = await reference_file(data.photo_id)
    # Normal upload path owns a durable copy and preserves revision/history semantics.
    content = await asyncio.to_thread(path.read_bytes)
    upload = UploadFile(io.BytesIO(content), filename=('Reference — ' + photo['category'])[:240] + '.jpg',
                        headers=Headers({'content-type': 'image/jpeg'}))
    try:
        return await upload_image(estimate_id, zone_id, slot, upload, db, current_user)
    finally:
        await upload.close()


async def verify_zone(estimate_id: uuid.UUID, zone_id: uuid.UUID, user: User, db: AsyncSession):
    await load_estimate(estimate_id, user, db)
    result = await db.execute(
        select(EstimateZone).join(Estimate).where(
            EstimateZone.id == zone_id, EstimateZone.estimate_id == estimate_id
        )
    )
    if not result.scalar_one_or_none():
        raise HTTPException(status_code=404, detail="Zone not found")


@router.post("/images/{slot}", response_model=ImageOut)
async def upload_image(
    estimate_id: uuid.UUID,
    zone_id: uuid.UUID,
    slot: int,
    file: UploadFile = File(...),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if slot < 1 or slot > 4:
        raise HTTPException(status_code=400, detail="Slot must be 1-4")
    if file.content_type not in ALLOWED_IMG:
        raise HTTPException(status_code=400, detail="Only JPEG/PNG/WebP allowed")

    await verify_zone(estimate_id, zone_id, current_user, db)

    limit = settings.MAX_UPLOAD_SIZE_MB * 1024 * 1024
    if file.size is not None and file.size > limit:
        raise HTTPException(status_code=413, detail="File too large")
    content = await file.read(limit + 1)
    if len(content) > limit:
        raise HTTPException(status_code=413, detail="File too large")

    existing = await db.execute(
        select(EstimateImage).where(EstimateImage.zone_id == zone_id, EstimateImage.slot == slot)
    )
    replaced_ids = set()
    for img in existing.scalars().all():
        replaced_ids.add(str(img.id))
        # Retain previous bytes for history and backup recovery.
        await db.delete(img)

    storage_dir = os.path.join(settings.STORAGE_PATH, "images", str(estimate_id), str(zone_id))
    os.makedirs(storage_dir, exist_ok=True)
    ext = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}[file.content_type]
    from io import BytesIO
    from PIL import Image, UnidentifiedImageError
    try:
        with Image.open(BytesIO(content)) as checked:
            if checked.format not in {"JPEG", "PNG", "WEBP"}:
                raise ValueError("Unsupported image")
            checked.verify()
    except (UnidentifiedImageError, OSError, ValueError):
        raise HTTPException(400, "The uploaded image is damaged or invalid.")
    filename = f"slot{slot}_{uuid.uuid4()}{ext}"
    file_path = os.path.join(storage_dir, filename)
    async with aiofiles.open(file_path, "wb") as f:
        await f.write(content)

    img = EstimateImage(estimate_id=estimate_id, zone_id=zone_id, slot=slot, file_path=file_path, original_name=file.filename)
    db.add(img)
    await db.flush()
    est = await load_estimate(estimate_id, current_user, db)
    if est.cover_image_id in replaced_ids:
        est.cover_image_id = str(img.id)
    touch(est, current_user)
    await db.commit()
    return img


@router.delete("/images/{slot}", status_code=204)
async def delete_image(
    estimate_id: uuid.UUID,
    zone_id: uuid.UUID,
    slot: int,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await verify_zone(estimate_id, zone_id, current_user, db)
    imgs = await db.execute(
        select(EstimateImage).where(EstimateImage.zone_id == zone_id, EstimateImage.slot == slot)
    )
    for img in imgs.scalars().all():
        # Logical deletion only; physical retention is a separate admin operation.
        await db.delete(img)
    est = await load_estimate(estimate_id, current_user, db)
    touch(est, current_user)
    await db.commit()
