"""Task images never travel in board updates, HR projections or public URLs."""
import base64
from io import BytesIO
from uuid import UUID, uuid4

from fastapi import HTTPException
from PIL import Image
from sqlalchemy import select, delete, and_, or_, exists
from starlette.concurrency import run_in_threadpool

from app.models.employee_pilot import EmployeeAssignment as Assignment, EmployeeTaskImage as Photo
from app.services.page_access import employee_sections, can_assign_tasks


def sanitize(data):
    try:
        raw = base64.b64decode(data, validate=True)
        with Image.open(BytesIO(raw), formats=['PNG', 'JPEG', 'WEBP']) as source:
            if max(source.size) > 2560 or getattr(source, 'n_frames', 1) != 1:
                raise ValueError
            pixels = source.convert('RGBA' if 'A' in source.getbands() or 'transparency' in source.info else 'RGB')
            pixels.info.clear()
            out = BytesIO()
            pixels.save(out, format='WEBP', quality=90, method=3)
            if out.tell() > 3_000_000:
                raise ValueError
            return out.getvalue()
    except (OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(422, 'Не удалось обработать изображение. Выберите другой файл.') from None


async def store_details(db, owner, task_id, shared, incoming, previous=None):
    # Called after ownership and revision checks, under the same task lock.
    task_id = UUID(str(task_id))
    previous = previous or {}
    keep = [str(photo.id) for photo in incoming.images if photo.id] if incoming else []
    old = set(previous.get('images', []))
    if len(set(keep)) != len(keep) or not set(keep) <= old:
        raise HTTPException(422, 'Изображение не принадлежит задаче.')
    ids = []
    additions = []
    if incoming:
        for photo in incoming.images:
            if photo.id:
                ids.append(str(photo.id))
            else:
                body = await run_in_threadpool(sanitize, photo.data)
                ident = uuid4()
                additions.append(Photo(id=ident, author_id=owner, task_id=task_id, shared=shared, body=body))
                ids.append(str(ident))
    if old - set(keep):
        await db.execute(delete(Photo).where(Photo.author_id == owner, Photo.task_id == task_id,
                        Photo.shared == shared, Photo.id.in_([UUID(i) for i in old - set(keep)])))
    for row in additions:
        db.add(row)
    return {'description': incoming.model_dump(include={'description'}, exclude_defaults=True).get('description', []) if incoming else [],
            'images': ids}


async def image_bytes(db, actor, image_id):
    if not can_assign_tasks(actor):
        raise HTTPException(403, 'Раздел задач недоступен.')
    # Check the current assignment, so reassignment revokes the previous recipient immediately.
    allowed = and_(Photo.shared.is_(True), exists().where(
        Assignment.id == Photo.task_id, Assignment.author_id == Photo.author_id,
        or_(Assignment.author_id == actor.id, Assignment.assignee_id == actor.id)))
    if 'tasks' in employee_sections(actor):
        allowed = or_(allowed, and_(Photo.shared.is_(False), Photo.author_id == actor.id))
    result = await db.scalar(select(Photo.body).where(Photo.id == image_id, allowed))
    if not result:
        raise HTTPException(404, 'Изображение недоступно.')
    return result
