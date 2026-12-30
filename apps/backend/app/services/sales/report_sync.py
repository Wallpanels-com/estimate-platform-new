"""Supplement Sales Control with a low-priority read-only collector.

Network operations never hold a database transaction. Progress and each
batch commit atomically. Failed reads leave the prior snapshot available.
"""

import asyncio
import json
import logging
import time
from datetime import timedelta

from .client import GhlError
from .report_archive import archive, project, save_events, space_available
from .store import loc, now, stamp

log = logging.getLogger(__name__)
RESOURCES = (
    "deal_fields",
    "lost_reasons",
    "calendar",
    "recent_channels",
    "recent_email",
    "archive_email",
    "archive_channels",
    "archive",
    "calendar_history",
    "threads",
)


def progress(name):
    with archive() as db:
        if not db:
            return {}, 0
        row = db.execute(
            "SELECT state,due FROM progress WHERE resource=?", (name,)
        ).fetchone()
        return (json.loads(row[0]), row[1]) if row else ({}, 0)


def store_page(name, state, delay, apply=None, error=False):
    with archive(True) as db:
        before = db.total_changes
        if apply:
            apply(db)
        changed = db.total_changes != before
        db.execute(
            "INSERT OR REPLACE INTO progress VALUES(?,?,?,?)",
            (name, json.dumps(state), int(time.time()) + delay, error),
        )

    if changed and name in ("recent_channels", "recent_email", "calendar", "lost_reasons", "deal_fields"):
        from .report_data import notify_change

        notify_change()


def calendar_batch(db, calendars, events):
    for item in calendars:
        db.execute(
            "INSERT OR REPLACE INTO info VALUES('report_calendars',?,?)",
            (item["id"], json.dumps({"name": item.get("name")})),
        )
    for item in events:
        if not item.get("contactId") or item.get("locationId", loc()) != loc():
            continue
        r = db.execute(
            "SELECT body FROM info WHERE kind='appointments' AND id=?", (item["id"],)
        ).fetchone()
        prev = json.loads(r[0]) if r else None
        previous = stamp(prev.get("dateUpdated")) if prev else None
        incoming = stamp(item.get("dateUpdated"))
        if previous and incoming and previous > incoming:
            continue
        row = {
            k: item.get(k)
            for k in (
                "id",
                "contactId",
                "calendarId",
                "title",
                "startTime",
                "endTime",
                "opportunityId",
                "dateAdded",
                "dateUpdated",
                "appointmentStatus",
                "assignedUserId",
                "deleted",
            )
        }
        # A reschedule can omit creation metadata or name a different editor.
        if prev:
            row["dateAdded"] = prev.get("dateAdded") or row["dateAdded"]
            row["dateUpdated"] = row["dateUpdated"] or prev.get("dateUpdated")
        row["creator"] = (prev or {}).get("creator") or (
            {} if item.get("rescheduledAt") else item.get("createdBy")
        )
        if row != prev:
            db.execute(
                "INSERT OR REPLACE INTO info VALUES('appointments',?,?)",
                (item["id"], json.dumps(row)),
            )


async def fetch(c, name, state, started):
    if name == "lost_reasons":
        skip = state.get("skip", 0)
        result = await c.get(
            "/opportunities/lost-reason",
            {"locationId": loc(), "limit": 100, "skip": skip},
        )
        # Keep previous labels for historical opportunities when options retire.
        labels = [
            (r.get("_id") or r.get("id"), json.dumps({"name": r["name"]}))
            for r in result["lostReasons"]
            if (r.get("_id") or r.get("id")) and r.get("name")
            and r.get("locationId", loc()) == loc()
        ]

        def save_labels(db):
            db.executemany(
                "INSERT OR REPLACE INTO info VALUES('lost_reasons',?,?)", labels
            )

        offset = skip + len(result["lostReasons"])
        if skip < offset < int(result.get("total") or 0) and offset < 1000:
            return {"skip": offset}, 2, save_labels
        return {}, 3600, save_labels
    if name == "deal_fields":
        rows = (
            await c.get(f"/locations/{loc()}/customFields", {"model": "opportunity"})
        )["customFields"]

        def apply(db):
            db.execute("DELETE FROM info WHERE kind='deal_fields'")
            db.executemany(
                "INSERT INTO info VALUES('deal_fields',?,?)",
                [
                    (r["id"], json.dumps({k: r.get(k) for k in ("fieldKey", "name")}))
                    for r in rows
                ],
            )

        return {}, 3600, apply
    if name in ("recent_channels", "recent_email"):
        # Re-read finalized call statuses and individual emails, even when
        # HighLevel has not changed lastMessageBody or lastMessageDate.
        state.setdefault("complete", True)
        state.setdefault("last", (started - timedelta(days=1)).isoformat())
        return await export_page(c, name, state, started)
    if name in ("archive_channels", "archive_email"):
        if state.get("complete"):
            return state, 86400, None
        return await export_page(c, name, state, started)
    if name == "archive":
        if state.get("complete"):
            return state, 86400, None
        params = {
            "locationId": loc(),
            "limit": 100,
            "sort": "desc",
            "sortBy": "last_message_date",
        }
        if state.get("cursor") is not None:
            params["startAfterDate"] = state["cursor"]
        rows = (await c.get("/conversations/search", params))["conversations"]

        def apply(db):
            db.executemany(
                "INSERT OR IGNORE INTO threads VALUES(?,?,?,?,NULL,0)",
                [
                    (
                        r["id"],
                        r["contactId"],
                        r.get("contactName") or r.get("fullName"),
                        r.get("assignedTo"),
                    )
                    for r in rows
                ],
            )

        if len(rows) < 100:
            return {"complete": True}, 86400, apply
        sort = rows[-1].get("sort")
        cursor = (
            sort[0]
            if isinstance(sort, list) and sort
            else rows[-1].get("lastMessageDate")
        )
        if not cursor or state.get("cursor") == cursor:
            raise ValueError("Archive cursor stalled")
        return {"cursor": cursor}, 2, apply
    if name == "threads":
        with archive() as db:
            item = (
                db.execute(
                    "SELECT id,cid,cursor FROM threads WHERE due<=? ORDER BY due LIMIT 1",
                    (time.time(),),
                ).fetchone()
                if db
                else None
            )
        if not item:
            return {}, 60, None
        tid, cid, cursor = item
        params = {"limit": 100}
        if cursor:
            params["lastMessageId"] = cursor
        try:
            result = (await c.get("/conversations/" + tid + "/messages", params))[
                "messages"
            ]
            rows = result["messages"]
            nxt = result.get("lastMessageId") if result.get("nextPage") else None
            if result.get("nextPage") and (not rows or not nxt or nxt == cursor):
                raise ValueError("Thread cursor stalled")
        except (GhlError, ValueError):
            with archive(True) as db:
                db.execute(
                    "UPDATE threads SET due=? WHERE id=?",
                    (int(time.time()) + 86400, tid),
                )
            raise

        def apply(db):
            save_events(
                db,
                (
                    project(r, tid, cid)
                    for r in rows
                    if r.get("messageType") != "TYPE_EMAIL"
                ),
            )
            db.execute(
                "UPDATE threads SET cursor=?,due=? WHERE id=?",
                (nxt, 0 if nxt else None, tid),
            )

        return {}, 1, apply
    historical = name == "calendar_history"
    if state.get("complete") and historical:
        return state, 86400, None
    calendars = []
    if not state.get("ids"):
        calendars = (await c.get("/calendars/", {"locationId": loc()}))["calendars"]
        if not calendars:
            raise ValueError("No calendars returned")
        state = {
            "ids": [x["id"] for x in calendars],
            "index": 0,
            "end": (started + timedelta(days=90)).isoformat(),
            "previous": state.get("completed_at"),
        }
    end = stamp(state["end"])
    start = end - timedelta(days=90 if historical else 120)
    data = await c.get(
        "/calendars/events",
        {
            "locationId": loc(),
            "calendarId": state["ids"][state["index"]],
            "startTime": int(start.timestamp() * 1000),
            "endTime": int(end.timestamp() * 1000),
        },
    )
    events = data["events"]

    def apply(db):
        calendar_batch(db, calendars, events)

    state["index"] += 1
    if state["index"] < len(state["ids"]):
        return state, 2, apply
    # The first available WallPanels activity was in January 2024.
    if historical and start.year >= 2024:
        return {**state, "index": 0, "end": start.isoformat()}, 3, apply
    return (
        {"complete": True, "completed_at": started.isoformat()},
        86400 if historical else 45,
        apply,
    )


async def export_page(c, resource, state, started):
    mail = resource.endswith("_email")
    hot = state.get("complete")
    end = stamp(state.get("end")) or started
    first = (end - timedelta(microseconds=1)).replace(
        day=1, hour=0, minute=0, second=0, microsecond=0
    )
    if hot:
        first = stamp(state["last"]) - timedelta(hours=2)
    elif first.year < 2024:
        first = first.replace(year=1970, month=1)

    def iso(d):
        return d.isoformat(timespec="milliseconds").replace("+00:00", "Z")

    query = {
        "locationId": loc(),
        "limit": 400 if mail else 1000,
        "sortOrder": "desc",
        "startDate": iso(first),
        "endDate": iso(end),
    }
    if mail:
        query["channel"] = "Email"
    if state.get("cursor"):
        query["cursor"] = state["cursor"]
    try:
        d = await c.get("/conversations/messages/export", query)
    except GhlError as exc:
        if exc.status in (400, 404, 410, 422) and state.pop("cursor", None):
            return {**state, "read": 0}, 10, None
        raise

    def apply(db):
        save_events(
            db, (project(item, mail=mail) for item in d["messages"]), refresh=True
        )

    cursor = d.get("nextCursor")
    read = state.get("read", 0) + len(d["messages"])
    if cursor and d["messages"]:
        if state.get("cursor") == cursor:
            raise ValueError("Export cursor stalled")
        return (
            {
                **state,
                "cursor": cursor,
                "end": end.isoformat(),
                "read": read,
                "expected": state.get("expected") or d.get("total"),
            },
            1,
            apply,
        )
    shortfall = max(0, int(state.get("expected") or d.get("total") or 0) - read)
    progress = {
        "shortfall": state.get("shortfall", 0) + (0 if hot else shortfall),
        "through": first.isoformat(),
        "last": state.get("last") or started.isoformat(),
    }
    if hot or first.year == 1970:
        return (
            {
                **progress,
                "complete": True,
                "last": end.isoformat() if hot else progress["last"],
                "recent_gap": shortfall,
            },
            (120 if mail else 75) if hot else 1,
            apply,
        )
    return {**progress, "end": first.isoformat()}, 1, apply


async def poll_reports(c):
    # One reader, bounded pages and shared GHL rate limiter. Isolate all
    # storage and network failures from sales, estimates and live traffic.
    try:
        for name in RESOURCES:
            if not space_available():
                await asyncio.sleep(300)
                return
            if name not in (
                "calendar",
                "deal_fields",
                "recent_email",
                "recent_channels",
            ) and not space_available(bulk=True):
                continue
            state, due = progress(name)
            if due > time.time():
                continue
            try:
                result = await fetch(c, name, dict(state), now())
                await asyncio.to_thread(store_page, name, *result)
            except Exception as exc:
                limited = isinstance(exc, GhlError) and exc.status == 429
                await asyncio.to_thread(
                    store_page, name, state, 300 if limited else 120, None, True
                )
                log.warning(
                    "CRM report collector deferred %s (%s)", name, type(exc).__name__
                )
                if limited:
                    await asyncio.sleep(300)
                    return
            await asyncio.sleep(0.35)
    except Exception:
        log.warning("CRM report storage unavailable; retry deferred")
        await asyncio.sleep(300)


def capture_activity(rows, thread, cid):
    """Keep new stage/booking history after a thread's initial backfill.

    Bulk export omits timeline activity. Reuse the live read, including notes,
    without issuing another request or scheduling a PostgreSQL job.
    """
    try:
        if not space_available(bulk=True):
            return
        projected = [
            project(r, thread, cid)
            for r in rows
            if r.get("activity") or r.get("messageType") == "TYPE_INTERNAL_COMMENT"
        ]
        if any(projected):
            with archive(True) as db:
                before = db.total_changes
                save_events(db, projected)
                changed = db.total_changes != before
            if changed:
                from .report_data import notify_change

                notify_change()
    except Exception:
        log.warning("Supplemental CRM activity unavailable; live polling continues")
