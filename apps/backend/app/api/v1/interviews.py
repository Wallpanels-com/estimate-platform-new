"""Asynchronous interviews. Public clients use scoped links, never a staff session."""
import asyncio
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import hmac
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID, uuid4

import aiofiles
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.hr import Candidate, Vacancy
from app.models.interview import Interview

router = APIRouter(tags=["Video interviews"])
STAFF = "/hr/candidates/{candidate_id}/interview"
PUBLIC = "/interviews"
MAX_BYTES = 32 * 1024 * 1024
PRIVATE = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
CONFLICT = "Interview changed. Refresh and try again."
Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["invite", "share", "revoke_invite", "revoke_viewer"]
    questions: list[Question] | None = Field(default=None, min_length=1, max_length=8)
    revision: int = Field(ge=0)


def token(row: Interview, role: str) -> str | None:
    """The nonce stays server-side. Re-issue invalidates only the selected role."""
    expiry = getattr(row, role + "_until")
    nonce = getattr(row, role + "_nonce")
    if not nonce or not expiry or expiry <= datetime.now(timezone.utc):
        return None
    prefix = f"{role}.{row.candidate_id.hex}"
    message = f"interview:{prefix}:{nonce.hex}:{int(expiry.timestamp())}"
    signature = hmac.new(settings.SECRET_KEY.encode(), message.encode(), sha256).hexdigest()
    return f"{prefix}.{signature}"


async def authorized(db: AsyncSession, request: Request, *, required=None, lock=False):
    # The client reads a URL fragment and passes it in a header, keeping links
    # out of server access logs, query strings, referrers and validation errors.
    supplied = request.headers.get("X-Interview", "")
    error = HTTPException(404, "This link is invalid or has expired.", headers=PRIVATE)
    try:
        role, raw_id, _ = supplied.split(".")
        ident = UUID(hex=raw_id)
    except ValueError:
        raise error from None
    if role not in ("invite", "viewer") or (required and role != required):
        raise error
    row = await db.get(Interview, ident, with_for_update=lock, populate_existing=True)
    expected = token(row, role) if row else None
    if not expected or not supplied.isascii() or not hmac.compare_digest(expected, supplied):
        raise error
    return row, role


def summary(row: Interview | None):
    if row is None:
        return {"questions": [], "answered": 0, "revision": 0}
    return {
        "questions": row.questions,
        "answered": len(row.answers),
        "revision": row.revision,
        "invite": token(row, "invite"),
        "invite_until": row.invite_until,
        "viewer": token(row, "viewer"),
        "viewer_until": row.viewer_until,
    }


async def application(db, ident, lock=False):
    candidate = await db.get(Candidate, ident, with_for_update=lock)
    if candidate is None:
        raise HTTPException(404, "Candidate not found.")
    return candidate


@router.get(STAFF)
async def detail(candidate_id: UUID, response: Response, db: AsyncSession = Depends(get_db),
                 user=Depends(get_current_user)):
    response.headers.update(PRIVATE)
    await application(db, candidate_id)
    return summary(await db.get(Interview, candidate_id))


@router.post(STAFF)
async def change(candidate_id: UUID, body: Change, response: Response, db: AsyncSession = Depends(get_db),
                 user=Depends(get_current_user)):
    response.headers.update(PRIVATE)
    await application(db, candidate_id, True)
    row = await db.get(Interview, candidate_id, with_for_update=True)
    if row is None:
        if body.action != "invite" or not body.questions:
            raise HTTPException(422, "Add interview questions.")
        row = Interview(candidate_id=candidate_id, questions=body.questions, answers=[], revision=0)
        db.add(row)
    if row.revision != body.revision:
        raise HTTPException(409, CONFLICT)
    now = datetime.now(timezone.utc)
    if body.action == "invite":
        if len(row.answers) == len(row.questions) or (row.answers and body.questions != row.questions):
            raise HTTPException(409, CONFLICT)
        if body.questions:
            row.questions = body.questions
        row.invite_nonce = uuid4()
        row.invite_until = now + timedelta(days=7)
    elif body.action == "share":
        if len(row.answers) != len(row.questions):
            raise HTTPException(409, "The interview must be complete before sharing.")
        row.viewer_nonce = uuid4()
        row.viewer_until = now + timedelta(days=3)
    elif body.action == "revoke_viewer":
        row.viewer_nonce = row.viewer_until = None
    else:
        row.invite_nonce = row.invite_until = None
    row.revision += 1
    await db.flush()
    return summary(row)


async def public_status(db, row, role):
    candidate = await application(db, row.candidate_id)
    title = await db.scalar(select(Vacancy.name).where(Vacancy.id == candidate.vacancy_id))
    result = {"role": role, "vacancy": title, "questions": row.questions, "answered": len(row.answers)}
    if role == "viewer":
        result["name"] = candidate.name
    return result


@router.get(PUBLIC)
async def inspect_link(request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers.update(PRIVATE)
    row, role = await authorized(db, request)
    return await public_status(db, row, role)


def media_path(candidate_id, ident):
    return Path(settings.STORAGE_PATH) / "hr-interviews" / str(candidate_id) / str(UUID(str(ident)))


def recording(row, index):
    if not row or not 0 <= index < len(row.answers):
        raise HTTPException(404, "Answer not found.")
    answer = row.answers[index]
    path = media_path(row.candidate_id, answer["id"])
    if not path.is_file():
        raise HTTPException(503, "Recording unavailable.")
    return FileResponse(path, media_type=answer["mime"], headers=PRIVATE)


@router.get(STAFF + "/{index}")
async def staff_video(candidate_id: UUID, index: int, db: AsyncSession = Depends(get_db),
                      user=Depends(get_current_user)):
    return recording(await db.get(Interview, candidate_id), index)


@router.get(PUBLIC + "/{index}")
async def view(index: int, request: Request, db: AsyncSession = Depends(get_db)):
    row, _ = await authorized(db, request, required="viewer")
    return recording(row, index)


def validate_header(mime, head):
    if mime == "video/webm" and head.startswith(b"\x1a\x45\xdf\xa3") and b"webm" in head:
        return
    if mime == "video/mp4" and head[4:8] == b"ftyp":
        return
    raise HTTPException(415, "Record a WebM or MP4 video.")


async def save_recording(request, path, mime):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    size, head = 0, b""
    async with aiofiles.open(path, "xb") as stream:
        async for chunk in request.stream():
            size += len(chunk)
            if size > MAX_BYTES:
                raise HTTPException(413, "Maximum recording size is 32 MB.")
            if len(head) < 128:
                head += chunk[:128 - len(head)]
                if len(head) == 128:
                    validate_header(mime, head)
            await stream.write(chunk)
    if size < 1024:
        raise HTTPException(422, "Recording too short.")
    return size


# Bound temporary disk usage and concurrent uploads per worker. Only one
# submission per question may be committed, even across tabs or workers.
_uploads = asyncio.Semaphore(8)


@router.post(PUBLIC + "/{index}", status_code=201)
async def submit(index: int, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers.update(PRIVATE)
    row, _ = await authorized(db, request, required="invite")
    if index != len(row.answers) or index >= len(row.questions):
        raise HTTPException(409, CONFLICT)
    mime = request.headers.get("content-type", "").partition(";")[0].lower()
    if mime not in {"video/webm", "video/mp4"}:
        raise HTTPException(415, "Record a WebM or MP4 video.")
    if request.headers.get("content-length", "").isdigit() and int(request.headers["content-length"]) > MAX_BYTES:
        raise HTTPException(413, "Maximum recording size is 32 MB.")
    ident = uuid4()
    path = media_path(row.candidate_id, ident)
    await db.rollback()  # release the connection before reading a potentially slow upload
    if _uploads.locked():
        raise HTTPException(429, "Retry the upload shortly.")
    async with _uploads:
        try:
            async with asyncio.timeout(150):
                size = await save_recording(request, path, mime)
            row, role = await authorized(db, request, required="invite", lock=True)
            if index != len(row.answers) or index >= len(row.questions):
                raise HTTPException(409, CONFLICT)
            row.answers = [*row.answers, {"id": str(ident), "mime": mime, "size": size,
                                          "at": datetime.now(timezone.utc).isoformat()}]
            row.revision += 1
            result = await public_status(db, row, role)
            await db.flush()
        except FileExistsError:
            raise
        except TimeoutError:
            path.unlink(missing_ok=True)
            raise HTTPException(408, "Upload timed out.") from None
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        # A lost acknowledgement can follow a successful commit. Keep the recording.
        await db.commit()
        return result
