from datetime import datetime
from uuid import UUID, uuid4
from sqlalchemy import DateTime, ForeignKey, JSON, String, Text, func
from sqlalchemy.orm import mapped_column, Mapped
from app.core.database import Base


class Mailbox(Base):
    __tablename__ = 'hr_mailbox'
    sender: Mapped[str] = mapped_column(String(100), primary_key=True)
    credential: Mapped[str] = mapped_column(Text)
    can_read: Mapped[bool] = mapped_column(default=False,server_default='false')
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
    message_id: Mapped[str | None] = mapped_column(Text)
    attachments: Mapped[list | None] = mapped_column(JSON(none_as_null=True))
    thread_id: Mapped[str | None] = mapped_column(Text)


class Incoming(Base):
    __tablename__ = 'hr_incoming'
    id: Mapped[str] = mapped_column(String(80), primary_key=True)
    candidate_id: Mapped[UUID] = mapped_column(ForeignKey('hr_candidates.id'), index=True)
    sender: Mapped[str] = mapped_column(String(320))
    subject: Mapped[str] = mapped_column(Text)
    body: Mapped[str] = mapped_column(Text)
    files: Mapped[list] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    seen: Mapped[bool] = mapped_column(default=False, server_default='false')
