from datetime import datetime
from uuid import UUID, uuid4
from sqlalchemy import DateTime, ForeignKey, JSON, String, Text, func
from sqlalchemy.orm import mapped_column, Mapped
from app.core.database import Base


class Mailbox(Base):
    __tablename__ = 'hr_mailbox'
    sender: Mapped[str] = mapped_column(String(100), primary_key=True)
    credential: Mapped[str] = mapped_column(Text)
    google_pending: Mapped[str | None] = mapped_column(Text)


class MailTemplate(Base):
    __tablename__ = 'hr_mail_templates'
    vacancy_id: Mapped[UUID] = mapped_column(ForeignKey('hr_vacancies.id'),primary_key=True)
    subject: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    formatting: Mapped[list | None] = mapped_column(JSON(none_as_null=True))
    revision: Mapped[int]


class CandidateMessage(Base):
    __tablename__ = 'hr_candidate_messages'
    candidate_id: Mapped[UUID] = mapped_column(ForeignKey('hr_candidates.id'), primary_key=True)
    body: Mapped[str] = mapped_column(Text)
    formatting: Mapped[list | None] = mapped_column(JSON(none_as_null=True))
    template_revision: Mapped[int]
    revision: Mapped[int]


class Outgoing(Base):
    __tablename__ = 'hr_outgoing'
    id: Mapped[UUID] = mapped_column(primary_key=True,default=uuid4)
    candidate_id: Mapped[UUID] = mapped_column(ForeignKey('hr_candidates.id'),index=True)
    digest: Mapped[str] = mapped_column(String(64),unique=True)
    recipient: Mapped[str] = mapped_column(Text)
    subject: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    formatting: Mapped[list | None] = mapped_column(JSON(none_as_null=True))
    actor: Mapped[str] = mapped_column(Text)
    state: Mapped[str] = mapped_column(String(20))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True),server_default=func.now())
