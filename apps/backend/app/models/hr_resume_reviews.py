"""One daily total per recruiter, board and vacancy. Preserve attribution after account closure."""
from datetime import date
from uuid import UUID

from sqlalchemy import ForeignKey, String
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class ResumeReview(Base):
    __tablename__ = "hr_resume_reviews"

    day: Mapped[date] = mapped_column(primary_key=True)
    vacancy_id: Mapped[UUID] = mapped_column(ForeignKey("hr_vacancies.id"), primary_key=True)
    author_id: Mapped[UUID] = mapped_column(primary_key=True)
    source_key: Mapped[str] = mapped_column(String(160), primary_key=True)
    source: Mapped[str] = mapped_column(String(60))
    author_name: Mapped[str]
    quantity: Mapped[int]
    version: Mapped[int]
