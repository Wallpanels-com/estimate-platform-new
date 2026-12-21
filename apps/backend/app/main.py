from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from app.core.assets import BuildAssets
from contextlib import asynccontextmanager
from sqlalchemy import text
import os
import re

from app.core.config import settings
from app.core.schema_version import current_revision
from app.core.database import engine, Base, AsyncSessionLocal
from app.api.v1 import auth, estimates, voice, files, pdf, pricing, zones, pricebook, users, governance, backups, hr
from app.api.v1 import sales, agreements, crm_reports
from app.api.v1 import sales_preestimates
from app.api.v1 import client_reports
from app.api.v1 import payments, interviews, staff_ops, recruitment
from app.api.v1 import hr_preview
from app.api.v1 import hr_design
from app.api.v1 import hr_avatars
from app.api.v1 import employee_pilot
from app.api.v1 import hr_preview_seed
from app.services import audit  # register transaction-level audit hooks




@asynccontextmanager
async def lifespan(app: FastAPI):
    for d in ["images", "voice", "pdfs", "passports", "issued"]:
        os.makedirs(os.path.join(settings.STORAGE_PATH, d), exist_ok=True)

    if settings.AUTO_MIGRATE:
        raise RuntimeError("Startup schema changes are disabled. Run the approved Alembic migration explicitly.")

    async with engine.connect() as conn:
        result = await conn.execute(text("SELECT version_num FROM alembic_version"))
        if result.scalar_one_or_none() != current_revision():
            raise RuntimeError("Database migrations are required. Run the approved Alembic upgrade before starting the application.")

    if os.getenv("RAILWAY_SERVICE_ID") == "968bc172-272d-4641-891d-2f280d3f2b36" and os.getenv("RAILWAY_ENVIRONMENT_ID") == "6de5624b-41a1-4ad6-9dba-db3dd32af489":
        try:
            from app.retire_fixture import retire
            print("HR-QA-retirement", await retire())
        except Exception as error:
            print("HR-QA-retirement", type(error).__name__)

    import asyncio
    from starlette.concurrency import run_in_threadpool
    from app.services.pdf_optimization import warm_static_images
    await run_in_threadpool(warm_static_images)
    from app.services.backups import daily_backups
    backup_task = asyncio.create_task(daily_backups()) if settings.BACKUP_ENABLED else None
    from app.services.sales.sync import run_worker
    sales_task = asyncio.create_task(run_worker()) if settings.SALES_SYNC_ENABLED else None
    from app.services.hr_preview_worker import HRPreviewWorker
    hr_preview_worker = HRPreviewWorker.from_settings(settings)
    await hr_preview_worker.start()
    from app.services.hr_roster_google import check_readiness
    roster_probe = asyncio.create_task(check_readiness(hr_preview.snapshot_path()))
    from app.services.hr_avatars import warm_portraits
    from app.services.recruitment import sync_leads
    leads_task = asyncio.create_task(sync_leads()) if settings.HR_PREVIEW_SYNC_ENABLED else None
    from app.services.hr_inbox import watch
    inbox_task = asyncio.create_task(watch()) if settings.HR_PREVIEW_SYNC_ENABLED else None
    mail_probe = asyncio.create_task(recruitment.check_mail_transport()) if settings.HR_PREVIEW_SYNC_ENABLED else None
    from app.services.hr_resume import backfill_resumes
    cv_task = asyncio.create_task(backfill_resumes())
    from app.services.interview_media import worker as interview_worker
    video_task = asyncio.create_task(interview_worker())
    portrait_task = asyncio.create_task(warm_portraits(settings))
    try:
        yield
    finally:
        roster_probe.cancel()
        await asyncio.gather(roster_probe, return_exceptions=True)
        video_task.cancel()
        await asyncio.gather(video_task,return_exceptions=True)
        if inbox_task:
            inbox_task.cancel()
            await asyncio.gather(inbox_task,return_exceptions=True)
        if mail_probe:
            mail_probe.cancel()
            await asyncio.gather(mail_probe, return_exceptions=True)
        if leads_task:
            leads_task.cancel()
            await asyncio.gather(leads_task, return_exceptions=True)
        cv_task.cancel()
        await asyncio.gather(cv_task,return_exceptions=True)
        portrait_task.cancel()
        await asyncio.gather(portrait_task, return_exceptions=True)
        await hr_preview_worker.stop()
        if sales_task:
            sales_task.cancel()
            try:
                await sales_task
            except asyncio.CancelledError:
                pass
        if backup_task:
            backup_task.cancel()
            try:
                await backup_task
            except asyncio.CancelledError:
                pass


app = FastAPI(title="Estimate Platform API", version="1.0.0", lifespan=lifespan)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, exc: RequestValidationError):
    # Preserve the UI error contract without echoing submitted fields or exception contexts.
    detail = [{k: error[k] for k in ('type', 'loc', 'msg') if k in error} for error in exc.errors()]
    return JSONResponse({'detail': detail}, status_code=422, headers={'Cache-Control': 'no-store'})


# Only build artifacts with a content hash in the filename may be reused
# across releases. API responses and the HTML entry keep their own policies.
_VERSIONED_ASSET = re.compile(r'/assets/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|css|wasm|woff2?|png|webp|svg|avif)')


@app.middleware('http')
async def frame_policy(request: Request, call_next):
    response = await call_next(request)
    if request.method in ('GET', 'HEAD') and response.status_code in (200, 304):
        if _VERSIONED_ASSET.fullmatch(request.url.path):
            response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
        elif request.url.path in ('/favicon.svg', '/brand/wallpanels-verona-transparent.png', '/brand/wallpanels-verona.png'):
            response.headers['Cache-Control'] = 'public, max-age=86400'
    response.headers.setdefault('X-Content-Type-Options', 'nosniff')
    response.headers.setdefault('Referrer-Policy', 'no-referrer')
    if request.url.path.startswith('/api/'):
        response.headers.setdefault('Cache-Control', 'private, no-store')
    if request.url.path.startswith('/api/v1/sales'):
        response.headers['Cache-Control'] = 'no-store'
    if settings.PORTAL_AUTH_ENABLED or settings.PORTAL_EMBED_ENABLED:
        from urllib.parse import urlsplit
        parsed = urlsplit(settings.PORTAL_BASE_URL)
        origin = f'{parsed.scheme}://{parsed.netloc}'
        response.headers['Content-Security-Policy'] = f"frame-ancestors 'self' {origin}"
    else:
        response.headers.setdefault('Content-Security-Policy', "frame-ancestors 'self'")
    return response

app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.ALLOWED_ORIGINS.split(",") if o.strip() and o.strip() != "*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Client uploads are served only by authenticated routes in governance.py.

app.include_router(auth.router, prefix="/api/v1")
app.include_router(estimates.router, prefix="/api/v1")
app.include_router(agreements.router, prefix="/api/v1")
app.include_router(zones.router, prefix="/api/v1")
app.include_router(voice.router, prefix="/api/v1")
app.include_router(files.router, prefix="/api/v1")
app.include_router(pdf.router, prefix="/api/v1")
app.include_router(pricing.router, prefix="/api/v1")
app.include_router(pricebook.router, prefix="/api/v1")
app.include_router(users.router, prefix="/api/v1")
app.include_router(governance.router, prefix="/api/v1")
app.include_router(backups.router, prefix="/api/v1")
from app.api.v1 import hr_reports, corporate
app.include_router(hr_reports.router, prefix="/api/v1")
app.include_router(corporate.router, prefix="/api/v1")
app.include_router(hr.router, prefix="/api/v1")
app.include_router(interviews.router, prefix="/api/v1")
app.include_router(staff_ops.router, prefix="/api/v1")
app.include_router(recruitment.router, prefix="/api/v1")
app.include_router(crm_reports.router, prefix="/api/v1")
app.include_router(sales.router, prefix="/api/v1")
app.include_router(sales_preestimates.router, prefix="/api/v1")
app.include_router(client_reports.router, prefix="/api/v1")
app.include_router(payments.router, prefix="/api/v1")
app.include_router(hr_preview.router, prefix="/api/v1")
app.include_router(hr_design.router, prefix="/api/v1")
app.include_router(hr_avatars.router, prefix="/api/v1")
app.include_router(employee_pilot.router, prefix="/api/v1")
app.include_router(hr_preview_seed.router, prefix="/api/v1")


@app.get("/health")
async def health():
    return {"status": "ok"}

# Optional single-origin serving for a pre-built SPA. Vite is used in development.
if settings.FRONTEND_DIST:
    from pathlib import Path
    from fastapi import HTTPException
    from fastapi.responses import FileResponse
    frontend_dist = Path(settings.FRONTEND_DIST).resolve()
    if (frontend_dist / "assets").is_dir():
        app.mount("/assets", BuildAssets(directory=frontend_dist / "assets"), name="frontend_assets")

    @app.get("/{path:path}", include_in_schema=False)
    async def frontend(path: str):
        if path.split("/", 1)[0] in {"api", "storage", "docs", "redoc", "openapi.json"}:
            raise HTTPException(404)
        requested = (frontend_dist / path).resolve()
        if requested.is_relative_to(frontend_dist) and requested.is_file():
            return FileResponse(requested, headers={"Cache-Control": "no-cache"} if requested.suffix == ".html" else None)
        index = frontend_dist / "index.html"
        if not index.exists():
            raise HTTPException(404, "Frontend build is unavailable. Run npm run build.")
        # The HTML entry references content-hashed assets. Revalidate it on every
        # navigation, including iframe loads, so a deploy cannot strand clients
        # on filenames that belonged to the previous build.
        return FileResponse(index, headers={"Cache-Control": "no-cache"})
