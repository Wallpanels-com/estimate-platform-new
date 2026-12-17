from pydantic import field_validator, Field
from pydantic_settings import BaseSettings
from typing import Literal
from uuid import UUID


class Settings(BaseSettings):
    DATABASE_URL: str = Field(repr=False)
    SECRET_KEY: str = Field(repr=False)
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60 * 24 * 7
    OPENAI_API_KEY: str = Field(default="", repr=False)
    GROQ_API_KEY: str = Field(default="", repr=False)
    MANUAL_IMPORT_GROQ_API_KEY: str = Field(default="", repr=False)
    MANUAL_IMPORT_AI_MODEL: str = "openai/gpt-oss-120b"
    HR_GOOGLE_CLIENT_ID: str = ""
    HR_GOOGLE_CLIENT_SECRET: str = Field(default="", repr=False)
    HR_GOOGLE_REDIRECT_URI: str = "https://estimate-platform-production.up.railway.app/api/v1/hr/recruitment/google/callback"
    HR_SMTP_HOST: str = "smtp.gmail.com"
    HR_SMTP_PASSWORD: str = Field(default="", repr=False)
    HR_AI_MODEL: str = "openai/gpt-oss-120b"
    # Trusted account UUID to confirmed handle. Never sourced from editable profile fields.
    EMPLOYEE_DIRECTORY_HANDLES: str = Field(default="", repr=False)
    CORPORATE_LIBRARY_KEY: str = Field(default="", repr=False)
    HR_DOCUMENT_KEY: str = Field(default="", repr=False)
    HR_EMPLOYEE_FOLDER_ID: str = ""
    HR_MIAMI_DOCUMENTS_INDEX: str = Field(default="", repr=False)
    HR_MIAMI_DOCUMENTS_UNASSIGNED: str = Field(default="", repr=False)
    HR_PREVIEW_SNAPSHOT_PATH: str = ""
    # Legacy environment switch for the isolated import/thumbnail worker, not account grants.
    HR_PREVIEW_TEAM_ENABLED: bool = False
    HR_PREVIEW_SYNC_ENABLED: bool = False
    HR_PREVIEW_SEED_ENABLED: bool = False
    SALES_GHL_LOCATION_ID: str = ""
    SALES_GHL_TOKEN: str = Field(default="", repr=False)
    SALES_GROQ_API_KEY: str = Field(default="", repr=False)
    SALES_AI_MODEL: str = "openai/gpt-oss-120b"
    SALES_SYNC_ENABLED: bool = False
    SALES_HISTORY_DAYS: int = 90
    SALES_AI_DAILY_LIMIT: int = 0
    SALES_ASR_DAILY_LIMIT: int = 0
    SALES_AI_ARCHIVE_AUTOMATIC: bool = False
    SALES_PREESTIMATE_ENABLED: bool = False
    SALES_PREESTIMATE_START_AT: str = ""
    SALES_PREESTIMATE_GROQ_API_KEY: str = Field(default="", repr=False)
    SALES_PREESTIMATE_MODEL: str = "openai/gpt-oss-20b"
    SALES_PREESTIMATE_PHOTO_MODEL: str = "qwen/qwen3.8-27b"
    SALES_PREESTIMATE_DAILY_TOKEN_LIMIT: int = Field(default=50000, ge=0)
    FRONTEND_DIST: str = ""
    AGENTATION_USER_ID: UUID | None = None
    ACCESS_MANAGER_USER_ID: UUID | None = None
    STORAGE_PATH: str = "/data"
    MAX_UPLOAD_SIZE_MB: int = 20
    PDF_PHOTO_OPTIMIZATION_ENABLED: bool = True
    PRE_ESTIMATE_DESIGN: Literal["v1", "v2"] = "v2"
    ALLOWED_ORIGINS: str = "http://localhost:5190,http://127.0.0.1:5190"
    ALLOW_SELF_REGISTRATION: bool = False
    PORTAL_AUTH_ENABLED: bool = False
    PORTAL_EMBED_ENABLED: bool = False
    PORTAL_BASE_URL: str = "https://edu.wallpanels.com"
    PORTAL_BRIDGE_SECRET: str = Field(default="", repr=False)
    AUTO_MIGRATE: bool = False
    ENABLE_PERMANENT_DELETE: bool = False
    REQUIRE_ESTIMATE_REVISION: bool = True
    BACKUP_ENABLED: bool = False
    BACKUP_ENDPOINT: str = ""
    BACKUP_BUCKET: str = ""
    BACKUP_REGION: str = "auto"
    BACKUP_ACCESS_KEY_ID: str = Field(default="", repr=False)
    BACKUP_SECRET_ACCESS_KEY: str = Field(default="", repr=False)
    BACKUP_ADDRESSING_STYLE: str = "path"

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def use_async_postgres_driver(cls, value: str) -> str:
        """Accept standard provider URLs while keeping SQLAlchemy async."""
        if value.startswith("postgres://"):
            return "postgresql+asyncpg://" + value.removeprefix("postgres://")
        if value.startswith("postgresql://"):
            return "postgresql+asyncpg://" + value.removeprefix("postgresql://")
        return value

    class Config:
        hide_input_in_errors = True
        env_file = ".env"
        extra = "ignore"


settings = Settings()
