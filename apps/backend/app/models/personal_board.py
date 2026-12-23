import uuid

from sqlalchemy import JSON, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class PersonalBoard(Base):
    __tablename__ = "personal_boards"
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    revision: Mapped[int]
    maps: Mapped[list] = mapped_column(JSON)
