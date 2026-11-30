"""Private pilot endpoints; uses the estimate's existing permission/revision guard."""
from copy import deepcopy
from datetime import datetime, timezone
from typing import Literal
import tempfile
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.background import BackgroundTask
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.api.v1.estimates import load_estimate, touch
from app.core.database import get_db
from app.core.estimate_routes import EstimateRoute
from app.models.user import User
from app.services import service_agreement as sa

router = APIRouter(prefix='/estimates', tags=['service-agreement'], route_class=EstimateRoute)


async def load(ident, user, db):
    if not sa.available(user):
        raise HTTPException(404, 'Service Agreement is not available.')
    est = await load_estimate(ident, user, db)
    if est.deleted_at or not sa.available(user, est):
        raise HTTPException(404, 'Service Agreement is not available for this estimate.')
    return est


def response(est):
    current = sa.state(est)
    doc = sa.Document.model_validate(current.get('document') or {})
    return {'id': str(est.id), 'revision': est.revision, 'document': doc.model_dump(mode='json'),
            'template': sa.template(), 'autofilled': bool(current.get('autofill')),
            'snapshot': current.get('snapshot'),
            'source_changed': bool(current.get('snapshot') and current['snapshot']['fingerprint'] != sa.fingerprint(est)),
            'versions': [{'id': v['id'], 'at': v['at'], 'action': v['action']} for v in current.get('versions', [])]}


@router.get('/{estimate_id}/service-agreement')
async def get_agreement(estimate_id: uuid.UUID, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    return response(await load(estimate_id, user, db))


class Save(BaseModel):
    model_config = ConfigDict(extra='forbid')
    document: sa.Document
    action: Literal['save', 'fill', 'refresh', 'restore'] = 'save'
    version_id: uuid.UUID | None = None


@router.put('/{estimate_id}/service-agreement')
async def save_agreement(estimate_id: uuid.UUID, data: Save, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    est = await load(estimate_id, user, db)
    old = sa.state(est)
    current = deepcopy(old)
    current['document'] = data.document.model_dump(mode='json')
    if data.action == 'restore':
        saved = next((v for v in old.get('versions', []) if v['id'] == str(data.version_id)), None)
        if not saved:
            raise HTTPException(404, 'Agreement version not found.')
        current = deepcopy(saved['state'])
    try:
        if data.action in ('fill', 'refresh'):
            current = sa.apply_fill(current, est, update=data.action == 'refresh')
        if data.action == 'refresh' or (current['document']['enabled'] and not current.get('snapshot')):
            current['snapshot'] = await run_in_threadpool(sa.capture, est, user)
            current['document']['selected'] = {}  # new page indices require a fresh selection
        sa.Document.model_validate(current['document'])
        if current['document']['enabled']:
            snap = current['snapshot']
            for mode in ('pre', 'final'):
                selected = current['document']['selected'].get(mode, list(range(len(snap['pages'][mode]))))
                if not selected or any(i >= len(snap['pages'][mode]) for i in selected):
                    raise ValueError('Select at least one valid estimate page for each PDF type.')
    except (ValueError, RuntimeError) as error:
        raise HTTPException(422, str(error)) from error
    versions = deepcopy(old.get('versions', []))
    if old.get('document'):
        versions.insert(0, {'id': str(uuid.uuid4()), 'at': old.get('saved_at', datetime.now(timezone.utc).isoformat()),
                           'action': old.get('action', 'save'), 'state': {k: v for k, v in old.items() if k != 'versions'}})
    current['versions'] = versions[:10]
    current['saved_at'] = datetime.now(timezone.utc).isoformat()
    current['action'] = data.action
    est.pdf_layout = dict(est.pdf_layout or {}) | {sa.KEY: current}
    touch(est, user)
    await db.commit()
    return response(est)


@router.post('/{estimate_id}/service-agreement/preview')
async def preview_agreement(estimate_id: uuid.UUID, data: sa.Document, mode: Literal['pre', 'final'] = 'pre',
                            db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    est = await load(estimate_id, user, db)
    current = sa.state(est)
    current['document'] = data.model_dump(mode='json')
    if not current.get('snapshot'):
        raise HTTPException(422, 'Save with the agreement enabled to prepare the estimate pages first.')
    temporary = tempfile.TemporaryDirectory(prefix='agreement-preview-')
    try:
        from app.services.flattened_pdf import prepare_pdf
        path = await run_in_threadpool(sa.compose, current, mode, Path(temporary.name)/'agreement.pdf')
        path = await run_in_threadpool(prepare_pdf, path)
    except Exception:
        temporary.cleanup()
        raise
    return FileResponse(path, media_type='application/pdf', content_disposition_type='inline',
                        headers={'Cache-Control':'no-store'}, background=BackgroundTask(temporary.cleanup))
