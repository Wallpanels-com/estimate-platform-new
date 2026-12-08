from datetime import datetime
from sqlalchemy import String, DateTime, Text
from sqlalchemy.orm import Mapped, mapped_column
from app.core.database import Base
from app.models.sales import JSON_PAYLOAD


class ClientReportSnapshot(Base):
    __tablename__ = 'client_report_snapshots'
    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    location_id: Mapped[str] = mapped_column(String(64), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    created_by: Mapped[str] = mapped_column(String(36))
    source_name: Mapped[str] = mapped_column(Text)
    payload: Mapped[dict] = mapped_column(JSON_PAYLOAD)
