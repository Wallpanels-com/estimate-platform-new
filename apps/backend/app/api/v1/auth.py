from fastapi import APIRouter, Depends, HTTPException, status, Request
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from app.core.database import get_db
from app.core.security import verify_password, get_password_hash, create_access_token
from app.models.user import User
from app.schemas.auth import RegisterRequest, LoginRequest, TokenResponse, UserOut
from app.api.deps import get_current_user
from app.core.config import settings
from app.schemas.auth import PasswordInput, ProfileUpdate
from pydantic import BaseModel
from pydantic import Field
import time
from collections import OrderedDict, deque
from starlette.concurrency import run_in_threadpool

router = APIRouter(prefix="/auth", tags=["auth"])
_attempts = OrderedDict()


def reserve_login(key):
    """Bound in-flight and rejected attempts. Successful sign-in clears the window."""
    now = time.monotonic()
    attempts = _attempts.setdefault(key, deque(maxlen=10))
    _attempts.move_to_end(key)
    if len(_attempts) > 5000:
        _attempts.popitem(last=False)
    if len(attempts) == attempts.maxlen and now - attempts[0] < 300:
        retry = max(1, int(300 - (now - attempts[0])) + 1)
        raise HTTPException(429, 'Too many sign-in attempts. Try again in five minutes.',
                            headers={'Retry-After': str(retry)})
    attempts.append(now)


@router.post("/register", response_model=TokenResponse, status_code=201)
async def register(data: RegisterRequest, db: AsyncSession = Depends(get_db)):
    if settings.PORTAL_AUTH_ENABLED or not settings.ALLOW_SELF_REGISTRATION:
        raise HTTPException(403, "Accounts are created by an existing team member.")
    if len(data.password) < 12 or len(data.password.encode("utf-8")) > 72:
        raise HTTPException(422, "Password must have at least 12 characters and at most 72 UTF-8 bytes.")
    result = await db.execute(select(User).where(User.email == str(data.email).lower()))
    if result.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Email already registered")
    user = User(
        email=str(data.email).lower(),
        name=data.name,
        password_hash=await run_in_threadpool(get_password_hash, data.password),
        role="user",
        page_access=[],  # Public sign-up never grants work pages without approval.
    )
    db.add(user)
    await db.flush()
    token = create_access_token({"sub": str(user.id), "ver": user.token_version})
    return TokenResponse(access_token=token)


@router.post("/login", response_model=TokenResponse)
async def login(data: LoginRequest, db: AsyncSession = Depends(get_db), request: Request = None):
    key = (request.client.host if request and request.client else '', data.email)
    reserve_login(key)
    if settings.PORTAL_AUTH_ENABLED:
        from app.services.portal_identity import portal_request, sign_in
        claims = await portal_request('authenticate', {'login': data.email, 'password': data.password})
        _attempts.pop(key, None)
        return TokenResponse(access_token=await sign_in(db, claims))
    result = await db.execute(select(User).where(User.email == str(data.email).lower()))
    user = result.scalar_one_or_none()
    if not user or getattr(user, "deleted_at", None) or not user.is_active or not await run_in_threadpool(verify_password, data.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Invalid credentials")
    _attempts.pop(key, None)
    token = create_access_token({"sub": str(user.id), "ver": user.token_version})
    return TokenResponse(access_token=token)


class PortalCode(BaseModel):
    code: str = Field(min_length=32, max_length=100)


@router.post('/portal-exchange', response_model=TokenResponse)
async def portal_exchange(data: PortalCode, db: AsyncSession = Depends(get_db)):
    from app.services.portal_identity import portal_request, sign_in
    claims = await portal_request('exchange', {'code': data.code})
    return TokenResponse(access_token=await sign_in(db, claims))


def user_profile(user: User) -> UserOut:
    profile = UserOut.model_validate(user)
    from app.services.page_access import profile_pages, is_access_manager, studio_enabled, estimate_mode
    profile.page_access = profile_pages(user)
    from app.services.page_access import can_use_owner_preview, can_use_hr_pilot
    profile.hr_preview_pilot = can_use_hr_pilot(user)
    profile.owner_preview = can_use_owner_preview(user)
    profile.can_manage_access = is_access_manager(user)
    # Compatibility field for the released interface; not an authorization grant.
    profile.workspace_preview_enabled = bool(user.is_active and not getattr(user, "deleted_at", None))
    from app.services.page_access import can_view_sales
    profile.sales_control_enabled = can_view_sales(user)
    from app.services.page_access import can_view_crm_reports
    profile.crm_reports_enabled = can_view_crm_reports(user)
    # UI rollout only. Never use this field to authorize data access.
    profile.studio_enabled = studio_enabled(user)
    profile.estimate_mode = estimate_mode(user)
    from app.services.page_access import can_view_hr_preview, HR_PREVIEW_SECTIONS
    profile.hr_preview_sections = [section for section in HR_PREVIEW_SECTIONS if can_view_hr_preview(user, section)]
    profile.hr_preview_team_enabled = settings.HR_PREVIEW_TEAM_ENABLED
    from app.services.page_access import can_view_hr_design
    profile.hr_design_enabled = can_view_hr_design(user)
    from app.services.page_access import employee_sections, can_assign_tasks
    profile.assignments_enabled = can_assign_tasks(user)
    profile.employee_sections = employee_sections(user)
    profile.employee_pilot_enabled = bool(profile.employee_sections)
    from app.services.zone_ranges import available
    profile.zone_ranges_enabled = available(user)
    from app.services.presentation_notes import available as notes_available
    profile.presentation_notes_enabled = notes_available(user)
    from app.services.photo_pair_trial import available as pair_available
    profile.photo_pair_trial_enabled = pair_available(user)
    from app.services.service_agreement import available as agreement_available
    profile.service_agreement_trial_enabled = agreement_available(user)
    profile.agentation_enabled = bool(user.is_active and settings.AGENTATION_USER_ID and user.id == settings.AGENTATION_USER_ID)
    identity = getattr(user, '_portal_profile', None)
    if identity is not None:
        profile.email = identity['login']
        profile.name = identity['name']
        profile.portal_managed = True
        profile.agentation_enabled = profile.agentation_enabled and identity.get('module') is None
    return profile


@router.get("/me", response_model=UserOut)
async def me(current_user: User = Depends(get_current_user)):
    return user_profile(current_user)


@router.patch("/me", response_model=UserOut)
async def update_me(
    data: ProfileUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if getattr(current_user, "_portal_profile", None) is not None and data.name is not None:
        raise HTTPException(409, "Update your profile in WALLPANELS OS.")
    values = data.model_dump(exclude_unset=True, exclude_none=True)
    for field, value in values.items():
        setattr(current_user, field, value)
    await db.flush()
    await db.commit()
    return user_profile(current_user)


@router.get("/settings")
async def auth_settings():
    return {"self_registration": settings.ALLOW_SELF_REGISTRATION and not settings.PORTAL_AUTH_ENABLED,
            'portal_auth': settings.PORTAL_AUTH_ENABLED, 'portal_url': settings.PORTAL_BASE_URL,
            "ai_enabled": bool(settings.OPENAI_API_KEY and settings.OPENAI_API_KEY != "local-not-configured")}


class ChangePassword(PasswordInput):
    current_password: str


@router.post("/password", status_code=204)
async def change_password(data: ChangePassword, db: AsyncSession = Depends(get_db), user: User = Depends(get_current_user)):
    if getattr(user, '_portal_profile', None) is not None:
        raise HTTPException(409, 'Change your password in WALLPANELS OS. It applies to both platforms.')
    if not await run_in_threadpool(verify_password, data.current_password, user.password_hash):
        raise HTTPException(400, "Current password is incorrect.")
    user.password_hash = await run_in_threadpool(get_password_hash, data.password)
    user.token_version += 1
    await db.commit()
