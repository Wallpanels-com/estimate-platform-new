"""Local estimator writes only. No CRM mutation endpoints."""
import uuid
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import and_, select, func
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.config import settings
from app.models.sales import SalesEstimateDraft as Draft, SalesJob, SalesSync
from app.models.estimate import Estimate
from app.models.user import User
from app.services.sales.store import loc, now, get_record, enqueue, digest, stamp
from app.services.sales.preestimates import queue_draft, internal_note, note_text, refresh_legacy_author

from app.services.page_access import can_use_owner_preview
from app.services.sales.photo_library import library_status
from app.services.sales.ai_usage import usage_status

router=APIRouter(prefix='/sales/preestimates',tags=['AI pre-estimates'],dependencies=[Depends(get_current_user)])


def require_enabled():
    if not settings.SALES_PREESTIMATE_ENABLED:
        raise HTTPException(409,'AI pre-estimates are disabled.')


def automation_state(at):
    """Configuration only. A running worker cannot be inferred from the feature flag."""
    if not settings.SALES_PREESTIMATE_ENABLED:
        return "disabled"
    if not (settings.SALES_SYNC_ENABLED and loc() and settings.SALES_GHL_TOKEN):
        return "sync_paused"
    if not (settings.ACCESS_MANAGER_USER_ID or settings.AGENTATION_USER_ID):
        return "setup"
    if not settings.SALES_PREESTIMATE_GROQ_API_KEY:
        return "provider"
    start = stamp(settings.SALES_PREESTIMATE_START_AT)
    if start is None:
        return "missing_start"
    return "scheduled" if start > at else "enabled"


def pending_state(row, job, automation, at):
    """Expose a known reason or a scheduling fact, never infer a worker failure."""
    if row.status not in ("queued", "error"):
        return None
    if not job:
        return {"reason": "no_job", "next_run": None}
    if automation in ("disabled", "sync_paused", "setup", "provider"):
        return {"reason": "paused", "next_run": None}
    next_run = job.next_run if job.next_run > at else None
    if not row.client_name and row.payload.get("error") == "Waiting for CRM client name.":
        reason = "name" if row.contact_id else "contact"
    elif next_run and job.provider_until == job.next_run and job.provider_error:
        reason = "budget" if job.provider_error.startswith("Daily AI token budget") else "limited"
    elif next_run and job.attempts:
        reason = "retry"
    else:
        reason = "scheduled" if next_run else "due"
    return {"reason": reason, "next_run": next_run}


async def page_jobs(db, rows):
    keys = ["preestimate:" + r.fingerprint for r in rows if r.status in ("queued", "error")]
    if not keys:
        return {}
    query = (
        select(
            SalesJob.key, SalesJob.next_run, SalesJob.attempts,
            SalesSync.next_run.label("provider_until"), SalesSync.error.label("provider_error"),
        )
        .outerjoin(SalesSync, and_(
            SalesSync.location_id == SalesJob.location_id,
            SalesSync.resource == "preestimate_provider",
        ))
        .where(
            SalesJob.location_id == loc(),
            SalesJob.kind == "preestimate",
            SalesJob.key.in_(keys),
        )
        .limit(30)
    )
    return {job.key: job for job in (await db.execute(query)).all()}


@router.get('')
async def listing(contact_id: str | None=Query(None,max_length=64),page:int=Query(1,ge=1),db:AsyncSession=Depends(get_db),user:User=Depends(get_current_user)):
    filters=[Draft.location_id==loc()]
    if not can_use_owner_preview(user):
        filters.append(Draft.source_kind != 'test')
    if contact_id:filters.append(Draft.contact_id==contact_id)
    total=await db.scalar(select(func.count()).select_from(Draft).where(*filters))
    rows=(await db.scalars(select(Draft).where(*filters).order_by(Draft.created_at.desc()).offset((page-1)*30).limit(30))).all()
    jobs = await page_jobs(db, rows)
    at = now()
    automation = automation_state(at)
    ids=[uuid.UUID(r.estimate_id) for r in rows if r.estimate_id]
    estimates={str(e.id):e for e in (await db.scalars(select(Estimate).where(Estimate.id.in_(ids)))).all()} if ids else {}
    return {'test_import_enabled':can_use_owner_preview(user),'enabled':settings.SALES_PREESTIMATE_ENABLED,'automatic_since':settings.SALES_PREESTIMATE_START_AT,
        'automation_state': automation,
        **library_status(),'ai_usage':usage_status(),'total':total,'page':page,'page_size':30,
        'items':[{'id':r.fingerprint,'source_kind':r.source_kind,'source_id':r.source_id,'contact_id':r.contact_id,
            'client_name':r.client_name,'source_text':r.source_text,'status':r.status,
            'estimate_id':r.estimate_id if r.estimate_id in estimates else None,
            'deleted':bool(estimates.get(r.estimate_id) and estimates[r.estimate_id].deleted_at),
            'queue': pending_state(r, jobs.get('preestimate:' + r.fingerprint), automation, at),
            'details':r.payload,'created_at':r.created_at,'updated_at':r.updated_at} for r in rows]}


class TestInput(BaseModel):
    model_config=ConfigDict(extra='forbid',str_strip_whitespace=True)
    client_name:str=Field(min_length=1,max_length=300)
    text:str=Field(min_length=1,max_length=20000)


@router.post('/test',status_code=202)
async def test_note(data:TestInput,db:AsyncSession=Depends(get_db)):
    require_enabled()
    # Repeated submit/reload is the same test, not a second estimate.
    ident=digest([data.client_name,data.text])
    fingerprint=await queue_draft(db,'test',ident,data.text,client_name=data.client_name)
    return {'id':fingerprint}


class SourceInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    kind:Literal['notes','messages']
    id:str=Field(min_length=1,max_length=128)


@router.post('/source',status_code=202)
async def source_note(data:SourceInput,db:AsyncSession=Depends(get_db),user:User=Depends(get_current_user)):
    require_enabled()
    row=await get_record(db,data.kind,data.id)
    if not row or not row.active or not internal_note(data.kind,row.payload):
        raise HTTPException(404,'Internal note not found.')
    fingerprint=await queue_draft(db,data.kind,data.id,note_text(row.payload),row.contact_id)
    receipt=await db.get(Draft,(loc(),fingerprint),with_for_update=True)
    if receipt:
        await refresh_legacy_author(db,receipt,user)
    return {'id':fingerprint}


@router.post('/{fingerprint}/retry',status_code=202)
async def retry(fingerprint:str,db:AsyncSession=Depends(get_db),user:User=Depends(get_current_user)):
    require_enabled()
    receipt=await db.get(Draft,(loc(),fingerprint),with_for_update=True)
    if not receipt or (receipt.source_kind == 'test' and not can_use_owner_preview(user)):
        raise HTTPException(404,'Import not found.')
    if receipt.status!='error':raise HTTPException(409,'Only failed imports can be retried.')
    await enqueue(db,'preestimate',fingerprint,{'fingerprint':fingerprint},priority=30)
    job=await db.get(SalesJob,(loc(),'preestimate:'+fingerprint))
    job.next_run=now();job.attempts=0;job.error=None
    receipt.status='queued';receipt.payload={};receipt.updated_at=now()
    return {'id':fingerprint}
