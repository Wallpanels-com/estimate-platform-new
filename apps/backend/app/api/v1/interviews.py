"""Asynchronous interviews. Public clients use scoped links, never a staff session."""

import asyncio
import base64
import hmac
import json
import os
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from typing import Annotated, Literal
from uuid import UUID, uuid4

import aiofiles
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.hr import PRACTICE_VACANCY, Candidate, Vacancy
from app.models.interview import Interview, InterviewReview, VideoClip, VideoTemplate
from app.services import interview_library
from app.services import interview_media as media
from app.services.page_access import can_use_owner_preview, can_use_recruitment_pilot

router = APIRouter(tags=["Video interviews"])
STAFF = "/hr/candidates/{candidate_id}/interview"
PUBLIC = "/interviews"
MAX_BYTES = 32 * 1024 * 1024
AnswerSeconds = Literal[180, 240, 300, 480]
DEFAULT_SECONDS = 180
PRIVATE = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"}
CONFLICT = "Interview changed. Refresh and try again."
Question = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)
]


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid")
    action: Literal["invite", "share", "revoke_invite", "revoke_viewer", "revoke_temporary_viewer"]
    questions: list[Question] | None = Field(default=None, min_length=1, max_length=8)
    answer_seconds: list[AnswerSeconds] | None = Field(default=None, min_length=1, max_length=8)
    template_id: UUID | None = None
    template_revision: int | None = None
    revision: int = Field(ge=0)


# Owner preview links have a separate revocation key. Shared staff links retain
# their original lifetime and stay independent of the owner's private trial.
OWNER_VIEWER = "_owner_viewer"
VIEW_POLICY = "video-v2-until-revoked"


def token(row: Interview, role: str, *, legacy=False, compact=None, personal=False) -> str | None:
    """The nonce stays server-side. Re-issue invalidates only the selected role."""
    if personal:
        stored = (row.invitation or {}).get(OWNER_VIEWER)
        if role != "viewer" or not stored or legacy:
            return None
        nonce = UUID(stored)
        deadline = "until-revoked"
    else:
        expiry = getattr(row, role + "_until")
        nonce = getattr(row, role + "_nonce")
        if not nonce or not expiry or expiry <= datetime.now(UTC):
            return None
        deadline = str(int(expiry.timestamp()))
    prefix = f"{role}.{row.candidate_id.hex}"
    message = f"interview:{prefix}:{nonce.hex}:{deadline}"
    signature = hmac.new(
        settings.SECRET_KEY.encode(), message.encode(), sha256
    ).digest()
    if legacy:
        return f"{prefix}.{signature.hex()}"
    if role == "invite" and (compact if compact is not None else getattr(row, "invite_fingerprint", None)):
        return "i" + base64.urlsafe_b64encode(signature[:16]).decode("ascii").rstrip("=")
    # 16 bytes for indexed lookup plus a 128-bit role/expiry-bound tag.
    raw = row.candidate_id.bytes + signature[:16]
    return role[0] + base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


async def authorized(db: AsyncSession, request: Request, *, required=None, lock=False):
    # The client reads a URL fragment and passes it in a header, keeping links
    # out of server access logs, query strings, referrers and validation errors.
    supplied = request.headers.get("X-Interview", "")
    error = HTTPException(404, "This link is invalid or has expired.", headers=PRIVATE)
    legacy = "." in supplied
    compact = len(supplied) == 23 and supplied.startswith("i") and supplied.isascii()
    try:
        if legacy:
            role, raw_id, _ = supplied.split(".")
            ident = UUID(hex=raw_id)
        elif compact:
            role = "invite"
            ident = await db.scalar(select(Interview.candidate_id).where(
                Interview.invite_fingerprint == sha256(supplied.encode()).hexdigest()
            ))
            if ident is None:
                raise error
        elif len(supplied) == 44 and supplied[0] in "iv":
            role = "invite" if supplied[0] == "i" else "viewer"
            raw = base64.b64decode(supplied[1:] + "=", altchars=b"-_", validate=True)
            ident = UUID(bytes=raw[:16])
        else:
            raise error
    except ValueError:
        raise error from None
    if role not in ("invite", "viewer") or (required and role != required):
        raise error
    row = await db.get(Interview, ident, with_for_update=lock, populate_existing=True)
    expected = token(row, role, legacy=legacy, compact=compact) if row else None
    if not supplied.isascii():
        raise error
    if not expected or not hmac.compare_digest(expected, supplied):
        if not row or role != "viewer" or legacy:
            raise error
        personal = token(row, "viewer", personal=True)
        if not personal or not hmac.compare_digest(personal, supplied):
            raise error
    return row, role


def require_interview_pilot(user=Depends(get_current_user)):
    if not can_use_recruitment_pilot(user):
        raise HTTPException(403, "Interview preview is restricted.")
    return user


def check_interview_access(row, user):
    # invited_at is populated exclusively for sessions issued in the private pilot.
    if row and row.invited_at:
        require_interview_pilot(user)


def progress(answers):
    # One slot per question, including explicit skips. Positions are immutable.
    return {
        "answered": len(answers),
        "skipped": [i for i, item in enumerate(answers) if item.get("skipped")],
    }


def answer_limits(row):
    details = row.invitation or {}
    if "answer_seconds" in details:
        return details["answer_seconds"]  # questions authored directly on the candidate
    prompts = answer_prompts(details)
    if prompts:
        return [p.get("answer_seconds", DEFAULT_SECONDS) for p in prompts]
    return [DEFAULT_SECONDS] * len(row.questions)


async def summary(row: Interview | None, db, user):
    if row is None:
        return {"questions": [], "answer_seconds": [], **progress([]), "revision": 0}
    preview = can_use_owner_preview(user)
    personal = token(row, "viewer", personal=True) if preview else None
    temporary = token(row, "viewer")
    read = row.reviewed_at
    if not read and row.completed_at and row.invited_at:
        receipt = await db.get(InterviewReview, (row.candidate_id, user.id))
        read = receipt.reviewed_at if receipt else None
    return {
        "questions": row.questions,
        **progress(row.answers),
        "answer_seconds": answer_limits(row),
        "revision": row.revision,
        "invitation": {k: v for k, v in row.invitation.items()
                       if k not in (OWNER_VIEWER, "recording_policy")}
                      if answer_prompts(row.invitation) else None,
        "template_id": row.template_id,
        "clips": [a.get("id") if a.get("consent") else None for a in row.answers],
        "invited_at": row.invited_at,
        "sent_at": row.sent_at,
        "opened_at": row.opened_at,
        "started_at": row.started_at,
        "completed_at": row.completed_at,
        "reviewed_at": read,
        "invite": token(row, "invite"),
        "invite_until": row.invite_until,
        "viewer": personal if preview else temporary,
        "viewer_until": None if preview else row.viewer_until,
        **({"viewer_indefinite": bool(personal),
            "temporary_viewer_until": row.viewer_until if temporary else None,
            "temporary_consent": any(not a.get("skipped") and a.get("consent") != VIEW_POLICY
                                     for a in row.answers)} if preview else {}),
    }


async def application(db, ident, lock=False):
    candidate = await db.get(Candidate, ident, with_for_update=lock)
    if candidate is None:
        raise HTTPException(404, "Candidate not found.")
    return candidate


@router.get(STAFF)
async def detail(
    candidate_id: UUID,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    response.headers.update(PRIVATE)
    await application(db, candidate_id)
    row = await db.get(Interview, candidate_id)
    check_interview_access(row, user)
    return await summary(row, db, user)


@router.post(STAFF)
async def change(
    candidate_id: UUID,
    body: Change,
    response: Response,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    response.headers.update(PRIVATE)
    candidate = await application(db, candidate_id, True)
    if body.answer_seconds is not None and (
        body.action != "invite" or body.template_id or not body.questions
        or len(body.answer_seconds) != len(body.questions)
    ):
        raise HTTPException(422, "Provide one answer duration per custom question.")
    template = None
    if body.template_id:
        require_interview_pilot(user)
        # Serialize invitation snapshots with removal of attached question videos.
        template = await db.get(VideoTemplate, body.template_id, with_for_update=True)
        if (
            body.action != "invite"
            or not template
            or template.details.get("draft")
            or not template.details["active"]
            or template.revision != body.template_revision
            or template.vacancy_id != candidate.vacancy_id
        ):
            raise HTTPException(409, CONFLICT)
        body.questions = [p["text"] or p.get("name") or f"#{i + 1}"
                          for i, p in enumerate(answer_prompts(template.details))]
    row = await db.get(Interview, candidate_id, with_for_update=True)
    check_interview_access(row, user)
    if (row and can_use_recruitment_pilot(user) and not row.invited_at
            and body.action == "invite" and (row.answers or (row.invite_nonce and row.invite_until and row.invite_until > datetime.now(UTC)))):
        raise HTTPException(409, "Existing interview in progress. Use a different application for testing.")
    if row is None:
        if body.action != "invite" or not body.questions:
            raise HTTPException(422, "Add interview questions.")
        row = Interview(
            candidate_id=candidate_id, questions=body.questions, answers=[], revision=0
        )
        db.add(row)
    if row.revision != body.revision:
        raise HTTPException(409, CONFLICT)
    now = datetime.now(UTC)
    if body.action == "invite":
        if len(row.answers) == len(row.questions) or (
            row.answers and (
                template or body.questions != row.questions
                or (body.answer_seconds and body.answer_seconds != answer_limits(row))
            )
        ):
            raise HTTPException(409, CONFLICT)
        if body.questions:
            row.questions = body.questions
        if not row.answers and (body.questions or template):
            row.template_id = template.id if template else None
            row.invitation = template.details if template else None
            if body.answer_seconds:
                row.invitation = {"answer_seconds": body.answer_seconds}
            if can_use_owner_preview(user):
                row.invitation = {**(row.invitation or {}), "recording_policy": VIEW_POLICY}
            row.invited_at = now if can_use_recruitment_pilot(user) else None
            row.opened_at = row.sent_at = row.started_at = None
        row.invite_nonce = uuid4()
        row.invite_until = now + timedelta(days=7)
        row.invite_fingerprint = sha256(token(row, "invite", compact=True).encode()).hexdigest()
    elif body.action == "share":
        if len(row.answers) != len(row.questions):
            raise HTTPException(409, "The interview must be complete before sharing.")
        if can_use_owner_preview(user):
            row.invitation = {**(row.invitation or {}), OWNER_VIEWER: uuid4().hex}
        else:
            row.viewer_nonce = uuid4()
            row.viewer_until = now + timedelta(days=3)
    elif body.action == "revoke_viewer" and can_use_owner_preview(user):
        row.invitation = {k: v for k, v in (row.invitation or {}).items() if k != OWNER_VIEWER} or None
    elif body.action in ("revoke_viewer", "revoke_temporary_viewer"):
        if body.action == "revoke_temporary_viewer" and not can_use_owner_preview(user):
            raise HTTPException(403, "Owner preview only.", headers=PRIVATE)
        row.viewer_nonce = row.viewer_until = None
    else:
        row.invite_nonce = row.invite_until = row.invite_fingerprint = None
    row.revision += 1
    await db.flush()
    return await summary(row, db, user)


def answer_prompts(details):
    # Existing invitations have no kind. Their answer indices must never change.
    return [p for p in (details or {}).get("prompts", []) if p.get("kind") != "welcome"]


async def public_status(db, row, role):
    candidate = await application(db, row.candidate_id)
    title = await db.scalar(
        select(Vacancy.name).where(Vacancy.id == candidate.vacancy_id)
    )
    result = {
        "role": role,
        "vacancy": title,
        "questions": row.questions,
        **progress(row.answers),
    }
    if row.invited_at:
        result["consent_required"] = True
        if role == "invite" and (row.invitation or {}).get("recording_policy") == VIEW_POLICY:
            result["recording_policy"] = VIEW_POLICY
    prompts = answer_prompts(row.invitation)
    if row.invitation:
        result["blocks"] = [
            {
                "name": prompts[i].get("name", "") if prompts else "",
                "text": prompts[i]["text"] if prompts else row.questions[i],
                "answer_seconds": seconds,
            }
            for i, seconds in enumerate(answer_limits(row))
        ]
    if prompts:
        welcome = next((p for p in row.invitation["prompts"] if p.get("kind") == "welcome"), None)
        if welcome and (welcome["text"] or welcome.get("clip")):
            result["welcome"] = {"name": welcome.get("name", ""), "text": welcome["text"],
                                 "video": bool(welcome.get("clip"))}
        result.update(
            title=row.invitation["title"],
            preview=row.invitation["preview"],
            videos=[bool(p.get("clip") or p.get("practice")) for p in prompts],
        )
    if role == "viewer":
        result["name"] = candidate.name
    return result


@router.get(PUBLIC)
async def inspect_link(
    request: Request, response: Response, db: AsyncSession = Depends(get_db)
):
    response.headers.update(PRIVATE)
    row, role = await authorized(db, request, lock=True)
    if row.invited_at and role == "invite" and row.opened_at is None:
        row.opened_at = media.now()
    return await public_status(db, row, role)


@router.post(PUBLIC + "/consent", status_code=204)
async def consent(request: Request, db: AsyncSession = Depends(get_db)):
    row, _ = await authorized(db, request, required="invite", lock=True)
    if not row.invited_at:
        raise HTTPException(404, "No consent step for this link.")
    policy = (row.invitation or {}).get("recording_policy", "video-v1")
    if request.headers.get("X-Interview-Consent") != policy or len(
        row.answers
    ) >= len(row.questions):
        raise HTTPException(422, "Confirm recording consent first.")
    row.opened_at = row.opened_at or media.now()
    row.started_at = row.started_at or media.now()
    return Response(status_code=204, headers=PRIVATE)


def media_path(candidate_id, ident):
    return (
        Path(settings.STORAGE_PATH)
        / "hr-interviews"
        / str(candidate_id)
        / str(UUID(str(ident)))
    )


def recording(row, index):
    if not row or not 0 <= index < len(row.answers):
        raise HTTPException(404, "Answer not found.")
    answer = row.answers[index]
    if answer.get("skipped"):
        raise HTTPException(404, "Question skipped.")
    path = media_path(row.candidate_id, answer["id"])
    if not path.is_file():
        raise HTTPException(503, "Recording unavailable.")
    return FileResponse(path, media_type=answer["mime"], headers=PRIVATE)


@router.get(STAFF + "/{index}")
async def staff_video(
    candidate_id: UUID,
    index: int,
    db: AsyncSession = Depends(get_db),
    user=Depends(get_current_user),
):
    row = await db.get(Interview, candidate_id)
    check_interview_access(row, user)
    return recording(row, index)


@router.post(STAFF + "/reviewed", status_code=204)
async def reviewed(
    candidate_id: UUID,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_interview_pilot),
):
    row = await db.get(Interview, candidate_id, with_for_update=True)
    if not row:
        raise HTTPException(404, "Interview not found.")
    if row.completed_at and not row.reviewed_at:
        await db.execute(insert(InterviewReview).values(
            candidate_id=row.candidate_id, reviewer_id=user.id, reviewed_at=media.now(),
        ).on_conflict_do_nothing())
    return Response(status_code=204, headers=PRIVATE)


@router.get(PUBLIC + "/{index}")
async def view(index: int, request: Request, db: AsyncSession = Depends(get_db)):
    row, _ = await authorized(db, request, required="viewer")
    return recording(row, index)


def validate_header(mime, head):
    if (
        mime == "video/webm"
        and head.startswith(b"\x1a\x45\xdf\xa3")
        and b"webm" in head
    ):
        return
    if mime == "video/mp4" and head[4:8] == b"ftyp":
        return
    raise HTTPException(415, "Record a WebM or MP4 video.")


def check_size(size, max_bytes):
    if size > max_bytes:
        raise HTTPException(413, f"Maximum recording size is {max_bytes // 1024**2} MB.")


async def save_recording(request, path, mime, max_bytes):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    size, head = 0, b""
    async with aiofiles.open(path, "xb") as stream:
        async for chunk in request.stream():
            size += len(chunk)
            check_size(size, max_bytes)
            if len(head) < 128:
                head += chunk[: 128 - len(head)]
                if len(head) == 128:
                    validate_header(mime, head)
            await stream.write(chunk)
    if size < 1024:
        raise HTTPException(422, "Recording too short.")
    return size


# Bound temporary disk usage and concurrent uploads per worker. Only one
# submission per question may be committed, even across tabs or workers.
_uploads = asyncio.Semaphore(8)


def require_next(row, index):
    if index != len(row.answers) or index >= len(row.questions):
        raise HTTPException(409, CONFLICT)
    if row.invited_at and not row.started_at:
        raise HTTPException(403, "Confirm recording consent first.")


def append_answer(row, answer, now):
    row.answers = [*row.answers, {**answer, "at": now.isoformat()}]
    if row.invited_at and len(row.answers) == len(row.questions):
        row.completed_at = now
    row.revision += 1


@router.post(PUBLIC + "/{index}/skip", status_code=201)
async def skip(index: int, request: Request, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers.update(PRIVATE)
    row, role = await authorized(db, request, required="invite", lock=True)
    require_next(row, index)
    append_answer(row, {"skipped": True}, media.now())
    await db.flush()
    return await public_status(db, row, role)


async def check_duration(path, mime, seconds):
    # MediaRecorder can omit duration metadata. Read packet timestamps without
    # transcoding, before acquiring any database lock. Force local media only.
    process = await asyncio.create_subprocess_exec(
        "ffmpeg", "-nostdin", "-v", "error", "-stats_period", "600", "-progress", "pipe:1",
        "-max_alloc", "33554432", "-protocol_whitelist", "file,pipe", "-threads", "1",
        "-f", "matroska" if mime == "video/webm" else "mov", "-i", str(path),
        "-map", "0:v:0", "-map", "0:a:0", "-c", "copy", "-f", "null", "-",
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        env={"PATH": os.environ["PATH"]},
    )
    try:
        output, _ = await asyncio.wait_for(process.communicate(), timeout=15)
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    elapsed = max((int(v) for k, _, v in (line.partition(b"=") for line in output.splitlines())
                   if k == b"out_time_us" and v.isdigit()), default=0)
    if process.returncode or not elapsed:
        raise HTTPException(422, "Record video with microphone audio.")
    # Allow for the recorder stop event and the final encoded packet.
    if elapsed > (seconds + 2) * 1_000_000:
        raise HTTPException(422, "Answer exceeds the time limit.")


@router.post(PUBLIC + "/{index}", status_code=201)
async def submit(
    index: int, request: Request, response: Response, db: AsyncSession = Depends(get_db)
):
    response.headers.update(PRIVATE)
    row, _ = await authorized(db, request, required="invite")
    require_next(row, index)
    seconds = answer_limits(row)[index]
    max_bytes = {180: MAX_BYTES, 240: 48 * 1024**2, 300: 64 * 1024**2, 480: 96 * 1024**2}[seconds]
    mime = request.headers.get("content-type", "").partition(";")[0].lower()
    if mime not in {"video/webm", "video/mp4"}:
        raise HTTPException(415, "Record a WebM or MP4 video.")
    if request.headers.get("content-length", "").isdigit():
        check_size(int(request.headers["content-length"]), max_bytes)
    ident = uuid4()
    path = media_path(row.candidate_id, ident)
    await (
        db.rollback()
    )  # release the connection before reading a potentially slow upload
    if _uploads.locked():
        raise HTTPException(429, "Retry the upload shortly.")
    async with _uploads:
        try:
            async with asyncio.timeout(300):
                size = await save_recording(request, path, mime, max_bytes)
                await check_duration(path, mime, seconds)
            row, role = await authorized(db, request, required="invite", lock=True)
            require_next(row, index)
            answer = {"id": str(ident), "mime": mime, "size": size}
            if row.invited_at:
                answer.update(consent=(row.invitation or {}).get("recording_policy", "video-v1"),
                              consented_at=row.started_at.isoformat())
                media.queue(
                    db, ident, row.candidate_id, row.questions[index], size, mime
                )
            append_answer(row, answer, media.now())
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
        media.wake()
        return result


LIB = "/hr/video-interviews"


class Prompt(BaseModel):
    kind: Literal["question", "welcome"] = "question"
    name: str = Field(default="", max_length=120)
    text: str = Field(default="", max_length=5000)
    clip: UUID | None = None
    seconds: int = Field(ge=0, le=180, default=0)
    answer_seconds: AnswerSeconds = DEFAULT_SECONDS


class Template(BaseModel):
    # One-shot command, never part of an invitation or future edits.
    remove_clips: list[UUID] = Field(default_factory=list, max_length=8, exclude=True)
    id: UUID
    vacancy_id: UUID
    revision: int = Field(ge=0)
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=120)
    ] = ""
    description: str = Field(max_length=1000, default="")
    instructions: str = Field(max_length=1500, default="")
    prompts: list[Prompt] = Field(min_length=1, max_length=8)
    preview: bool = True
    active: bool = True


class RecordingDraft(Template):
    # The first take can precede the title and the question text.
    draft: Literal[True]
    # Only a new take confirmed in the recorder may start analysis before publication.
    transcribe: bool = Field(default=False, strict=True, exclude=True)
    active: Literal[False]


def template_info(t):
    return {
        **t.details,
        "id": t.id,
        "revision": t.revision,
        "vacancy_id": t.vacancy_id,
        "created_at": t.created_at,
    }


PRACTICE_VIDEO = Path(__file__).resolve().parents[2] / "data" / "Interview.mp4"


@router.get(LIB + "/practice/question")
async def practice_preview(user=Depends(require_interview_pilot)):
    return FileResponse(PRACTICE_VIDEO, media_type="video/mp4", headers=PRIVATE)


@router.get(LIB + "/practice/preview")
async def owner_practice_link(
    response: Response, db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)
):
    """Resume the owner's last issued test. Never issue or renew an invitation here."""
    if not can_use_owner_preview(user):
        raise HTTPException(403, "Owner preview only.", headers=PRIVATE)
    response.headers.update(PRIVATE)
    row = await db.scalar(
        select(Interview).join(Candidate, Candidate.id == Interview.candidate_id)
        .where(
            Candidate.vacancy_id == PRACTICE_VACANCY,
            Candidate.source == "interview-practice",
            Candidate.updated_by == str(user.id),
            Interview.invited_at.is_not(None),
        )
        .order_by(Interview.invited_at.desc(), Interview.candidate_id)
        .limit(1)
    )
    invite = token(row, "invite") if row else None
    if not invite:
        raise HTTPException(404, "Practice invitation unavailable.", headers=PRIVATE)
    return {"invite": invite}


@router.post(LIB + "/practice")
async def practice(response: Response, db: AsyncSession = Depends(get_db),
                   user=Depends(require_interview_pilot)):
    """Issue a real candidate link without using a person's application or sending mail."""
    response.headers.update(PRIVATE)
    if not PRACTICE_VIDEO.is_file():
        raise HTTPException(503, "Practice video unavailable.")
    await db.execute(insert(Vacancy).values(
        id=PRACTICE_VACANCY, name="Пробное интервью", archived=True
    ).on_conflict_do_nothing(index_elements=[Vacancy.id]))
    # Serialize repeat clicks. A completed attempt is never overwritten.
    await db.get(Vacancy, PRACTICE_VACANCY, with_for_update=True)
    owner = str(user.id)
    current = await db.scalar(
        select(Interview).join(Candidate, Candidate.id == Interview.candidate_id)
        .where(Candidate.vacancy_id == PRACTICE_VACANCY, Candidate.updated_by == owner,
               Interview.completed_at.is_(None), Interview.invite_until > media.now())
        .order_by(Interview.invited_at.desc()).limit(1).with_for_update(of=Interview)
    )
    if not current:
        person = Candidate(vacancy_id=PRACTICE_VACANCY, hidden=True,
                           name=(user.name or "HR")[:240], updated_by=owner,
                           fingerprint=uuid4().hex, source="interview-practice")
        db.add(person)
        await db.flush()
        question = "Расскажите о проекте, которым вы гордитесь. Что сделали лично вы и как оценили результат?"
        now = media.now()
        current = Interview(
            candidate_id=person.id, questions=[question], answers=[], revision=1,
            invited_at=now, invite_nonce=uuid4(), invite_until=now + timedelta(days=7),
            invitation=dict(title="Ваш проект", description="Пробная запись. Ответ увидит команда подбора.",
                            instructions="", preview=True,
                            **({"recording_policy": VIEW_POLICY} if can_use_owner_preview(user) else {}),
                            prompts=[dict(name="Личный вклад", text=question, seconds=20, practice=True)]),
        )
        current.invite_fingerprint = sha256(token(current, "invite", compact=True).encode()).hexdigest()
        db.add(current)
        await db.flush()
    return {"invite": token(current, "invite"), "until": current.invite_until}


def personal_review(user):
    # Existing globally reviewed sessions remain read. New receipts belong to one reviewer.
    return func.coalesce(
        Interview.reviewed_at,
        select(InterviewReview.reviewed_at).where(
            InterviewReview.candidate_id == Interview.candidate_id,
            InterviewReview.reviewer_id == user.id,
        ).scalar_subquery(),
    )


@router.get(LIB + "/badge")
async def badge(db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)):
    return {
        "pending": await db.scalar(
            select(func.count())
            .select_from(Interview)
            .where(Interview.completed_at.is_not(None), personal_review(user).is_(None))
        )
    }


@router.get(LIB)
async def library(response: Response, db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)):
    response.headers.update(PRIVATE)
    templates = (
        await db.scalars(
            select(VideoTemplate).order_by(VideoTemplate.created_at.desc())
        )
    ).all()
    stats = {
        k: {"sent": sent, "completed": completed}
        for k, sent, completed in await db.execute(
            select(
                Interview.template_id,
                func.count(Interview.sent_at),
                func.count(Interview.completed_at),
            ).group_by(Interview.template_id)
        )
    }
    return [
        {**template_info(t), **stats.get(t.id, {"sent": 0, "completed": 0})}
        for t in templates
    ]


def can_remove_session(vacancy_id, owner, user):
    # Practice links are personal. Other candidate submissions are shared by HR.
    return vacancy_id != PRACTICE_VACANCY or owner == str(user.id)


def removable(answers, until):
    return bool(answers) or not until or until <= media.now()


@router.get(LIB + "/sessions")
async def sessions(
    response: Response,
    page: int = Query(1, ge=1),
    pending: bool = False,
    db: AsyncSession = Depends(get_db),
    user=Depends(require_interview_pilot),
):
    response.headers.update(PRIVATE)
    query = (
        select(
            Candidate.id,
            Candidate.name,
            Vacancy.name,
            Interview.template_id,
            Interview.invitation["title"].as_string(),
            Interview.invited_at,
            Interview.sent_at,
            Interview.opened_at,
            Interview.started_at,
            Interview.completed_at,
            personal_review(user),
            Interview.answers,
            Interview.questions,
            Interview.invite_until,
            Interview.revision,
            Candidate.vacancy_id,
            Candidate.updated_by,
        )
        .select_from(Interview)
        .join(Candidate, Candidate.id == Interview.candidate_id)
        .join(Vacancy, Vacancy.id == Candidate.vacancy_id)
        .where(Interview.invited_at.is_not(None))
    )
    if pending:
        query = query.where(
            Interview.completed_at.is_not(None), personal_review(user).is_(None)
        )
    rows = (
        await db.execute(
            query.order_by(
                Interview.completed_at.desc().nullslast(),
                Interview.invited_at.desc().nullslast(),
                Candidate.id,
            )
            .limit(26)
            .offset(25 * (page - 1))
        )
    ).all()
    return {
        "more": len(rows) > 25,
        "items": [
            {
                "id": cid,
                "name": name,
                "vacancy": vacancy,
                "template_id": tid,
                "title": title,
                "invited_at": invited,
                "sent_at": sent,
                "opened_at": opened,
                "started_at": started,
                "completed_at": done,
                "reviewed_at": review,
                **progress(answers),
                "total": len(questions),
                "invite_until": until,
                "revision": revision,
                "practice": vacancy_id == PRACTICE_VACANCY,
                "can_delete": removable(answers, until) and can_remove_session(vacancy_id, owner, user),
            }
            for (
                cid, name, vacancy, tid, title, invited, sent, opened, started,
                done, review, answers, questions, until, revision, vacancy_id, owner,
            ) in rows[:25]
        ],
    }


@router.get(LIB + "/sessions/{candidate_id}/candidate")
async def session_candidate(
    candidate_id: UUID, invited_at: datetime, response: Response,
    db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot),
):
    """Load the exact recruiting record, including hidden or archived applicants."""
    from app.api.v1.hr import candidate_out
    from app.services.hr_match import DEFAULT

    if not can_use_owner_preview(user):
        raise HTTPException(403, "Owner preview only.", headers=PRIVATE)
    response.headers.update(PRIVATE)
    pair = (await db.execute(
        select(Candidate, Vacancy)
        .join(Interview, Interview.candidate_id == Candidate.id)
        .join(Vacancy, Vacancy.id == Candidate.vacancy_id)
        .where(Candidate.id == candidate_id, Interview.invited_at == invited_at,
               Candidate.vacancy_id != PRACTICE_VACANCY)
    )).one_or_none()
    if not pair:
        raise HTTPException(404, "Interview unavailable.", headers=PRIVATE)
    person, job = pair
    return {"candidate": candidate_out(person, job), "vacancy": job.name, "rubric": job.rubric or DEFAULT}


@router.delete(LIB + "/sessions/{candidate_id}", status_code=204)
async def delete_session(
    candidate_id: UUID,
    invited_at: datetime = Query(...),
    revision: int = Query(..., ge=1),
    db: AsyncSession = Depends(get_db),
    user=Depends(require_interview_pilot),
):
    candidate = await application(db, candidate_id, True)
    if not can_remove_session(candidate.vacancy_id, candidate.updated_by, user):
        raise HTTPException(403, "Only the creator can remove a practice response.")
    row = await db.get(Interview, candidate_id, with_for_update=True)
    if not row or not row.invited_at:
        raise HTTPException(404, "Interview unavailable.")
    # A new invitation for this candidate can reuse the same revision.
    if not removable(row.answers, row.invite_until) or row.invited_at != invited_at or row.revision != revision:
        raise HTTPException(409, CONFLICT)
    retired = []
    for answer in row.answers:
        if answer.get("skipped"):
            continue
        ident = UUID(answer["id"])
        job = await db.get(VideoClip, ident, with_for_update=True)
        if job:
            if job.candidate_id != candidate_id:
                raise HTTPException(409, CONFLICT)
            await db.delete(job)
        retired.append(media_path(candidate_id, ident))
    # Both token roles require this row. Keep the candidate and recruiter media.
    await db.delete(row)
    await db.commit()
    interview_library.unlink_retired(retired)
    return Response(status_code=204, headers=PRIVATE)


@router.delete(LIB + "/{ident}", status_code=204)
async def delete_template(
    ident: UUID,
    revision: int = Query(..., ge=1),
    db: AsyncSession = Depends(get_db),
    user=Depends(require_interview_pilot),
):
    template = await db.get(VideoTemplate, ident, with_for_update=True)
    if not template:
        raise HTTPException(404, "Interview template unavailable.")
    if template.revision != revision:
        raise HTTPException(409, CONFLICT)
    removed = interview_library.clips(template.details)
    removed.update(await interview_library.detach(db, ident))
    await db.delete(template)
    retired = await interview_library.retire(db, removed)
    await db.commit()
    interview_library.unlink_retired(retired)
    return Response(status_code=204, headers=PRIVATE)


@router.post(LIB)
async def save_template(
    request: Request, db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)
):
    length = request.headers.get("content-length", "")
    if not length.isdigit() or int(length) > MAX_BYTES * 8 + 128 * 1024:
        raise HTTPException(413, "Use up to eight recordings of 32 MB each.")
    if _uploads.locked():
        raise HTTPException(429, "Retry the upload shortly.")
    async with _uploads:
        try:
            async with asyncio.timeout(300):
                return await persist_template(db, request)
        except TimeoutError:
            raise HTTPException(408, "Upload timed out.") from None


async def persist_template(db, request):
    # Each upload is unique and immutable. Edits retain issued questions and their clips.
    async with request.form(max_files=8, max_fields=2) as fields:
        try:
            payload = json.loads(fields["manifest"])
            if not isinstance(payload, dict):
                raise ValueError
            draft = bool(payload.get("draft"))
            data = (RecordingDraft if draft else Template).model_validate(payload)
        except (KeyError, ValueError, TypeError):
            raise HTTPException(
                422, "Check the interview title, questions and settings."
            ) from None
        vacancy = await db.get(Vacancy, data.vacancy_id)
        if not vacancy:
            raise HTTPException(404, "Vacancy not found.")
        template = await db.get(VideoTemplate, data.id, with_for_update=True)
        if (template.revision if template else 0) != data.revision:
            raise HTTPException(409, CONFLICT)
        if draft and template and not template.details.get("draft"):
            raise HTTPException(409, CONFLICT)
        existing = (
            {p["clip"]: p for p in template.details["prompts"] if p.get("clip")}
            if template
            else {}
        )
        details = data.model_dump(mode="json", exclude={"revision", "id", "vacancy_id"})
        if not draft and not details["title"]:
            details["title"] = vacancy.name[:120]
        blocks = details["prompts"]
        if any(p["kind"] == "welcome" for p in blocks[1:]) or (not draft and not answer_prompts(details)):
            raise HTTPException(422, "Only the first block may be a welcome. Add at least one question.")
        for i, p in enumerate(blocks):
            p["name"] = p["name"].strip()
            p["text"] = p["text"].strip()
            if not draft and (data.active or not data.remove_clips) and not (p["text"] or p["clip"] or fields.get("clip" + str(i)) or
                                  (p["kind"] == "question" and p["name"])):
                raise HTTPException(422, "Each block needs a recording or text.")
        removed = {str(key) for key in data.remove_clips}
        if not removed <= existing.keys():
            raise HTTPException(409, CONFLICT)
        created = []
        try:
            for idx, prompt in enumerate(details["prompts"]):
                clip = fields.get("clip" + str(idx))
                if not clip:
                    if prompt["clip"] and prompt["clip"] not in existing:
                        raise HTTPException(422, "Unknown video.")
                    prompt["seconds"] = (
                        existing[prompt["clip"]]["seconds"] if prompt["clip"] else 0
                    )
                    if prompt["clip"] and not draft and template.details.get("draft"):
                        job = await db.get(VideoClip, UUID(prompt["clip"]), with_for_update=True)
                        if not job or job.candidate_id:
                            raise HTTPException(409, CONFLICT)
                        job.prompt = prompt["text"]
                        if job.state == "draft":
                            job.state = "queued"
                            job.available = media.now()
                    continue
                mime = getattr(clip, "content_type", "").split(";")[0]
                if (
                    not getattr(clip, "size", None)
                    or not 1024 <= clip.size <= MAX_BYTES
                ):
                    raise HTTPException(413, "Video must be 1 KB to 32 MB.")
                validate_header(mime, await clip.read(128))
                await clip.seek(0)
                ident = uuid4()
                path = media.clip_path(None, ident)
                path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
                async with aiofiles.open(path, "xb") as stream:
                    created.append(path)
                    while chunk := await clip.read(256 * 1024):
                        await stream.write(chunk)
                prompt["clip"] = str(ident)
                if draft and not data.transcribe:
                    # Older recorders didn't disclose pre-publication processing.
                    db.add(VideoClip(id=ident, candidate_id=None, prompt=prompt["text"],
                                     size=clip.size, mime=mime, state="draft", available=None, attempts=0))
                else:
                    media.queue(db, ident, None, prompt["text"], clip.size, mime)
            if draft and not template and not created:
                raise HTTPException(422, "A new draft requires a recording.")
            retained = interview_library.clips(details)
            if removed & retained:
                raise HTTPException(409, CONFLICT)
            if removed:
                await interview_library.detach(db, data.id, removed)
            if not template:
                template = VideoTemplate(id=data.id, created_at=media.now(), revision=0)
                db.add(template)
            template.vacancy_id = data.vacancy_id
            template.details = details
            template.revision += 1
            await db.flush()
            # Replacements keep already issued snapshots. Explicit deletion
            # above removes the recording from those snapshots as well.
            retired = await interview_library.retire(db, existing.keys() - retained)
            result = template_info(template)
        except BaseException:
            for path in created:
                path.unlink(missing_ok=True)
            raise
        await db.commit()
        interview_library.unlink_retired(retired)
        media.wake()
        return result


async def question_file(db, ident):
    clip = await db.get(VideoClip, ident)
    path = media.clip_path(None, ident)
    if not clip or clip.candidate_id or not path.is_file() or not await interview_library.attached(db, ident):
        raise HTTPException(404, "Question video unavailable.")
    return FileResponse(path, media_type=clip.mime, headers=PRIVATE)


@router.get(LIB + "/questions/{ident}")
async def question_video(
    ident: UUID, db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)
):
    return await question_file(db, ident)


@router.get(LIB + "/clips/{ident}")
async def analysis(
    ident: UUID, response: Response, db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)
):
    response.headers.update(PRIVATE)
    job = await db.get(VideoClip, ident)
    if not job or (job.candidate_id is None and not await interview_library.attached(db, ident)):
        raise HTTPException(404, "Recording unavailable.")
    return media.public_job(job)


class TranscriptChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    lines: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]] = Field(
        min_length=1, max_length=500)


@router.post(LIB + "/clips/{ident}/transcript")
async def correct_transcript(ident: UUID, body: TranscriptChange, response: Response,
                             db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)):
    response.headers.update(PRIVATE)
    job = await db.get(VideoClip, ident, with_for_update=True)
    if not job or job.candidate_id is not None or not await interview_library.attached(db, ident):
        raise HTTPException(404, "Recording unavailable.")
    original = job.transcript or {}
    segments = original.get("segments", [])
    if not segments or original.get("revision", 0) != body.revision or len(segments) != len(body.lines):
        raise HTTPException(409, CONFLICT)
    if sum(map(len, body.lines)) > 30000:
        raise HTTPException(422, "Transcript too long.")
    if body.lines != [s["text"] for s in segments]:
        job.transcript = {**original, "revision": body.revision + 1,
                          "segments": [{**s, "text": line} for s, line in zip(segments, body.lines)]}
        # Invalidate old quotes and any in-flight worker lease. Only the updated
        # transcript goes to summarization, never another audio upload.
        job.summary = job.lease = None
        job.attempts = 0
        job.state = "queued"
        job.available = media.now()
        await db.commit()
        media.wake()
    return media.public_job(job)


@router.post(LIB + "/clips/{ident}/retry")
async def retry_job(
    ident: UUID, db: AsyncSession = Depends(get_db), user=Depends(require_interview_pilot)
):
    job = await db.get(VideoClip, ident, with_for_update=True)
    if not job or (job.candidate_id is None and not await interview_library.attached(db, ident)):
        raise HTTPException(404, "Recording unavailable.")
    if not settings.GROQ_API_KEY:
        raise HTTPException(503, "Speech recognition unavailable.")
    legacy_question = job.candidate_id is None and (
        job.state == "draft" or (job.state == "ready" and job.transcript and not job.summary)
    )
    if job.state != "failed" and not legacy_question:
        raise HTTPException(409, CONFLICT)
    job.summary = None
    job.state = "queued"
    job.attempts = 0
    job.available = media.now()
    await db.commit()
    media.wake()
    return media.public_job(job)


@router.get(PUBLIC + "/questions/{index}")
async def question(index: int, request: Request, db: AsyncSession = Depends(get_db)):
    row, _ = await authorized(db, request)
    if index == -1:
        welcome = next((p for p in (row.invitation or {}).get("prompts", [])
                        if p.get("kind") == "welcome"), None)
        if not welcome or not welcome.get("clip"):
            raise HTTPException(404, "Welcome unavailable.")
        return await question_file(db, UUID(welcome["clip"]))
    prompts = answer_prompts(row.invitation)
    if index == 0 and prompts and prompts[0].get("practice"):
        return FileResponse(PRACTICE_VIDEO, media_type="video/mp4", headers=PRIVATE)
    if not 0 <= index < len(prompts) or not prompts[index].get("clip"):
        raise HTTPException(404, "Question video unavailable.")
    return await question_file(db, UUID(prompts[index]["clip"]))
