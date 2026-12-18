"""Private, bounded, rebuildable projections on the persistent volume.

One SQLite file per GHL location, separate from PostgreSQL and public assets.
Only keep fields needed for attribution, status, drill-downs and short excerpts.
"""

import hashlib
import json
import re
import shutil
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from app.core.config import settings

from .report_rules import AUTOMATION, SERVICE, plain
from .store import loc, stamp

MIB = 1024**2
MAX_BYTES = 384 * MIB
RESERVE = 1024 * MIB
SCHEMA = """
CREATE TABLE IF NOT EXISTS progress(resource TEXT PRIMARY KEY,state TEXT,due INTEGER,error INTEGER);
CREATE TABLE IF NOT EXISTS threads(id TEXT PRIMARY KEY,cid TEXT,name TEXT,owner TEXT,cursor TEXT,due INTEGER);
CREATE INDEX IF NOT EXISTS queued ON threads(due) WHERE due IS NOT NULL;
CREATE TABLE IF NOT EXISTS info(kind TEXT,id TEXT,body TEXT,PRIMARY KEY(kind,id));
CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY,cid TEXT,thread TEXT,at INTEGER,kind TEXT,direction TEXT,
 author TEXT,source TEXT,status TEXT,duration INTEGER,body TEXT,activity TEXT,mail_thread TEXT);
CREATE INDEX IF NOT EXISTS timeline ON events(at);
CREATE INDEX IF NOT EXISTS activities ON events(at) WHERE activity IS NOT NULL;
CREATE INDEX IF NOT EXISTS mails ON events(mail_thread) WHERE mail_thread IS NOT NULL;
"""


def path():
    return (
        Path(settings.STORAGE_PATH).resolve()
        / "crm-private"
        / (hashlib.sha256(loc().encode()).hexdigest()[:24] + ".sqlite3")
    )


def limits(usage):
    # On a 1 GiB mount a fixed 1 GiB reserve disables even the first calendar.
    # Keep at least 1/5 of the entire volume plus a WAL / page-write margin.
    reserve = min(RESERVE, max(192 * MIB, usage.total // 5))
    cap = min(MAX_BYTES, usage.total // 12)
    return reserve, cap


def space_available(bulk=False):
    f = path()
    root = next(p for p in f.parents if p.exists())
    usage = shutil.disk_usage(root)
    reserve, cap = limits(usage)
    # Stop bulk imports before current calendar and field lookups get blocked.
    margin = (20 if bulk else 4) * MIB
    return usage.free > reserve + 16 * MIB + margin and (
        not f.exists() or f.stat().st_size < cap - margin
    )


@contextmanager
def archive(write=False):
    f = path()
    if write:
        f.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if not space_available():
            raise OSError("Report storage paused")
        if not f.exists():
            f.touch(mode=0o600)
    elif not f.exists():
        yield None
        return
    db = sqlite3.connect(
        f.as_uri() + ("?mode=rwc" if write else "?mode=ro"), uri=True, timeout=4
    )
    try:
        db.execute("pragma cache_size=-4096")
        if write:
            db.execute("pragma journal_mode=wal")
            size = db.execute("pragma page_size").fetchone()[0]
            _, cap = limits(shutil.disk_usage(f.parent))
            db.execute(f"pragma max_page_count={cap // size}")
            db.execute("pragma journal_size_limit=4194304")
            if not db.execute("pragma user_version").fetchone()[0]:
                db.executescript(SCHEMA + "PRAGMA user_version=1;")
        else:
            db.execute("pragma query_only=on")
            db.execute("begin")
        with db:
            yield db
    finally:
        db.close()


def project(item, thread="", cid="", mail=False):
    if item.get("locationId", loc()) != loc():
        raise ValueError("Unexpected location")
    at = stamp(item.get("dateAdded"))
    kind = item.get("messageType") or ""
    if str(item.get("type")) == "45":
        kind = "TYPE_REACTION"
    elif str(item.get("type")) == "37":
        kind = "TYPE_INTERNAL_COMMENT"
    cid = item.get("contactId") or cid
    if not at or not item.get("id") or not cid or not kind:
        return
    activity = item.get("activity")
    if kind.startswith("TYPE_ACTIVITY"):
        if not isinstance(activity, dict) or activity.get("type") not in (
            "opportunity_stage_updated",
            "opportunity_created",
            "opportunity_status_updated",
            "appointment_created",
        ):
            return
        data = activity.get("data") or {}
        if not isinstance(data, dict):
            return
        activity = json.dumps(
            {
                "type": activity["type"],
                "data": {
                    k: data.get(k)
                    for k in ("id", "stage", "status", "appointmentTitle")
                },
            },
            separators=(",", ":"),
        )
    else:
        activity = None
    call = (item.get("meta") or {}).get("call") or {}
    source = item.get("source")
    body = plain((item.get("subject") or "") + " " + (item.get("body") or "")[:8000])
    if kind in ("TYPE_INTERNAL_COMMENT", "TYPE_INTERNAL_NOTE", "TYPE_NOTE"):
        body = ""
    if source in AUTOMATION and item.get("direction") != "inbound":
        # Automated copy is not part of manager performance or conversation summaries.
        body = (
            "[internal]"
            if SERVICE.search(body)
            or (mail and "@wallpanels.com" in str(item.get("to")).lower())
            else ""
        )
    if mail and item.get("direction") == "outbound":
        domains = re.findall(r"@([a-z0-9._-]+)", str(item.get("to") or "").lower())
        if domains and all(domain == "wallpanels.com" for domain in domains):
            body = "[internal]"
    return (
        item["id"],
        cid,
        item.get("conversationId") or thread,
        int(at.timestamp() * 1000),
        kind,
        item.get("direction"),
        item.get("userId"),
        source,
        call.get("status") or item.get("status"),
        call.get("duration") or item.get("duration"),
        body,
        activity,
        item.get("threadId") if mail else None,
    )


def save_events(db, rows, refresh=False):
    cmd = "INSERT INTO events VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO "
    cmd += (
        "UPDATE SET source=excluded.source,status=excluded.status,duration=excluded.duration,body=excluded.body,author=excluded.author,mail_thread=excluded.mail_thread WHERE events.source IS NOT excluded.source OR events.status IS NOT excluded.status OR events.duration IS NOT excluded.duration OR events.author IS NOT excluded.author OR events.body IS NOT excluded.body OR events.mail_thread IS NOT excluded.mail_thread"
        if refresh
        else "NOTHING"
    )
    db.executemany(cmd, (r for r in rows if r))


def events(db, start, end):
    # Keep a lookback for dated stage entries without scanning old message bodies.
    sql = """SELECT * FROM events WHERE at>=? AND at<?
        UNION ALL SELECT * FROM events WHERE activity IS NOT NULL AND at<? ORDER BY at,id"""
    first = int(start.timestamp() * 1000)
    for row in db.execute(sql, (first, int(end.timestamp() * 1000), first)):
        yield (
            *row[:3],
            stamp(row[3]),
            *row[4:11],
            json.loads(row[11]) if row[11] else None,
        )
