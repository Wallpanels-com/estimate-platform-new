"""Authenticated, read-only access to the live Payments sheet."""
from datetime import datetime
from typing import Annotated
from pydantic import BaseModel, Field, StringConstraints
from app.services.payments_excel import export_payments
from fastapi import APIRouter, Depends, HTTPException, Response
from app.api.deps import get_current_user
from app.services.payments import feed

router = APIRouter(prefix='/payments', tags=['Payments'], dependencies=[Depends(get_current_user)])


@router.get('')
async def payments(response: Response):
    response.headers['Cache-Control'] = 'no-store'
    try:
        return await feed.get()
    except ValueError as exc:
        raise HTTPException(503, str(exc)) from None


class ExportRow(BaseModel):
    source_row: int = Field(ge=2, le=20001)
    cells: list[Annotated[str, StringConstraints(max_length=10000)]] = Field(min_length=10, max_length=10)


class ExportSelection(BaseModel):
    rows: list[ExportRow] = Field(max_length=20000)
    checked_at: datetime


@router.post('/export')
def export(body: ExportSelection):
    # Local rendering only: capture the displayed snapshot instead of fetching a
    # newer sheet mid-download and silently changing the selected rows.
    if sum(len(value) for row in body.rows for value in row.cells) > 10_000_000:
        raise HTTPException(413, 'Payments export is too large.')
    return Response(export_payments([row.model_dump() for row in body.rows], body.checked_at),
                    media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    headers={'Content-Disposition': 'attachment; filename="Payments.xlsx"', 'Cache-Control': 'no-store'})
