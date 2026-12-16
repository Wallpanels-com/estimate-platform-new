from fastapi import Response, APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, delete as sa_delete, func
from sqlalchemy.orm import selectinload
from typing import List, Literal, NamedTuple
import uuid
from datetime import datetime, timezone, timedelta

from app.core.database import get_db
from app.models.user import User
from app.models.estimate import Estimate, EstimateZone, LineItem
from app.schemas.estimate import (
    EstimateCreate, EstimateUpdate, EstimateOut, EstimateListItem,
    LineItemCreate, LineItemUpdate, LineItemOut, ReorderRequest
)
from app.api.deps import get_current_user
from app.core.config import settings
from app.services.page_access import estimate_mode, is_access_manager
from app.services.estimate_branches import switch_mode, synchronize
from pydantic import BaseModel, Field, StrictBool, ConfigDict, model_validator
from app.services.final_zone_photos import select_photo
from app.services.proposal_brands import select_brand
from app.services.proposal_display import select_display_options
from app.services.presentation_tax import TaxOptions, tax_options, select_tax, proposal_subtotal, breakdown
from app.services.manual_batch import ManualBatch, save_batch
from app.services.manual_import_ai import ParseInput, parse_list
from app.core.estimate_routes import EstimateRoute

router = APIRouter(prefix="/estimates", tags=["estimates"], route_class=EstimateRoute)


def recalc_totals(estimate: Estimate) -> None:
    # Sum all line items belonging to this estimate (both zone-linked and direct)
    subtotal = sum((item.total_price for item in estimate.line_items), type(estimate.subtotal)("0")) \
        if estimate.line_items else type(estimate.subtotal)("0")
    estimate.subtotal = subtotal
    if not estimate.manual_override:
        estimate.final_total = subtotal


def user_display_name(user: User) -> str:
    return user.name or user.email


def touch(estimate: Estimate, user: User) -> None:
    """Record who last modified this estimate."""
    estimate.updated_by_name = user_display_name(user)
    estimate.updated_at = datetime.now(timezone.utc)


async def load_estimate(estimate_id: uuid.UUID, user: User, db: AsyncSession) -> Estimate:
    # Serialize edits and inheritance on the shared Pre row. Both branches take
    # this lock before touching children, avoiding stale override snapshots.
    source = (await db.execute(select(Estimate.source_estimate_id).where(Estimate.id == estimate_id))).scalar_one_or_none()
    await db.execute(select(Estimate.id).where(Estimate.id == (source or estimate_id)).with_for_update())
    result = await db.execute(
        select(Estimate)
        .options(
            selectinload(Estimate.line_items),
            selectinload(Estimate.images),
            selectinload(Estimate.zones).selectinload(EstimateZone.line_items),
            selectinload(Estimate.zones).selectinload(EstimateZone.images),
        )
        .where(Estimate.id == estimate_id)
        .execution_options(populate_existing=True)
    )
    est = result.scalar_one_or_none()
    if not est:
        raise HTTPException(status_code=404, detail="Estimate not found")
    from app.services.photo_pair_trial import require_read
    require_read(getattr(est, "pdf_layout", None), user)
    parent_timestamp = None
    if source:
        parent_timestamp = (await db.execute(select(Estimate.updated_at).where(Estimate.id == source))).scalar_one()
    est._source_revision = parent_timestamp
    if db.info.get("write_request") and not db.info.get("revision_checked"):
        expected = db.info.get("expected_revision")
        # Creation and internal reloads belong to the same checked transaction.
        created_here = db.info.get("created_estimate_id") == str(est.id)
        if not created_here:
            if not expected and settings.REQUIRE_ESTIMATE_REVISION:
                raise HTTPException(428, "Reload this estimate before saving changes.")
            if expected and expected != est.revision:
                raise HTTPException(409, "Another employee changed this estimate. Your changes were not applied. Reload and review the latest version.")
        db.info["revision_checked"] = True
    db.info["last_estimate"] = est
    from app.services.manual_total_trial import snapshot as manual_total_snapshot
    est.manual_total_trial = manual_total_snapshot(est, user)
    from app.services.zone_prices import snapshot as zone_price_snapshot
    est.zone_price_presentation = zone_price_snapshot(est, user)
    from app.services.presentation_groups import snapshot as work_groups_snapshot
    est.work_groups_trial = work_groups_snapshot(est, user)
    return est


TRASH_RETENTION_DAYS = 7


async def _purge_expired_trash(db: AsyncSession) -> None:
    """Trash remains recoverable until an explicit, reviewed retention operation."""
    return


async def estimate_register(db: AsyncSession, *, trash: bool = False, user=None):
    """Load selected branches in two queries, independent of project count."""
    result = await db.execute(
        select(Estimate)
        .where(
            Estimate.deleted_at.isnot(None) if trash else Estimate.deleted_at.is_(None),
            Estimate.source_estimate_id.is_(None),
        )
        .order_by(Estimate.deleted_at.desc() if trash else Estimate.updated_at.desc())
    )
    roots = result.scalars().all()
    from app.services.photo_pair_trial import can_read
    roots = [est for est in roots if can_read(getattr(est, "pdf_layout", None), user)]
    active_final_ids = [est.id for est in roots if (est.branch_state or {}).get('active_mode') == 'final']
    finals = {}
    if active_final_ids:
        branches = await db.execute(select(Estimate).where(Estimate.source_estimate_id.in_(active_final_ids)))
        finals = {est.source_estimate_id: est for est in branches.scalars().all()}
    from app.services import zone_prices
    from app.services.proposal_display import _View
    selected = [finals.get(root.id, root) for root in roots]
    priced_ids = [est.id for est in selected if zone_prices.enabled(est)]
    price_zones = {}
    if priced_ids:
        rows = await db.execute(select(EstimateZone.id, EstimateZone.estimate_id).where(EstimateZone.estimate_id.in_(priced_ids)))
        for row in rows:
            price_zones.setdefault(row.estimate_id, []).append(row)
    items = []
    for root in roots:
        est = finals.get(root.id, root)
        item = EstimateListItem.model_validate(est)
        item.created_by = est.created_by_name
        item.updated_by = est.updated_by_name
        if est.id in priced_ids:
            view = _View(est)
            view.zones = price_zones.get(est.id, [])
            item.zone_price_presentation = zone_prices.snapshot(view)
        items.append(item)
    return items


@router.get("", response_model=List[EstimateListItem])
async def list_estimates(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await estimate_register(db, user=current_user)


@router.get("/trash", response_model=List[EstimateListItem])
async def list_trash(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await estimate_register(db, trash=True, user=current_user)


@router.post("", response_model=EstimateOut, status_code=201)
async def create_estimate(
    data: EstimateCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    name = user_display_name(current_user)
    values = data.model_dump()
    private = values.pop('private_preview', False)
    if private:
        from app.services.photo_pair_trial import private_available, PRIVATE_KEY
        if not private_available(current_user):
            raise HTTPException(403, 'Private previews are available only to Dmitry.')
        values['pdf_layout'] = {PRIVATE_KEY: str(current_user.id)}
    values['prepared_by'] = name
    est = Estimate(**values, user_id=current_user.id, created_by_name=name, updated_by_name=name)
    db.add(est)
    await db.flush()
    # Auto-create one empty zone for pre/final estimates only
    # Quick estimates create their own zones from room templates
    if est.type != 'quick':
        zone = EstimateZone(estimate_id=est.id, sort_order=0, zone_type="wall", label="Zone 1")
        db.add(zone)
        await db.flush()
    await db.commit()
    if hasattr(db, "info"):
        db.info["created_estimate_id"] = str(est.id)
    return await load_estimate(est.id, current_user, db)


class AuthorFilter(NamedTuple):
    key: str
    name: str
    login: str
    portrait_name: str | None


# These are labels stored on past estimates. Pinning a label must never grant
# write access or require creating an account for a former author.
PINNED_AUTHORS = {
    'Mary Razumna': 'Razumna Mariia',
    'Anthony Philipson': None,
}


def author_filters(accounts):
    creators = sorted(
        (u for u in accounts if u.name and estimate_mode(u) == 'create'),
        key=lambda u: (6 if is_access_manager(u) else u.estimate_slot or 7, u.name.casefold(), str(u.id)),
    )
    # Portrait aliases are for display only. A None value keeps initials.
    portraits = {1: 'Anna Volunets', 2: 'Daniela Kuts', 3: 'Giorgobiani Irakli',
                 4: None, 5: 'Anton Kosariev'}
    by_name = {}
    for u in creators:
        portrait = 'Dmytro Vorobiov' if is_access_manager(u) else portraits.get(u.estimate_slot, u.name)
        by_name.setdefault(u.name, AuthorFilter(str(u.id), u.name, u.email, PINNED_AUTHORS.get(u.name, portrait)))
    for name, portrait in PINNED_AUTHORS.items():
        if name in by_name:
            continue
        account = next((u for u in accounts if u.name == name), None)
        key = str(account.id) if account else 'author:' + name
        by_name[name] = AuthorFilter(key, name, account.email if account else key, portrait)
    return list(by_name.values())


async def manager_filters(db):
    from sqlalchemy.orm import load_only
    accounts = await db.scalars(select(User).options(load_only(
        User.id, User.email, User.name, User.is_active, User.deleted_at, User.page_access,
        User.estimate_mode, User.estimate_slot
    )).where(User.is_active.is_(True), User.deleted_at.is_(None)))
    return author_filters(list(accounts))


@router.get("/managers")
async def estimate_managers(response: Response, db: AsyncSession = Depends(get_db),
                            current_user: User = Depends(get_current_user)):
    response.headers['Cache-Control'] = 'private, no-store'
    return [{'id': author.key, 'name': author.name} for author in await manager_filters(db)]


@router.get("/managers/photos")
async def manager_photos(response: Response, db: AsyncSession = Depends(get_db),
                         current_user: User = Depends(get_current_user)):
    from starlette.concurrency import run_in_threadpool
    from app.services.employee_directory import colleague_handles
    from app.services.hr_avatars import colleague_photos

    response.headers['Cache-Control'] = 'private, no-store'
    contacts = [(a.key, a.login, a.portrait_name) for a in await manager_filters(db) if a.portrait_name]
    handles = await run_in_threadpool(colleague_handles, contacts)
    return await colleague_photos(handles)


@router.get("/{estimate_id}", response_model=EstimateOut)
async def get_estimate(
    estimate_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    if est.source_estimate_id and estimate_mode(current_user) != "view":
        est = await synchronize(db, est)
        await db.commit()
        est = await load_estimate(est.id, current_user, db)
    return est


class ModeRequest(BaseModel):
    mode: str


@router.post("/{estimate_id}/mode", response_model=EstimateOut)
async def change_mode(estimate_id: uuid.UUID, data: ModeRequest, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    if data.mode not in ('pre', 'final'):
        raise HTTPException(400, 'Choose Pre-estimate or Final Estimate.')
    est = await load_estimate(estimate_id, current_user, db)
    result = await switch_mode(db, est, data.mode)
    return await load_estimate(result.id, current_user, db)


class CoverRequest(BaseModel):
    image_id: uuid.UUID


class ZonePhotoRequest(BaseModel):
    slot: int = Field(ge=1, le=4, strict=True)


@router.put("/{estimate_id}/zones/{zone_id}/presentation-photo", response_model=EstimateOut)
async def set_zone_photo(estimate_id: uuid.UUID, zone_id: uuid.UUID, data: ZonePhotoRequest, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    est = await load_estimate(estimate_id, current_user, db)
    if est.source_estimate_id:
        est = await synchronize(db, est)
    zone = next((zone for zone in est.zones if zone.id == zone_id), None)
    if zone is None:
        raise HTTPException(404, 'Zone not found in this estimate.')
    try:
        select_photo(est, zone, data.slot)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    touch(est, current_user)
    est.updated_at = datetime.now(timezone.utc)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)



from app.services.photo_pair_trial import PhotoPairInput


@router.put("/{estimate_id}/zones/{zone_id}/presentation-photos", response_model=EstimateOut)
async def set_zone_photo_pair(estimate_id: uuid.UUID, zone_id: uuid.UUID, data: PhotoPairInput, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    from app.services.photo_pair_trial import available, select_pair
    if not available(current_user):
        raise HTTPException(403, 'Presentation photos require access to estimates.')
    est = await load_estimate(estimate_id, current_user, db)
    if est.source_estimate_id:
        est = await synchronize(db, est)
    zone = next((z for z in est.zones if z.id == zone_id), None)
    if zone is None:
        raise HTTPException(404, 'Zone not found')
    try:
        select_pair(est, zone, data.slots)
    except ValueError as error:
        raise HTTPException(400, str(error)) from error
    touch(est, current_user)
    await db.commit()
    return await load_estimate(est.id, current_user, db)

@router.put("/{estimate_id}/cover-photo", response_model=EstimateOut)
async def set_cover(estimate_id: uuid.UUID, data: CoverRequest, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    est = await load_estimate(estimate_id, current_user, db)
    if str(data.image_id) not in {str(i.id) for i in est.images}:
        raise HTTPException(400, 'Choose a photo from this estimate.')
    est.cover_image_id = str(data.image_id)
    touch(est, current_user)
    est.updated_at = datetime.now(timezone.utc)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


@router.patch("/{estimate_id}", response_model=EstimateOut)
async def update_estimate(
    estimate_id: uuid.UUID,
    data: EstimateUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    fields = data.model_dump(exclude_unset=True)
    fields.pop("prepared_by", None)  # Attribution comes from the account, not typed input.
    if fields.get('type') in ('pre', 'final') and fields['type'] != est.type:
        est = await switch_mode(db, est, fields.pop('type'))
        estimate_id = est.id
    if "pdf_layout" in fields:
        from app.services.zone_ranges import KEY
        layout = dict(fields["pdf_layout"] or {})
        from app.services.presentation_notes import KEY as NOTES_KEY
        from app.services.photo_pair_trial import KEY as PAIR_KEY, PRIVATE_KEY
        from app.services.service_agreement import KEY as AGREEMENT_KEY
        from app.services.manual_total_trial import KEY as MANUAL_TOTAL_KEY
        from app.services.zone_prices import KEY as ZONE_PRICE_KEY
        from app.services.presentation_groups import KEY as GROUPS_KEY
        for reserved in (KEY, NOTES_KEY, PAIR_KEY, PRIVATE_KEY, AGREEMENT_KEY, MANUAL_TOTAL_KEY, ZONE_PRICE_KEY, GROUPS_KEY):
            layout.pop(reserved, None)
            if reserved in (est.pdf_layout or {}):
                layout[reserved] = est.pdf_layout[reserved]
        fields["pdf_layout"] = layout or None
    for field, value in fields.items():
        setattr(est, field, value)
    touch(est, current_user)
    await db.flush()
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)



from app.services.manual_total_trial import ManualTotalInput, available as manual_total_available, select_total


@router.patch("/{estimate_id}/manual-presentation-total", response_model=EstimateOut)
async def update_manual_presentation_total(estimate_id: uuid.UUID, data: ManualTotalInput, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    est = await load_estimate(estimate_id, current_user, db)
    if not manual_total_available(current_user, est):
        raise HTTPException(403, 'Manual presentation total is not available for this account and estimate.')
    select_total(est, data)
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


from app.services import zone_prices


@router.patch("/{estimate_id}/zone-price-presentation", response_model=EstimateOut)
async def set_zone_price_mode(estimate_id: uuid.UUID, data: zone_prices.ModeInput, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    est = await load_estimate(estimate_id, current_user, db)
    if not manual_total_available(current_user, est):
        raise HTTPException(403, 'Zone prices require access to an active Pre or Final estimate.')
    zone_prices.select_mode(est, data)
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


@router.patch("/{estimate_id}/zones/{zone_id}/presentation-price", response_model=EstimateOut)
async def set_zone_presentation_price(estimate_id: uuid.UUID, zone_id: uuid.UUID, data: ManualTotalInput, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    est = await load_estimate(estimate_id, current_user, db)
    if not manual_total_available(current_user, est):
        raise HTTPException(403, 'Zone prices require access to an active Pre or Final estimate.')
    zone = next((z for z in est.zones if z.id == zone_id), None)
    if zone is None:
        raise HTTPException(404, 'Zone not found in this estimate.')
    zone_prices.select_price(est, zone, data)
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


from app.services.zone_ranges import RangeOptions, available as ranges_available, select_range, snapshot as range_snapshot


def require_zone_ranges(user, est=None):
    if not ranges_available(user):
        raise HTTPException(403, 'Zone ranges require access to estimates.')
    if est is not None and (est.type != 'pre' or getattr(est, 'deleted_at', None)):
        raise HTTPException(400, 'Zone ranges are available in active Pre-estimates only.')


@router.get("/{estimate_id}/zone-ranges")
async def get_zone_ranges(estimate_id: uuid.UUID, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    require_zone_ranges(current_user)
    est = await load_estimate(estimate_id, current_user, db)
    require_zone_ranges(current_user, est)
    try:
        return range_snapshot(est)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error


@router.patch("/{estimate_id}/zones/{zone_id}/price-range", response_model=EstimateOut)
async def update_zone_range(estimate_id: uuid.UUID, zone_id: uuid.UUID, data: RangeOptions, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    require_zone_ranges(current_user)
    est = await load_estimate(estimate_id, current_user, db)
    require_zone_ranges(current_user, est)
    zone = next((z for z in est.zones if z.id == zone_id), None)
    if zone is None:
        raise HTTPException(404, 'Zone not found in this estimate.')
    try:
        select_range(est, zone, data)
        range_snapshot(est)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)



from app.services.presentation_notes import NotesInput, available as notes_available, select_notes


@router.patch("/{estimate_id}/zones/{zone_id}/presentation-notes", response_model=EstimateOut)
async def update_presentation_notes(estimate_id: uuid.UUID, zone_id: uuid.UUID, data: NotesInput, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    if not notes_available(current_user):
        raise HTTPException(403, 'Presentation notes require access to Estimates.')
    est = await load_estimate(estimate_id, current_user, db)
    if est.type not in ('pre', 'final') or getattr(est, 'deleted_at', None):
        raise HTTPException(400, 'Presentation notes require an active Pre or Final estimate.')
    if est.source_estimate_id:
        est = await synchronize(db, est)
    zone = next((z for z in est.zones if z.id == zone_id), None)
    if zone is None:
        raise HTTPException(404, 'Zone not found in this estimate.')
    select_notes(est, zone, data)
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


class ProposalBrandUpdate(BaseModel):
    brand: Literal["wallpanels", "verona"]


@router.get("/{estimate_id}/presentation-tax")
async def get_presentation_tax(estimate_id: uuid.UUID, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    est = await load_estimate(estimate_id, current_user, db)
    if getattr(est, 'deleted_at', None):
        raise HTTPException(404, 'Estimate not found')
    if est.source_estimate_id:
        est = await synchronize(db, est)
        await db.commit()
        est = await load_estimate(est.id, current_user, db)
    try:
        values = breakdown(est, proposal_subtotal(est))
        options = tax_options(est)
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    return {'id': str(est.id), 'revision': est.revision, 'options': options.model_dump(mode='json'), 'subtotal': str(values.subtotal), 'tax': str(values.tax), 'grand_total': str(values.grand_total)}


@router.patch("/{estimate_id}/presentation-tax", response_model=EstimateOut)
async def update_presentation_tax(estimate_id: uuid.UUID, data: TaxOptions, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    est = await load_estimate(estimate_id, current_user, db)
    if getattr(est, 'deleted_at', None):
        raise HTTPException(404, 'Estimate not found')
    if 'enabled' not in data.model_fields_set:
        raise HTTPException(422, 'Choose whether to add tax to the presentation.')
    select_tax(est, data)
    try:
        breakdown(est, proposal_subtotal(est))
    except ValueError as error:
        raise HTTPException(422, str(error)) from error
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


from app.services.presentation_groups import WorkGroupsInput


@router.patch("/{estimate_id}/presentation-work-groups", response_model=EstimateOut)
async def update_presentation_work_groups(estimate_id: uuid.UUID, data: WorkGroupsInput, db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user)):
    from app.services.presentation_groups import available, select_groups
    est = await load_estimate(estimate_id, current_user, db)
    if not available(current_user, est):
        raise HTTPException(403, 'Work groups are not available for this account and estimate.')
    select_groups(est, data.enabled)
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


class PresentationOptionsUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    show_prices: StrictBool | None = None
    show_grand_total: StrictBool | None = None
    show_calculations: StrictBool | None = None

    @model_validator(mode='after')
    def has_changes(self):
        if self.show_prices is None and self.show_grand_total is None and self.show_calculations is None:
            raise ValueError('Choose a presentation option to change.')
        return self


@router.patch("/{estimate_id}/presentation-options", response_model=EstimateOut)
async def update_presentation_options(
    estimate_id: uuid.UUID,
    data: PresentationOptionsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    if getattr(est, 'deleted_at', None):
        raise HTTPException(404, 'Estimate not found')
    select_display_options(est, data.model_dump(exclude_none=True))
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


@router.patch("/{estimate_id}/proposal-brand", response_model=EstimateOut)
async def update_proposal_brand(
    estimate_id: uuid.UUID,
    data: ProposalBrandUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Existing row lock/revision checks protect other employees' edits. Merge only
    # this setting, preserving selected zone photos and all other layout options.
    est = await load_estimate(estimate_id, current_user, db)
    if getattr(est, "deleted_at", None):
        raise HTTPException(404, "Estimate not found")
    select_brand(est, data.brand)
    touch(est, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


@router.delete("/{estimate_id}", status_code=204)
async def delete_estimate(
    estimate_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Soft delete both versions; never silently purge on a read request."""
    est = await load_estimate(estimate_id, current_user, db)
    root_id = est.source_estimate_id or est.id
    versions = (await db.execute(select(Estimate).where((Estimate.id == root_id) | (Estimate.source_estimate_id == root_id)))).scalars().all()
    for version in versions:
        version.deleted_at = datetime.now(timezone.utc)
        touch(version, current_user)
    await db.commit()


@router.post("/{estimate_id}/restore", response_model=EstimateOut)
async def restore_estimate(
    estimate_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    root_id = est.source_estimate_id or est.id
    versions = (await db.execute(select(Estimate).where((Estimate.id == root_id) | (Estimate.source_estimate_id == root_id)))).scalars().all()
    for version in versions:
        version.deleted_at = None
        touch(version, current_user)
    await db.commit()
    return await load_estimate(estimate_id, current_user, db)


@router.delete("/{estimate_id}/permanent", status_code=204)
async def permanently_delete_estimate(
    estimate_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if not settings.ENABLE_PERMANENT_DELETE:
        raise HTTPException(409, "Permanent deletion is disabled. Estimates remain recoverable in Trash.")
    est = await load_estimate(estimate_id, current_user, db)
    if est.source_estimate_id:
        est = await load_estimate(est.source_estimate_id, current_user, db)
    await db.delete(est)
    await db.commit()


@router.post("/{estimate_id}/duplicate", response_model=EstimateOut, status_code=201)
async def duplicate_estimate(
    estimate_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    src = await load_estimate(estimate_id, current_user, db)
    if src.source_estimate_id:
        src = await synchronize(db, src)
    from copy import deepcopy
    from app.services.estimate_branches import clone
    new_est, mappings = await clone(db, src, src.type)
    new_est.user_id = current_user.id
    new_est.title = f"{src.title or 'Estimate'} (copy)"
    new_est.prepared_by = user_display_name(current_user)
    new_est.created_by_name = user_display_name(current_user)
    new_est.updated_by_name = user_display_name(current_user)
    new_est.status = "draft"
    layout = deepcopy(src.pdf_layout or {})
    from app.services.manual_total_trial import KEY as MANUAL_TOTAL_KEY
    layout.pop(MANUAL_TOTAL_KEY, None)
    from app.services.presentation_groups import KEY as GROUPS_KEY
    layout.pop(GROUPS_KEY, None)
    layout['final_zone_photos'] = {
        mappings['maps']['zones'][ident]: slot
        for ident, slot in layout.get('final_zone_photos', {}).items()
        if ident in mappings['maps']['zones']
    }
    from app.services.zone_ranges import KEY
    if KEY in layout:
        layout[KEY] = {mappings["maps"]["zones"][key]: value for key, value in layout[KEY].items() if key in mappings["maps"]["zones"]}
    from app.services.presentation_notes import KEY as NOTES_KEY, remap
    if NOTES_KEY in layout:
        layout[NOTES_KEY] = remap(src, mappings["maps"]["zones"])
    from app.services.photo_pair_trial import KEY as PAIR_KEY
    if PAIR_KEY in layout:
        layout[PAIR_KEY] = {mappings['maps']['zones'][key]: value for key, value in layout[PAIR_KEY].items() if key in mappings['maps']['zones']}
    if zone_prices.KEY in layout:
        layout[zone_prices.KEY] = zone_prices.remap(src, mappings['maps']['zones'])
    new_est.pdf_layout = layout or None
    new_est.cover_image_id = mappings['maps']['images'].get(str(src.cover_image_id)) if src.cover_image_id else None
    await db.flush()
    full = await load_estimate(new_est.id, current_user, db)
    recalc_totals(full)
    await db.commit()
    return await load_estimate(new_est.id, current_user, db)


# ---- Line Items (direct on estimate, no zone) ----

@router.get("/{estimate_id}/line-items", response_model=List[LineItemOut])
async def list_line_items(
    estimate_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    return est.line_items


@router.post("/{estimate_id}/manual-parse")
async def parse_manual_list(
    estimate_id: uuid.UUID, data: ParseInput,
    db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user),
):
    # Read-only preview: do not hold an estimate edit lock during an external call.
    exists = await db.scalar(select(Estimate.id).where(Estimate.id == estimate_id, Estimate.deleted_at.is_(None)))
    if not exists:
        raise HTTPException(404, "Estimate not found")
    user_id = current_user.id
    await db.rollback()
    return await parse_list(data.text, user_id)


@router.post("/{estimate_id}/manual-batch", response_model=EstimateOut)
async def create_manual_batch(
    estimate_id: uuid.UUID, data: ManualBatch,
    db: AsyncSession = Depends(get_db), current_user: User = Depends(get_current_user),
):
    return await save_batch(estimate_id, data, current_user, db, load_estimate, recalc_totals, touch)


@router.post("/{estimate_id}/line-items", response_model=LineItemOut, status_code=201)
async def create_line_item(
    estimate_id: uuid.UUID,
    data: LineItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    if data.zone_id and not any(zone.id == data.zone_id for zone in est.zones):
        raise HTTPException(404, "Zone not found in this estimate.")
    total = data.total_price
    if (data.calc_type in ("sf", "lf") and data.quantity is not None
            and data.unit_price is not None and "total_price" not in data.model_fields_set):
        total = data.quantity * data.unit_price
    dump = data.model_dump()
    # Snapshot unit_price at creation if not explicitly provided
    if dump.get("original_unit_price") is None and dump.get("unit_price") is not None:
        dump["original_unit_price"] = dump["unit_price"]
    item = LineItem(estimate_id=est.id, **{**dump, "total_price": total})
    db.add(item)
    await db.flush()
    est = await load_estimate(estimate_id, current_user, db)
    recalc_totals(est)
    touch(est, current_user)
    await db.commit()
    result = await db.execute(select(LineItem).where(LineItem.id == item.id))
    return result.scalar_one()


@router.post("/{estimate_id}/line-items/{item_id}/duplicate", response_model=LineItemOut, status_code=201)
async def duplicate_line_item(
    estimate_id: uuid.UUID,
    item_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    source = next((item for item in est.line_items if item.id == item_id), None)
    if source is None:
        raise HTTPException(404, "Line item not found")
    # Copy the saved amount exactly, including manual overrides and pending prices.
    fields = (
        "zone_id", "section", "name", "presentation_name", "description",
        "calc_type", "quantity", "unit", "unit_price", "original_unit_price",
        "total_price", "is_tbd",
    )
    copy = LineItem(estimate_id=est.id, **{field: getattr(source, field) for field in fields})
    siblings = [item for item in est.line_items if item.zone_id == source.zone_id]
    siblings.insert(siblings.index(source) + 1, copy)
    # Normalize ties as well as gaps so the copy stays directly below its source.
    for index, item in enumerate(siblings):
        item.sort_order = index
    db.add(copy)
    await db.flush()
    est = await load_estimate(estimate_id, current_user, db)
    recalc_totals(est)
    touch(est, current_user)
    await db.commit()
    return (await db.execute(select(LineItem).where(LineItem.id == copy.id))).scalar_one()


@router.patch("/{estimate_id}/line-items/{item_id}", response_model=LineItemOut)
async def update_line_item(
    estimate_id: uuid.UUID,
    item_id: uuid.UUID,
    data: LineItemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    result = await db.execute(
        select(LineItem).join(Estimate).where(
            LineItem.id == item_id, LineItem.estimate_id == estimate_id
        )
    )
    item = result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Line item not found")
    fields = data.model_dump(exclude_unset=True)
    if fields.get("zone_id") and not any(zone.id == fields["zone_id"] for zone in est.zones):
        raise HTTPException(404, "Zone not found in this estimate.")
    for field, value in fields.items():
        setattr(item, field, value)
    # Quantity/rate changes derive total for ANY calc type (sf/lf/fixed/manual),
    # but presentation/metadata-only edits preserve manual totals.
    # unless the user is explicitly editing total_price in this request — that is
    # a manual override and must be preserved.
    if ("total_price" not in fields and {"quantity", "unit_price"}.intersection(fields)
            and item.quantity is not None and item.unit_price is not None):
        item.total_price = item.quantity * item.unit_price
    await db.flush()
    est = await load_estimate(estimate_id, current_user, db)
    recalc_totals(est)
    touch(est, current_user)
    await db.commit()
    result = await db.execute(select(LineItem).where(LineItem.id == item_id))
    return result.scalar_one()


@router.delete("/{estimate_id}/line-items/{item_id}", status_code=204)
async def delete_line_item(
    estimate_id: uuid.UUID,
    item_id: uuid.UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    await load_estimate(estimate_id, current_user, db)
    result = await db.execute(
        select(LineItem).join(Estimate).where(
            LineItem.id == item_id, LineItem.estimate_id == estimate_id
        )
    )
    item = result.scalar_one_or_none()
    if not item:
        raise HTTPException(status_code=404, detail="Line item not found")
    await db.delete(item)
    await db.flush()
    est = await load_estimate(estimate_id, current_user, db)
    recalc_totals(est)
    touch(est, current_user)
    await db.commit()


@router.post("/{estimate_id}/line-items/reorder", status_code=204)
async def reorder_line_items(
    estimate_id: uuid.UUID,
    data: ReorderRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    est = await load_estimate(estimate_id, current_user, db)
    all_items = list(est.line_items)
    for zone in est.zones:
        all_items.extend(zone.line_items)
    id_to_item = {i.id: i for i in all_items}
    for idx, item_id in enumerate(data.ordered_ids):
        if item_id in id_to_item:
            id_to_item[item_id].sort_order = idx
    touch(est, current_user)
    await db.commit()
