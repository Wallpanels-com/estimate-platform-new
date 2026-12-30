"""HR-only review endpoints; only explicit CV facts can fill missing manual fields."""
import asyncio
import logging
from types import SimpleNamespace
import uuid
from typing import Literal
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, ConfigDict
from sqlalchemy import event, text, update
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import AsyncSessionLocal, get_db
from app.models.hr import Candidate, Vacancy, CandidateAIReview, CandidateAttachment
from app.services import hr_ai, hr_resume
from app.services.hr_outreach import format_outreach

router=APIRouter()
_capacity=asyncio.Semaphore(2)
_refresh_tasks = set()
_log = logging.getLogger(__name__)


def refresh_after_commit(db, ident, author):
    """Start only after PATCH commits. A rollback must never submit a review."""
    if not settings.GROQ_API_KEY:
        return
    session = db.sync_session
    transaction = session.get_transaction()

    @event.listens_for(session, 'after_commit')
    def start(session):
        if session.in_nested_transaction() or session.get_transaction() is not transaction:
            return
        task = asyncio.create_task(_refresh(ident, author))
        _refresh_tasks.add(task)
        task.add_done_callback(_refresh_tasks.discard)


async def _refresh(ident, author):
    # A concurrent foreground review may still be evaluating the previous source.
    # Always re-read committed facts and reuse the regular lock and cache.
    retry_after = 0
    for delay in (0, 2, 6, 12, 15):
        await asyncio.sleep(max(delay, retry_after))
        retry_after = 0
        try:
            async with AsyncSessionLocal.begin() as db:
                await generate(ident, GenerateInput(), db, SimpleNamespace(name=author, email=author))
            return
        except HTTPException as exc:
            if exc.status_code not in (409, 429, 503):
                break
            retry_after = int((exc.headers or {}).get('Retry-After', 0))
            if retry_after > 60:
                break
        except Exception as exc:
            _log.warning('HR review refresh failed (%s)', type(exc).__name__)
            return
    # On next open loadCandidateReview rejects stale results and can retry.
    _log.warning('HR review refresh deferred to the next card opening')


class GenerateInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    refresh: bool=False
    resume_id: uuid.UUID | None = None
class DraftInput(BaseModel):
    model_config=ConfigDict(extra='forbid')
    message: str=Field(min_length=1,max_length=6000)
    expected_updated_at: datetime
    language: Literal['original', 'en'] = 'original'

def output(review, source, candidate=None, job=None):
    if not review:return None
    content=dict(review.content)
    if candidate is not None and job is not None:
        content=hr_ai.present_review(content,candidate,job)
    # Already open tabs still iterate this array until the next reload.
    content['interview_questions']=[]
    original=content.get('message_uk','')
    content['message_uk']=format_outreach(original,source['vacancy'],review.created_by)
    draft=content['message_uk'] if review.message_draft==original else review.message_draft
    english_draft=content.pop('message_draft_en',None)
    return {'resume':bool(source.get('resume_id')),'content':content,'message_draft':draft,'message_draft_en':english_draft,'model':review.model,'created_by':review.created_by,'created_at':review.created_at,'updated_at':review.updated_at,'stale':review.source_hash!=hr_ai.fingerprint(source)}

async def records(db, ident):
    c=await db.get(Candidate,ident)
    if not c:raise HTTPException(404,'Candidate not found.')
    v=await db.get(Vacancy,c.vacancy_id)
    return c,v

@router.get('/candidates/{ident}/ai')
async def get_review(ident:uuid.UUID,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    c,v=await records(db,ident)
    review=await db.get(CandidateAIReview,ident)
    source = await hr_resume.source(db,c,v)
    # A messenger contact may have neither a CV nor professional answers yet.
    ready = bool(source.get('resume_id') or source.get('confirmed') or hr_ai.compact_answers(source['answers']))
    return {'enabled':bool(settings.GROQ_API_KEY), 'ready':ready, 'review':output(review,source,c,v)}

@router.post('/candidates/{ident}/ai')
async def generate(ident:uuid.UUID,body:GenerateInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    # Transaction lock is shared across all workers; duplicate clicks cannot create duplicate API calls.
    locked=(await db.execute(text('SELECT pg_try_advisory_xact_lock(:key)'),{'key':int(ident.hex[:15],16)})).scalar_one()
    if not locked:raise HTTPException(409,'AI review is already being prepared. Reopen the card shortly.')
    c,v=await records(db,ident)
    original=await hr_resume.source(db,c,v)
    source=original
    selected=body.resume_id
    if selected:
        try:
            source=await hr_resume.source(db,c,v,selected=selected)
        except hr_ai.AIUnavailable as e:
            raise HTTPException(e.status,e.message) from None
    extracted={}
    facts={}
    review=await db.get(CandidateAIReview,ident)
    source_hash=hr_ai.fingerprint(source)
    if review and review.source_hash==source_hash and not body.refresh and source==original:return {'enabled':bool(settings.GROQ_API_KEY),'review':output(review,source,c,v)}
    if review and body.refresh and (datetime.now(timezone.utc)-review.created_at).total_seconds()<30:
        raise HTTPException(429,'Please wait 30 seconds before generating a new review.')
    try:
        await asyncio.wait_for(_capacity.acquire(),timeout=0.1)
    except TimeoutError:
        raise HTTPException(429, 'AI is processing other applications. Try again shortly.',
                            headers={'Retry-After': '3'}) from None
    try:
        if 'resume_id' in source:
            enriched = await hr_resume.source(db,c,v,read=True,selected=selected,extracted=extracted,facts=facts)
            if enriched.get('resume_id') != source['resume_id']:
                raise HTTPException(409,'Резюме изменилось.')
            enriched.pop('resume_id')
            content=await hr_ai.generate_review(enriched)
        else:
            content=await hr_ai.generate_review(source)
    except hr_ai.AIUnavailable as e:
        headers = {'Retry-After': str(e.retry_after)} if e.retry_after else None
        raise HTTPException(e.status, e.message, headers=headers) from None
    finally:_capacity.release()
    # Refuse a stale result if another user edited the application/job during generation.
    await db.refresh(c,with_for_update=True);await db.refresh(v)
    if await hr_resume.source(db,c,v)!=original:
        raise HTTPException(409,'Application or requirements changed during analysis. Generate a fresh review.')
    if selected and original.get('resume_id')!=str(selected):
        await db.execute(update(CandidateAttachment).where(CandidateAttachment.candidate_id==ident).values(
            resume=CandidateAttachment.id==selected))
    from app.services.hr_match import match_candidate
    from app.services.hr_scoring import normalized
    additions = {k:value for k,value in extracted.items()
                 if c.source=='Manual' and not normalized(c.answers.get(k))}
    if additions or (facts and facts != c.cv_facts):
        if additions:
            c.answers = {**c.answers,**additions}
        if facts:
            c.cv_facts = facts
        c.score = match_candidate(c,v)['score']
        c.version += 1
        c.updated_by = user.name or user.email
        await db.flush()
        await db.refresh(c)
        source = await hr_resume.source(db,c,v)
        source_hash = hr_ai.fingerprint(source)
    message=format_outreach(content['message_uk'],v.name)
    content['message_uk']=message
    now=datetime.now(timezone.utc)
    if review:
        if review.content.get('message_draft_en'):
            content['message_draft_en']=review.content['message_draft_en']
        # A review must not replace a previous outreach draft or its translation.
        if review.content.get('message_uk'):
            content['message_uk']=review.content['message_uk']
        review.content=content;review.source_hash=source_hash;review.model=settings.HR_AI_MODEL
        review.created_by=user.name or user.email;review.created_at=now;review.updated_at=now
    else:
        review=CandidateAIReview(candidate_id=ident,source_hash=source_hash,content=content,message_draft=message,model=settings.HR_AI_MODEL,created_by=user.name or user.email,created_at=now,updated_at=now)
        db.add(review)
    from app.api.v1.hr import candidate_out
    await db.flush()
    return {'enabled':True,'review':output(review,source,c,v),'profile':candidate_out(c,v)}

@router.patch('/candidates/{ident}/ai/message')
async def save_draft(ident:uuid.UUID,body:DraftInput,db:AsyncSession=Depends(get_db),user=Depends(get_current_user)):
    # Same lock as generation so an edited draft cannot be lost on refresh.
    locked=(await db.execute(text('SELECT pg_try_advisory_xact_lock(:key)'),{'key':int(ident.hex[:15],16)})).scalar_one()
    if not locked:raise HTTPException(409,'AI review is being updated. Try saving your draft shortly.')
    c,v=await records(db,ident);review=await db.get(CandidateAIReview,ident)
    if not review:raise HTTPException(404,'Generate an AI review first.')
    if review.updated_at!=body.expected_updated_at:raise HTTPException(409,'The message changed. Reopen the card before saving; your draft has not been overwritten.')
    if not body.message.strip():raise HTTPException(422,'Enter a message.')
    if body.language=='en':
        review.content={**review.content,'message_draft_en':body.message.strip()}
    else:
        review.message_draft=body.message.strip()
        # An updated original must not keep a stale translated draft.
        review.content={k:v for k,v in review.content.items() if k!='message_draft_en'}
    review.updated_at=datetime.now(timezone.utc)
    await db.flush();return {'enabled':bool(settings.GROQ_API_KEY),'review':output(review,await hr_resume.source(db,c,v),c,v)}
