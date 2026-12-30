"""Local report snapshots and exports; CRM and Payments are never modified."""
import io
import json
import uuid
import zipfile
from datetime import date, datetime, timezone
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query, UploadFile, File
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.client_report import ClientReportSnapshot
from app.models.sales import SalesRecord
from app.services.page_access import require_manager, is_access_manager
from app.services.sales.store import loc, now as utc_now
from app.services.sales.report_engine import ZONE
from app.services.sales.client_reports import build_report, filter_report, validate_sources
from app.services.sales.report_excel import export_report

router = APIRouter(prefix='/sales/client-reports', tags=['Client reports'], dependencies=[Depends(get_current_user)])


class ImportSource(BaseModel):
    sheets: dict[str, list[list]]
    source_name: str = Field(max_length=300)
    source_url: str = Field(default='', max_length=500)
    fetched_at: datetime
    evidence: dict = Field(default_factory=dict)


async def latest(db):
    return await db.scalar(select(ClientReportSnapshot).where(ClientReportSnapshot.location_id == loc()).order_by(ClientReportSnapshot.created_at.desc()).limit(1))


def selection(from_date: date = date(2026, 1, 1), to_date: date | None = None,
              q: str = Query('', max_length=200), person: str = Query('', max_length=200),
              kind: Literal['', 'design', 'project'] = '', review: Literal['', 'needs_review', 'clear'] = '',
              brand: Literal['wallpanels', 'unconfirmed', 'all'] = 'wallpanels'):
    to_date = to_date or utc_now().astimezone(ZONE).date()
    if from_date > to_date: raise HTTPException(422, 'Start date must precede end date.')
    return dict(from_date=from_date.isoformat(), to_date=to_date.isoformat(), q=q, person=person, kind=kind, review=review, brand=brand)


async def dataset(db, filters, user):
    snapshot = await latest(db)
    if not snapshot:
        return {'rows': [], 'people': [], 'totals': {'projects': 0, 'design': 0, 'contracts': 0, 'needs_review': 0},
                'source_name': '', 'fetched_at': None, 'can_import': is_access_manager(user), **filters}
    data = filter_report(snapshot.payload['report'], **filters)
    return {**data, 'snapshot_id': snapshot.id, 'source_name': snapshot.source_name, 'can_import': is_access_manager(user),
            'crm_checked_at': snapshot.payload.get('crm_checked_at')}


@router.get('')
async def report(filters: dict = Depends(selection), db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    return await dataset(db, filters, user)


@router.get('/export')
async def export(filters: dict = Depends(selection), db: AsyncSession = Depends(get_db),
                 user=Depends(get_current_user), snapshot_id: uuid.UUID | None = None):
    data = await dataset(db, filters, user)
    if not data.get('snapshot_id'): raise HTTPException(409, 'Import the report sources first.')
    if snapshot_id is not None and str(snapshot_id) != data['snapshot_id']:
        raise HTTPException(409, 'The source changed. Reload the report before exporting.')
    return Response(await run_in_threadpool(export_report, data), media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        headers={'Content-Disposition': 'attachment; filename="WallPanels Clients.xlsx"'})


async def save_snapshot(body, db, user):
    try: validate_sources(body.sheets)
    except ValueError as exc: raise HTTPException(422, str(exc)) from None
    if body.source_url and not body.source_url.startswith('https://docs.google.com/spreadsheets/d/'):
        raise HTTPException(422, 'Source must be a Google Sheets URL.')
    if len(json.dumps(body.model_dump(mode='json'))) > 15_000_000: raise HTTPException(413, 'Report source is too large.')
    now = datetime.now(timezone.utc)
    # Only minimal CRM fields needed for deterministic matching. Do not expose raw CRM payloads.
    crm = (await db.scalars(select(SalesRecord).where(SalesRecord.location_id == loc(), SalesRecord.active == True,
        SalesRecord.kind.in_(['opportunities', 'users', 'pipelines'])))).all()
    by_kind = {key: [] for key in ('opportunities', 'users', 'pipelines')}
    for record in crm:
        # Some mirror entries use _id or a separately supplied external ID.
        payload = record.payload
        by_kind[record.kind].append(payload if payload.get('id') else dict(payload, id=record.external_id))
    data = await run_in_threadpool(
        build_report, body.sheets, by_kind['opportunities'], by_kind['users'],
        body.evidence, loc(), body.source_url, body.fetched_at.isoformat(), by_kind['pipelines'],
    )
    row = ClientReportSnapshot(id=str(uuid.uuid4()), location_id=loc(), created_at=now, created_by=str(user.id),
        source_name=body.source_name, payload={'source': body.model_dump(mode='json'), 'report': data, 'crm_checked_at': now.isoformat()})
    db.add(row); await db.commit()
    return {'id': row.id, 'projects': len(data['rows'])}


@router.post('/import')
async def import_source(body: ImportSource, db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    require_manager(user)
    return await save_snapshot(body, db, user)


@router.post('/refresh')
async def refresh(db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    old = await latest(db)
    if not old: raise HTTPException(409, 'Import the Payments source first.')
    return await save_snapshot(ImportSource.model_validate(old.payload['source']), db, user)


@router.post('/workbook')
async def import_workbook(file: UploadFile = File(...), db: AsyncSession = Depends(get_db), user=Depends(get_current_user)):
    require_manager(user)
    raw = await file.read(15_000_001)
    if len(raw) > 15_000_000: raise HTTPException(413, 'Workbook exceeds 15 MB.')
    from openpyxl import load_workbook
    try:
        with zipfile.ZipFile(io.BytesIO(raw)) as archive:
            if sum(i.file_size for i in archive.infolist()) > 100_000_000: raise ValueError('Expanded workbook exceeds 100 MB.')
        wb = load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
        sheets = {}
        for name in ('Payments', 'Sales', 'Design stage'):
            if name not in wb.sheetnames: continue
            sheet = wb[name]
            if sheet.max_row > 20000 or sheet.max_column > 100: raise ValueError('Worksheet exceeds supported dimensions.')
            sheets[name] = [[v.isoformat() if isinstance(v, (date, datetime)) else v for v in row] for row in sheet.iter_rows(values_only=True)]
        wb.close()
        validate_sources(sheets)
    except Exception as exc:
        raise HTTPException(422, 'Upload an XLSX workbook containing the original Payments tab. Sales is optional.') from None
    old = await latest(db)
    evidence = (old.payload.get('source', {}).get('evidence', {}) if old else {})
    return await save_snapshot(ImportSource(sheets=sheets, evidence=evidence, source_name=file.filename or 'Payments.xlsx',
        fetched_at=datetime.now(timezone.utc)), db, user)
