"""A guest with an expiring link can read one CV and its saved review."""
import hmac
from datetime import datetime, timedelta, timezone
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.hr import Candidate, CandidateAIReview, CandidateAttachment, CandidateLink, Vacancy
from app.services import hr_ai, hr_resume, cv_preview

router = APIRouter()
private = [Depends(get_current_user)]
HEADERS = {"Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow"}


def signed_key(key):
    # The database holds only the revocable identifier. Keep the complete
    # bearer credential out of the database, HTTP request URLs and access logs.
    mac = hmac.digest(settings.SECRET_KEY.encode(), b"candidate-view:v1:" + key.bytes, "sha256")
    return key.hex + mac.hex()


def expiry(link):
    return link.expires_at.replace(tzinfo=timezone.utc) if link else None


def active(link):
    return link is not None and expiry(link) > datetime.now(timezone.utc)


async def candidate(db, ident):
    c = await db.scalar(select(Candidate).where(Candidate.id == ident).with_for_update())
    if not c:
        raise HTTPException(404, "Candidate not found.")
    return c


@router.get("/hr/candidates/{ident}/link", dependencies=private)
async def status(ident: UUID, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers.update(HEADERS)
    link = await db.get(CandidateLink, ident)
    return {"expires": expiry(link) if active(link) else None}


@router.post("/hr/candidates/{ident}/link", dependencies=private)
async def create(ident: UUID, response: Response, db: AsyncSession = Depends(get_db)):
    response.headers.update(HEADERS)
    c = await candidate(db, ident)
    job = await db.get(Vacancy, c.vacancy_id)
    source = await hr_resume.source(db, c, job)
    resume_id = UUID(source["resume_id"]) if "resume_id" in source else None
    if not resume_id and not cv_text(c, source):
        raise HTTPException(409, "Добавьте резюме или текст анкеты.")
    link = await db.get(CandidateLink, ident)
    if not active(link) or link.resume_id != resume_id:
        if not link:
            link = CandidateLink(candidate_id=ident)
            db.add(link)
        link.key = uuid4()
        link.expires_at = datetime.now(timezone.utc) + timedelta(days=7)
        link.resume_id = resume_id
        await db.flush()
    return {"key": signed_key(link.key), "expires": expiry(link)}


@router.delete("/hr/candidates/{ident}/link", dependencies=private, status_code=204)
async def revoke(ident: UUID, db: AsyncSession = Depends(get_db)):
    await candidate(db, ident)
    link = await db.get(CandidateLink, ident)
    if link:
        await db.delete(link)


def cv_text(c, source):
    if c.source != "Manual" and not c.source.startswith("https://www.work.ua/employer/my/applicants/"):
        # Spreadsheet imports may have arbitrary internal columns. Use the
        # same limited professional excerpts as the AI, never the raw row.
        return "\n\n".join(f"{k} — {v}" for k, v in source["answers"].items())
    original = c.answers.get("Исходная анкета")
    if isinstance(original, str) and original.strip():
        return "\n".join(line for line in original.splitlines() if "work.ua/employer/" not in line.lower()).strip()
    labels = {"Years of experience": "Опыт", "English level": "Английский",
              "Skills": "Навыки", "Technical drawings": "Чертежи", "US market": "Рынок США",
              "О себе": "О себе", "Образование и курсы": "Образование и курсы", "Языки": "Языки"}
    return "\n\n".join(f"{label} — {c.answers[k]}" for k, label in labels.items() if c.answers.get(k))


def review_fields(content):
    # No outreach drafts, recruiting notes, reviewer identity or internal metadata.
    result = {k: content.get(k, "") for k in ("summary", "experience")}
    for k in ("summary_sources", "strengths", "gaps"):
        result[k] = [{field: p.get(field, "") for field in ("text", "question", "answer")}
                     for p in content.get(k) or []]
    return result


async def resolve(db, key):
    denied = HTTPException(404, "Link unavailable.", headers=HEADERS)
    try:
        if len(key) != 96 or not key.isascii():
            raise denied
        token = UUID(hex=key[:32])
        if not hmac.compare_digest(key, signed_key(token)):
            raise denied
    except ValueError:
        raise denied from None
    link = await db.scalar(select(CandidateLink).where(CandidateLink.key == token))
    if not active(link):
        raise denied
    c = await db.get(Candidate, link.candidate_id)
    if not c:
        raise denied
    job = await db.get(Vacancy, c.vacancy_id)
    source = await hr_resume.source(db, c, job)
    if source.get("resume_id") != (str(link.resume_id) if link.resume_id else None):
        raise denied
    file = await db.get(CandidateAttachment, link.resume_id) if link.resume_id else None
    if link.resume_id and (not file or file.candidate_id != c.id or not file.resume):
        raise denied
    return c, job, source, file, expiry(link)


@router.get("/candidate-view")
async def view(response: Response, x_candidate_link: str = Header(""), db: AsyncSession = Depends(get_db)):
    response.headers.update(HEADERS)
    c, job, source, file, expires = await resolve(db, x_candidate_link)
    saved = await db.get(CandidateAIReview, c.id)
    review = None
    if saved and saved.source_hash == hr_ai.fingerprint(source):
        review = review_fields(hr_ai.present_review(dict(saved.content), c, job))
    # Explicit profile fields only. Never publish the full answers map, custom
    # recruiter fields, generic attachments, recruitment stages or notes.
    profile = {}
    if c.source == "Manual" or c.source.startswith("https://www.work.ua/employer/my/applicants/"):
        for key, label in (("experience", "Years of experience"), ("skills", "Skills"),
                           ("english", "English level"), ("languages", "Языки"),
                           ("education", "Образование и курсы"), ("links", "Ссылки"),
                           ("about", "О себе")):
            value = c.answers.get(label)
            if isinstance(value, str) and value.strip():
                profile[key] = value
    return {"name": c.name, "vacancy": job.name, "filename": file.name if file else None,
            "phone": c.phone, "email": c.email, "telegram": c.telegram_username,
            "location": c.location, "profile": profile,
            "text": cv_text(c, source), "review": review, "expires": expires}


@router.get("/candidate-view/resume")
async def resume(x_candidate_link: str = Header(""), db: AsyncSession = Depends(get_db)):
    _, _, _, file, _ = await resolve(db, x_candidate_link)
    if not file:
        raise HTTPException(404, "No CV file.", headers=HEADERS)
    return await cv_preview.preview(file)
