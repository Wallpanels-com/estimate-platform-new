"""Authenticated and guest readers share the same bounded, in-memory preview."""
import asyncio
from pathlib import Path

from fastapi import HTTPException, Response
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from app.core.config import settings
from app.services.corporate_word import convert

_slots = asyncio.Semaphore(2)
_HEADERS = {"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
            "X-Robots-Tag": "noindex, nofollow", "Content-Security-Policy": "sandbox"}


async def preview(file):
    path = Path(settings.STORAGE_PATH) / "hr-files" / str(file.candidate_id) / str(file.id)
    if not path.is_file():
        raise HTTPException(404, "CV unavailable.", headers=_HEADERS)
    suffix = Path(file.name).suffix.lower()
    if suffix in (".docx", ".doc"):
        async with _slots:
            raw = await run_in_threadpool(path.read_bytes)
            pdf = await run_in_threadpool(convert, raw, file.name)
        return Response(pdf, media_type="application/pdf", headers=_HEADERS)
    mime = {".txt": "text/plain", ".pdf": "application/pdf"}.get(suffix)
    if not mime:
        raise HTTPException(415, "Unsupported preview.", headers=_HEADERS)
    return FileResponse(path, media_type=mime, headers=_HEADERS)
