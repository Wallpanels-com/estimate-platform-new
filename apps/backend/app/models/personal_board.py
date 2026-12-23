import uuid

from sqlalchemy import JSON, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class PersonalBoard(Base):
    __tablename__ = "personal_boards"
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True)
    revision: Mapped[int]
    maps: Mapped[list] = mapped_column(JSON)


class BoardMap(Base):
    __tablename__ = "board_maps"
    id: Mapped[str] = mapped_column(primary_key=True)
    owner_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), index=True)
    revision: Mapped[int]
    activity: Mapped[int]
    content: Mapped[dict] = mapped_column(JSON)


class BoardMember(Base):
    __tablename__ = "board_members"
    map_id: Mapped[str] = mapped_column(ForeignKey("board_maps.id", ondelete="CASCADE"), primary_key=True)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), primary_key=True, index=True)


class BoardComment(Base):
    __tablename__ = "board_comments"
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    map_id: Mapped[str] = mapped_column(ForeignKey("board_maps.id", ondelete="CASCADE"), index=True)
    card_id: Mapped[str]
    author_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"))
    author: Mapped[str]
    body: Mapped[str]
    created: Mapped[str]
