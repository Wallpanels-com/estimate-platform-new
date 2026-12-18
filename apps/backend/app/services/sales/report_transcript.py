"""Owner report call evidence, read only and fetched strictly on demand."""

import re

import httpx
from fastapi import HTTPException
from fastapi.responses import StreamingResponse

from app.core.config import settings
from .client import GhlClient, GhlError, READ_PATHS
from .store import get_record, loc

PRIVATE = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "same-origin",
}
MAX_AUDIO = 25 * 1024 * 1024
MAX_TEXT = 100_000
MAX_SEGMENTS = 2_000
ID = re.compile(r"[A-Za-z0-9_-]{1,128}")
TOPIC = re.compile(
    r"\b(?:design|panels?|wall|cost|price|quote|measurements?|estimate|dimensions?|"
    r"installation|budget|project|проект\w*|размер\w*|цен\w*|панел\w*|смет\w*)\b",
    re.I,
)
NEXT = re.compile(
    r"\b(?:call back|send|email|appointment|schedule|meeting|tomorrow|next week|"
    r"not interested|stop calling|перезвон\w*|пришл\w*|отправ\w*|встреч\w*|завтра)\b",
    re.I,
)


def _verified_history_call(book, message_id, contact_id):
    if not getattr(book, "preview", False):
        return False
    from .report_brief import _cached

    primary = book.threads.get(contact_id)
    threads = {primary[0]} if primary else set()
    threads.update(h.thread for h in book.inbox.values() if h.cid == contact_id)
    for thread in threads:
        if not book.can_read_thread(contact_id, thread):
            continue
        item = _cached((loc(), "verified", contact_id, thread, message_id))
        if item and item["role"] == "recording" and not item.get("voice"):
            return True
    return False


def _require_call(book, message_id, contact_id):
    if (
        not ID.fullmatch(loc())
        or not ID.fullmatch(message_id)
        or not ID.fullmatch(contact_id)
        or book.meta.get("location") != loc()
        or (
            not _verified_history_call(book, message_id, contact_id)
            and not any(
                h.ref == message_id and h.cid == contact_id
                for h in book.rows.get("answered", ())
            )
        )
    ):
        raise HTTPException(404, "Call not found in this report.", headers=PRIVATE)


def _extract(segments):
    """Quote actual speech, with no inferred speaker identity or commitments."""
    candidates = (
        part.strip()
        for item in segments
        for part in re.split(r"(?<=[.!?])\s+", item["text"])
    )
    topic = action = fallback = ""
    for line in candidates:
        if len(line) < 8 or "may be recorded" in line.casefold():
            continue
        if not topic and TOPIC.search(line):
            topic = line
        if NEXT.search(line):
            action = line
        if len(line) > len(fallback):
            fallback = line
    quotes = dict.fromkeys((topic or action or fallback, action))
    return " ".join(
        line if len(line) <= 210 else line[:209].rstrip() + "…"
        for line in quotes
        if line
    )


def _result(status, source=None, segments=None, truncated=False):
    return dict(
        status=status,
        source=source,
        segments=segments or [],
        summary=_extract(segments) if segments else "",
        truncated=truncated,
    )


def _normalize(data, source):
    # HighLevel returns sentences (sometimes a single sentence) or nested data.
    for _ in range(3):
        if not isinstance(data, dict) or "text" in data or "transcript" in data:
            break
        data = next(
            (
                data[k]
                for k in ("segments", "transcriptions", "transcription", "data")
                if k in data
            ),
            None,
        )
    rows = data if isinstance(data, list) else [data]
    segments = []
    remaining = MAX_TEXT
    truncated = False
    for item in rows:
        if isinstance(item, str):
            item = {"text": item}
        if not isinstance(item, dict):
            continue
        value = item.get("transcript") or item.get("text")
        if not isinstance(value, str) or not value.strip():
            continue
        if len(segments) >= MAX_SEGMENTS or not remaining:
            truncated = True
            break
        text = " ".join(value.split())
        if len(text) > remaining:
            truncated = True
            text = text[:remaining]
        remaining -= len(text)
        # mediaChannel is an index, not an agent/customer role.
        channel = str(item.get("mediaChannel"))
        start = str(item.get("startTime"))
        segments.append(
            dict(
                text=text,
                channel=channel if re.fullmatch(r"[0-9]{1,3}", channel) else None,
                start_ms=int(start) if re.fullmatch(r"[0-9]{1,9}", start) else None,
            )
        )
    if not segments:
        return _result("unavailable")
    if all(item["start_ms"] is not None for item in segments):
        segments.sort(key=lambda item: item["start_ms"])
    return _result("available", source, segments, truncated)


async def transcript(db, book, message_id, contact_id):
    _require_call(book, message_id, contact_id)
    # Single primary-key lookup. Never enqueue Sales Control transcription jobs.
    row = await get_record(db, "transcripts", message_id)
    cached = None
    if row and row.active and row.contact_id == contact_id:
        payload = row.payload
        if payload.get("contactId") == contact_id and payload.get("id") == message_id:
            cached = payload.get("segments")
    await db.rollback()  # Release the read transaction before network I/O.

    def share(result):
        if getattr(book, "preview", False) and result["segments"]:
            from .report_brief import _remember

            _remember(
                (loc(), "audio", message_id),
                " ".join(e["text"] for e in result["segments"])[:12000],
            )
        return result

    if cached:
        result = _normalize(cached, "sales_control")
        if result["segments"]:
            return share(result)
    if getattr(book, "preview", False):
        from .report_brief import _cached

        if shared := _cached((loc(), "audio", message_id)):
            result = _normalize({"text": shared}, "history")
            result["truncated"] = len(shared) >= 12000
            return result
    client = GhlClient()
    try:
        client.client.headers["Version"] = "v3"
        payload = await client.get(
            f"/conversations/locations/{loc()}/messages/{message_id}/transcription"
        )
        return share(_normalize(payload, "highlevel"))
    except GhlError as exc:
        return _result(
            {
                400: "unavailable",
                404: "unavailable",
                401: "denied",
                403: "denied",
                429: "limited",
            }.get(exc.status, "error")
        )
    finally:
        await client.close()


class _Audio(StreamingResponse):
    """Close the upstream socket even if the browser stops playback early."""

    def __init__(self, client, upstream, mime):
        self.client = client
        self.upstream = upstream
        super().__init__(self._chunks(), media_type=mime, headers=PRIVATE)

    async def _chunks(self):
        size = 0
        async for block in self.upstream.aiter_bytes(64 * 1024):
            size += len(block)
            if size > MAX_AUDIO:
                # Chunked upstream, response headers already sent. Abort rather
                # than present a truncated conversation as a complete recording.
                raise RuntimeError("Recording exceeded the streaming limit.")
            yield block

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            await self.upstream.aclose()
            await self.client.close()


async def recording(db, book, message_id, contact_id):
    _require_call(book, message_id, contact_id)
    await db.rollback()
    path = f"/conversations/messages/{message_id}/locations/{loc()}/recording"
    if not READ_PATHS.fullmatch(path) or not settings.SALES_GHL_TOKEN:
        raise HTTPException(403, "Recording access unavailable.", headers=PRIVATE)
    # GhlClient.get(binary=True) would buffer the entire audio file on the server.
    client = GhlClient()
    upstream = None
    try:
        await client.pace()
        request = client.client.build_request(
            "GET", path, headers={"Version": "v3", "Accept-Encoding": "identity"}
        )
        upstream = await client.client.send(request, stream=True)
        if upstream.status_code != 200:
            code = {400: 404, 404: 404, 401: 403, 403: 403, 429: 429}
            raise HTTPException(
                code.get(upstream.status_code, 502),
                "Recording unavailable.",
                headers=PRIVATE,
            )
        mime = upstream.headers.get("content-type", "").split(";")[0].strip().lower()
        if mime == "application/octet-stream":
            mime = "audio/mpeg"
        if not re.fullmatch(r"audio/[a-z0-9.+-]+", mime):
            raise HTTPException(502, "Invalid recording format.", headers=PRIVATE)
        length = upstream.headers.get("content-length", "")
        if length.isdigit() and int(length) > MAX_AUDIO:
            raise HTTPException(413, "Recording too large.", headers=PRIVATE)
        return _Audio(client, upstream, mime)
    except httpx.HTTPError:
        await client.close()
        raise HTTPException(502, "Recording unavailable.", headers=PRIVATE) from None
    except BaseException:
        if upstream is not None:
            await upstream.aclose()
        await client.close()
        raise
