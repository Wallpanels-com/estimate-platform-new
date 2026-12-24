"""HR records are independent of estimates and their pricing data."""
import uuid
from datetime import datetime
from sqlalchemy import String, DateTime, JSON, Integer, Boolean, ForeignKey, UniqueConstraint, func
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base
from sqlalchemy.dialects.postgresql import ARRAY

# Reserved, archived workspace for internal interview rehearsals. Never a job opening.
PRACTICE_VACANCY = uuid.UUID("3b156023-42aa-44aa-bb47-3434c32433f2")


class Vacancy(Base):
    __tablename__ = 'hr_vacancies'
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str] = mapped_column(String, default='')
    intake_fields: Mapped[list | None] = mapped_column(JSON)
    work_job_id: Mapped[str | None] = mapped_column(String(20), unique=True)
    sheet_url: Mapped[str | None] = mapped_column(String(240), unique=True)
    rubric: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    sheet_mapping: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    listed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    archived: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

def vacancy_order():
    """Use the published recruitment order, including a deterministic tie break."""
    return Vacancy.listed_at.desc().nullslast(), Vacancy.created_at.desc(), Vacancy.id


class Candidate(Base):
    __tablename__ = 'hr_candidates'
    __table_args__ = (UniqueConstraint('vacancy_id', 'fingerprint', name='uq_hr_candidate_source'),)
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    vacancy_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('hr_vacancies.id'), index=True)
    fingerprint: Mapped[str] = mapped_column(String(64))
    name: Mapped[str] = mapped_column(String(240))
    email: Mapped[str] = mapped_column(String(320), default='')
    telegram_username: Mapped[str | None] = mapped_column(String(32), nullable=True)
    phone: Mapped[str] = mapped_column(String(100), default='')
    intake_fields: Mapped[list | None] = mapped_column(JSON)
    cv_facts: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    score_overrides: Mapped[dict | None] = mapped_column(JSON(none_as_null=True), nullable=True)
    answers: Mapped[dict] = mapped_column(JSON, default=dict)
    channel: Mapped[str] = mapped_column(String(20), server_default='other')
    # Local SQLite fixtures use JSON. The production PostgreSQL type and default stay unchanged.
    extra_statuses: Mapped[list[str]] = mapped_column(
        ARRAY(String(30)).with_variant(JSON(), 'sqlite'), server_default='{}'
    )
    source: Mapped[str] = mapped_column(String(240), default='')
    status: Mapped[str] = mapped_column(String(30), default='new', index=True)
    hidden: Mapped[bool] = mapped_column(Boolean, default=False, server_default='false', nullable=False)
    priority: Mapped[bool] = mapped_column(Boolean, default=False)
    location: Mapped[str] = mapped_column(String(240), default='')
    location_verified: Mapped[bool] = mapped_column(Boolean, default=False)
    score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    notes: Mapped[str] = mapped_column(String, default='')
    updated_by: Mapped[str] = mapped_column(String(240), default='')
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

class ImportBatch(Base):
    __tablename__ = 'hr_imports'
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    vacancy_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('hr_vacancies.id'), index=True)
    filename: Mapped[str] = mapped_column(String(240))
    payload: Mapped[dict] = mapped_column(JSON)
    result: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class CandidateAIReview(Base):
    __tablename__ = 'hr_ai_reviews'
    candidate_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('hr_candidates.id'), primary_key=True)
    source_hash: Mapped[str] = mapped_column(String(64))
    content: Mapped[dict] = mapped_column(JSON)
    message_draft: Mapped[str] = mapped_column(String)
    model: Mapped[str] = mapped_column(String(100))
    created_by: Mapped[str] = mapped_column(String(240))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class CandidateStatus(Base):
    __tablename__ = 'hr_candidate_statuses'
    key: Mapped[str] = mapped_column(String(30), primary_key=True)
    name_en: Mapped[str] = mapped_column(String(120))
    name_ru: Mapped[str] = mapped_column(String(120))
    position: Mapped[int] = mapped_column(Integer, default=0)
    version: Mapped[int] = mapped_column(Integer, default=1)
    deleted: Mapped[bool] = mapped_column(Boolean, default=False)


class CandidateAttachment(Base):
    resume: Mapped[bool] = mapped_column(default=False, server_default='false')
    __tablename__ = 'hr_candidate_attachments'
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    candidate_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('hr_candidates.id'), index=True)
    name: Mapped[str] = mapped_column(String(240))
    size: Mapped[int] = mapped_column(Integer)
    created_by: Mapped[str] = mapped_column(String(240))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class HRTranslation(Base):
    """Display-only English translations; source applications are never rewritten."""
    __tablename__ = 'hr_translations'
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    translated: Mapped[str] = mapped_column(String)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class HiddenVacancy(Base):
    """Personal list preference. Intake and access are independent."""
    __tablename__ = 'hr_hidden_vacancies'
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('users.id', ondelete='CASCADE'), primary_key=True)
    vacancy_id: Mapped[uuid.UUID] = mapped_column(ForeignKey('hr_vacancies.id', ondelete='CASCADE'), primary_key=True)


class ReportCards(Base):
    """Only personal display preferences. Status definitions belong to recruitment."""
    __tablename__ = "hr_report_cards"
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    stages: Mapped[list[str]] = mapped_column(JSON, nullable=False)


class VacancyLayout(Base):
    """One ordered map for the team, without changing job records on a move."""
    __tablename__ = 'hr_vacancy_layout'
    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False)
    revision: Mapped[int]
    folders: Mapped[list[dict]] = mapped_column(JSON)
    root: Mapped[list[str]] = mapped_column(JSON)


class CandidateLink(Base):
    __tablename__ = "hr_candidate_links"
    candidate_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("hr_candidates.id", ondelete="CASCADE"), primary_key=True)
    key: Mapped[uuid.UUID] = mapped_column(unique=True, default=uuid.uuid4)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    resume_id: Mapped[uuid.UUID | None]
