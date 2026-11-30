"""Service Agreement endpoints; use the estimate's existing permission/revision guard."""
from copy import deepcopy
from datetime import datetime, timezone
from typing import Annotated, Literal
import tempfile
import uuid
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.models.estimate import Estimate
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
    doc = sa.DocumentDraft.model_validate(current.get('document') or {})
    snapshot = current.get('snapshot') or {}
    baseline = snapshot.get('fingerprints', {}).get(str(est.id))
    if baseline is None and snapshot.get('estimate_id', sa.LEGACY_PROJECT) == str(est.id):
        baseline = snapshot.get('fingerprint')
    return {'id': str(est.id), 'revision': est.revision, 'document': doc.model_dump(mode='json'),
            'template': sa.template(), 'autofilled': bool(current.get('autofill')),
            'snapshot': current.get('snapshot'),
            'source_changed': bool(baseline and baseline != sa.fingerprint(est)),
            'versions': [{'id': v['id'], 'at': v['at'], 'action': v['action']} for v in current.get('versions', [])]}


@router.get('/{estimate_id}/service-agreement')
async def get_agreement(estimate_id: uuid.UUID, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    return response(await load(estimate_id, user, db))


class Save(BaseModel):
    model_config = ConfigDict(extra='forbid')
    document: sa.DocumentDraft
    action: Literal['save', 'autosave', 'fill', 'refresh', 'restore'] = 'save'
    version_id: uuid.UUID | None = None


@router.put('/{estimate_id}/service-agreement')
async def save_agreement(estimate_id: uuid.UUID, data: Save, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    est = await load(estimate_id, user, db)
    old = sa.state(est)
    current = deepcopy(old)
    fresh_snapshot = False
    current['document'] = data.document.model_dump(mode='json')
    if data.action == 'restore':
        saved = next((v for v in old.get('versions', []) if v['id'] == str(data.version_id)), None)
        if not saved:
            raise HTTPException(404, 'Agreement version not found.')
        current = deepcopy(saved['state'])
    try:
        if data.action in ('fill', 'refresh'):
            current = sa.apply_fill(current, est, update=data.action == 'refresh')
        valid = True
        try:
            sa.Document.model_validate(current['document'])
        except ValueError:
            if data.action != 'autosave':
                raise
            # Keep incomplete editing steps (e.g. a temporarily unbalanced schedule).
            # PDF composition still requires a fully validated Document.
            valid = False
        if valid and (data.action == 'refresh' or (current['document']['enabled'] and not current.get('snapshot'))):
            current['snapshot'] = await run_in_threadpool(sa.capture, est, user)
            fresh_snapshot = True
            current['document']['selected'] = {}  # new page indices require a fresh selection
        if valid and current['document']['enabled']:
            snap = current['snapshot']
            for mode in ('pre', 'final'):
                selected = current['document']['selected'].get(mode, list(range(len(snap['pages'][mode]))))
                if data.action != 'autosave' and (not selected or any(i >= len(snap['pages'][mode]) for i in selected)):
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
    # An agreement edit applies to both modes of this one project.
    # Only the agreement payload is shared; prices/items and branch overrides stay intact.
    root_id = est.source_estimate_id or est.id
    result = await db.execute(select(Estimate.id).where(
        (Estimate.id == root_id) | (Estimate.source_estimate_id == root_id)))
    related = [est]
    for ident in result.scalars().all():
        if ident != est.id:
            related.append(await load_estimate(ident, user, db))
    if fresh_snapshot:
        current['snapshot']['fingerprints'] = {str(item.id): sa.fingerprint(item) for item in related}
    for item in related:
        item.pdf_layout = dict(item.pdf_layout or {}) | {sa.KEY: deepcopy(current)}
        touch(item, user)
    await db.commit()
    return response(await load_estimate(est.id, user, db))


class PreviewDraft(BaseModel):
    model_config = ConfigDict(extra='forbid')
    document: sa.Document
    known_pages: list[Annotated[str, StringConstraints(pattern=r'^[a-f0-9]{64}$')]] = Field(default_factory=list, max_length=512)


@router.post('/{estimate_id}/service-agreement/preview')
async def preview_agreement(estimate_id: uuid.UUID, data: sa.Document | PreviewDraft, mode: Literal['pre', 'final'] = 'pre',
                            db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    est = await load(estimate_id, user, db)
    current = sa.state(est)
    draft = data.document if isinstance(data, PreviewDraft) else data
    current['document'] = draft.model_dump(mode='json')
    if not current.get('snapshot'):
        raise HTTPException(422, 'Save with the agreement enabled to prepare the estimate pages first.')
    # Release the read-only preview's row lock before rendering in the background.
    ident, revision = str(est.id), est.revision
    db.info.pop('last_estimate', None)
    await db.rollback()
    temporary = tempfile.TemporaryDirectory(prefix='agreement-preview-')
    try:
        from app.services.flattened_pdf import prepare_pdf, preview_pages
        path = await run_in_threadpool(sa.compose, current, mode, Path(temporary.name)/'agreement.pdf')
        if isinstance(data, PreviewDraft):
            payload = await run_in_threadpool(preview_pages, path, data.known_pages)
            return JSONResponse(payload, headers={'Cache-Control': 'no-store',
                'X-Estimate-ID': ident, 'X-Estimate-Revision': revision},
                background=BackgroundTask(temporary.cleanup))
        path = await run_in_threadpool(prepare_pdf, path, cache_pages=True)
    except Exception:
        temporary.cleanup()
        raise
    return FileResponse(path, media_type='application/pdf', content_disposition_type='inline',
                        headers={'Cache-Control': 'no-store', 'X-Estimate-ID': ident,
                                 'X-Estimate-Revision': revision}, background=BackgroundTask(temporary.cleanup))
