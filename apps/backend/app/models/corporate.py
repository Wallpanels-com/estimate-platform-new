from datetime import datetime
from uuid import UUID, uuid4

from sqlalchemy import DateTime, JSON, func
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Document(Base):
    __tablename__ = "corporate_documents"

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    family: Mapped[str]
    revision: Mapped[int]
    # Historical signer identity must survive account deactivation.
    recipient: Mapped[UUID | None]
    status: Mapped[str]
    unseen: Mapped[bool] = mapped_column(default=False)
    meta: Mapped[dict] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
