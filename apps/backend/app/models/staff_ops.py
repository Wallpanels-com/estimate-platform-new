"""An account's permissions and sign-in identity never come from roster edits."""
import uuid
from datetime import datetime
from sqlalchemy import Boolean, DateTime, ForeignKey, Integer, JSON, String, func
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base


class RosterEdit(Base):
    __tablename__ = 'hr_roster_edits'
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    office: Mapped[str] = mapped_column(String(12))
    candidate_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey('hr_candidates.id'), unique=True)
    baseline: Mapped[dict] = mapped_column(JSON)
    changes: Mapped[dict] = mapped_column(JSON)
    archived: Mapped[bool] = mapped_column(Boolean)
    version: Mapped[int] = mapped_column(Integer)
    updated_by: Mapped[uuid.UUID]
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())


class StaffFile(Base):
    __tablename__ = 'hr_staff_files'
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    roster_key: Mapped[str] = mapped_column(ForeignKey('hr_roster_edits.key'), index=True)
    name: Mapped[str] = mapped_column(String(255))
    size: Mapped[int]
    ciphertext: Mapped[bytes] = mapped_column(deferred=True)
    created_by: Mapped[uuid.UUID]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
