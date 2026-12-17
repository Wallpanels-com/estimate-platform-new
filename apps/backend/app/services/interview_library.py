"""Lifecycle of HR question recordings. Candidate answer media is separate."""

import logging
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import JSONB

from app.models.interview import Interview, VideoClip, VideoTemplate
from app.services import interview_media

log = logging.getLogger(__name__)


def clips(details):
    return {p["clip"] for p in (details or {}).get("prompts", []) if p.get("clip")}


async def attached(db, ident):
    # Older editors could unlink a recording but leave the clip row behind.
    # A historical UUID alone must not be enough to play or analyse it.
    prompt = {"prompts": [{"clip": str(ident)}]}
    current = select(VideoTemplate.id).where(
        VideoTemplate.details.cast(JSONB).contains(prompt)
    )
    issued = select(Interview.candidate_id).where(
        Interview.invitation.cast(JSONB).contains(prompt)
    )
    return await db.scalar(select(current.exists() | issued.exists()))


async def detach(db, template_id, removed=None):
    """Under the template lock remove explicitly deleted clips from issued copies.

    None means the entire template was deleted. The invitation can still be
    answered using its original question text, including a partially completed one.
    """
    whole = removed is None
    rows = await db.scalars(
        select(Interview)
        .where(Interview.template_id == template_id)
        .order_by(Interview.candidate_id)
        .with_for_update()
    )
    detached = set()
    for row in rows:
        targets = clips(row.invitation)
        if not whole:
            targets &= removed
        if not targets and not whole:
            continue
        if targets:
            row.invitation = {
                **row.invitation,
                "prompts": [
                    {**p, "clip": None, "seconds": 0} if p.get("clip") in targets else p
                    for p in row.invitation["prompts"]
                ],
            }
            detached.update(targets)
        if whole:
            row.template_id = None
        row.revision += 1
    return detached


async def retire(db, removed):
    """Remove only unreferenced question jobs. Never unlink files before commit."""
    paths = []
    if not removed:
        return paths
    await db.flush()
    jobs = await db.scalars(
        select(VideoClip)
        .where(VideoClip.id.in_([UUID(key) for key in removed]), VideoClip.candidate_id.is_(None))
        .order_by(VideoClip.id)
        .with_for_update()
    )
    for job in jobs:
        if not await attached(db, job.id):
            paths.append(interview_media.clip_path(None, job.id))
            await db.delete(job)
    return paths


def unlink_retired(paths):
    for path in paths:
        try:
            path.unlink(missing_ok=True)
        except OSError:
            # The committed removal already prevents playback and transcription.
            log.exception("Could not remove retired interview question %s", path.name)
