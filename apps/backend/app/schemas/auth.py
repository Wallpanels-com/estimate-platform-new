from pydantic import BaseModel, EmailStr, Field, field_validator
from typing import Literal
import uuid
from datetime import datetime
import re


def login_identifier(value: str) -> str:
    value = value.strip().lower()
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.@+\-]{2,253}", value):
        raise ValueError("Use a login with letters, numbers, dots, underscores or hyphens.")
    return value


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str
    name: str | None = None


class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str
    _login = field_validator("email")(login_identifier)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"


class UserOut(BaseModel):
    estimate_mode: Literal["create", "view"] | None = None
    id: uuid.UUID
    email: str
    name: str | None
    role: str
    is_active: bool
    onboarding_completed: bool
    agentation_enabled: bool = False
    workspace_preview_enabled: bool = False
    studio_enabled: bool = False
    page_access: list[str] | None = None
    owner_preview: bool = False
    hr_preview_pilot: bool = False
    can_manage_access: bool = False
    presentation_notes_enabled: bool = False
    photo_pair_trial_enabled: bool = False
    service_agreement_trial_enabled: bool = False
    zone_ranges_enabled: bool = False
    sales_control_enabled: bool = False
    crm_reports_enabled: bool = False
    hr_preview_sections: list[str] = Field(default_factory=list)
    hr_preview_team_enabled: bool = False
    hr_design_enabled: bool = False
    assignments_enabled: bool = False
    employee_pilot_enabled: bool = False
    employee_sections: list[str] = Field(default_factory=list)
    portal_managed: bool = False
    created_at: datetime

    class Config:
        from_attributes = True


class PasswordInput(BaseModel):
    password: str = Field(min_length=12, max_length=72)

    @field_validator("password")
    @classmethod
    def bcrypt_limit(cls, password):
        if len(password.encode("utf-8")) > 72:
            raise ValueError("Password must be at most 72 UTF-8 bytes.")
        return password


PageKey = Literal["estimates", "quick_estimate", "price_book", "users", "trash", "hr", "sales_control", "crm_reports", "payments",
                  "hr_workspace", "hr_preview_overview", "hr_preview_recruitment", "hr_preview_employees",
                  "hr_preview_leave", "hr_preview_documents", "hr_preview_onboarding",
                  "hr_preview_compensation", "hr_preview_analytics", "hr_preview_settings",
                  "employee_pilot", "employee_pilot_overview", "employee_pilot_leave", "employee_pilot_tasks",
                  "employee_pilot_documents", "employee_pilot_onboarding", "employee_pilot_profile", "employee_pilot_board"]


class UserCreate(PasswordInput):
    estimate_mode: Literal["create", "view"] | None = None
    page_access: list[PageKey] = Field(default_factory=list, max_length=26)

    @field_validator("page_access")
    @classmethod
    def unique_access(cls, pages):
        if len(set(pages)) != len(pages):
            raise ValueError("Choose each page only once.")
        return pages

    email: str = Field(min_length=3, max_length=254)
    _login = field_validator("email")(login_identifier)
    name: str = Field(min_length=1, max_length=120)
    role: Literal["user"] = "user"


class UserUpdate(BaseModel):
    email: str | None = Field(default=None, min_length=3, max_length=254)

    @field_validator("email")
    @classmethod
    def normalize_login(cls, value):
        return login_identifier(value) if value is not None else None

    name: str | None = Field(default=None, min_length=1, max_length=120)
    role: Literal["user"] | None = None
    is_active: bool | None = None


class ProfileUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    onboarding_completed: bool | None = None


class UserAccessUpdate(BaseModel):
    estimate_mode: Literal["create", "view"] | None = None
    pages: list[PageKey] = Field(max_length=26)
    expected_updated_at: datetime

    @field_validator('pages')
    @classmethod
    def unique_pages(cls, pages):
        if len(set(pages)) != len(pages):
            raise ValueError('Choose each page only once.')
        return pages


class UserAccessOut(BaseModel):
    studio_enabled: bool = False
    estimate_mode: Literal["create", "view"] | None = None
    pages: list[PageKey]
    updated_at: datetime
    protected_owner: bool
