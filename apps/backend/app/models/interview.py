from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, JSON
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Interview(Base):
    __tablename__ = "hr_interviews"
    candidate_id: Mapped[UUID] = mapped_column(ForeignKey("hr_candidates.id"), primary_key=True)
    questions: Mapped[list[str]] = mapped_column(JSON)
    answers: Mapped[list[dict]] = mapped_column(JSON)
    revision: Mapped[int]
    invite_nonce: Mapped[UUID | None]
    invite_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    viewer_nonce: Mapped[UUID | None]
    viewer_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
