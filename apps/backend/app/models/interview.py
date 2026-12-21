from datetime import datetime
from uuid import UUID

from sqlalchemy import JSON, DateTime, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Interview(Base):
    __tablename__ = "hr_interviews"
    candidate_id: Mapped[UUID] = mapped_column(
        ForeignKey("hr_candidates.id"), primary_key=True
    )
    questions: Mapped[list[str]] = mapped_column(JSON)
    answers: Mapped[list[dict]] = mapped_column(JSON)
    revision: Mapped[int]
    invite_fingerprint: Mapped[str | None]
    invite_nonce: Mapped[UUID | None]
    invite_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    viewer_nonce: Mapped[UUID | None]
    viewer_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    template_id: Mapped[UUID | None]
    invitation: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    invited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    opened_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class VideoTemplate(Base):
    __tablename__ = "hr_video_templates"
    id: Mapped[UUID] = mapped_column(primary_key=True)
    vacancy_id: Mapped[UUID] = mapped_column(ForeignKey("hr_vacancies.id"))
    details: Mapped[dict] = mapped_column(JSON)
    revision: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class VideoClip(Base):
    """Small durable processing queue. Video bytes stay on private storage."""

    __tablename__ = "hr_video_clips"
    id: Mapped[UUID] = mapped_column(primary_key=True)
    candidate_id: Mapped[UUID | None]
    prompt: Mapped[str]
    mime: Mapped[str]
    size: Mapped[int]
    state: Mapped[str]
    lease: Mapped[UUID | None]
    available: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), index=True
    )
    attempts: Mapped[int] = mapped_column(default=0)
    transcript: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    summary: Mapped[dict | None] = mapped_column(JSON, nullable=True)


class InterviewReview(Base):
    __tablename__ = "hr_interview_reviews"
    candidate_id: Mapped[UUID] = mapped_column(
        ForeignKey("hr_interviews.candidate_id", ondelete="CASCADE"), primary_key=True
    )
    reviewer_id: Mapped[UUID] = mapped_column(primary_key=True)
    reviewed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
