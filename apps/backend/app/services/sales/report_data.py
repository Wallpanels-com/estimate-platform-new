"""Bounded projections from the local mirror. No external calls on navigation."""

import asyncio
import heapq
import json
import time
from datetime import datetime, timedelta

from sqlalchemy import func, select, text
from starlette.concurrency import run_in_threadpool

from app.models.sales import SalesJob, SalesSync
from app.models.sales import SalesRecord as R

from .report_archive import archive, events, space_available
from .report_engine import ZONE, Ledger
from .report_rules import CHANNELS, FORMS, STEPS, card_items
from .store import loc, now, stamp

DEALS = """select external_id as id, changed_at, contact_id as cid,occurred_at as created,
 payload->>'createdAt' as created_at, payload->>'name' as name,
 payload#>>'{contact,name}' as contact_name,
 payload->>'assignedTo' as owner,payload->>'pipelineId' as pipeline_id,
 payload->>'pipelineStageId' as stage_id,payload->>'source' as source,
 payload->>'lastStageChangeAt' as stage_at,payload->>'lastStatusChangeAt' as status_at,
 payload->>'status' as status,payload->>'lostReasonId' as reason,payload->'customFields' as fields
 from sales_records where location_id=:loc and active and kind='opportunities'"""

# Reuse only normalized inputs, never an earlier filter or permission decision.
# store.save updates changed_at when the payload changes, not on every sync.
# An unchanged payload can still have a different contact or event timestamp.
DEAL_VERSIONS = """select external_id, changed_at, contact_id, occurred_at
 from sales_records where location_id=:loc and active and kind='opportunities'"""
MAX_REUSED_DEALS = 20_000
MAX_REUSED_FIELDS = 200_000


async def deal_rows(db, previous):
    args = {"loc": loc()}
    if not previous:
        return (await db.execute(text(DEALS), args)).mappings().all()
    versions = (await db.execute(text(DEAL_VERSIONS), args)).all()
    rows, changed = {}, []
    for ident, version, cid, created in versions:
        old = previous.get(ident)
        if old and old["changed_at"] == version:
            rows[ident] = dict(old, cid=cid, created=created)
        else:
            rows[ident] = None
            changed.append(ident)
    if changed:
        fresh = await db.execute(
            text(DEALS + " and external_id = any(cast(:ids as varchar[]))"),
            {**args, "ids": changed},
        )
        for row in fresh.mappings():
            rows[row["id"]] = row
    # A deal deactivated between reads will be absent from the second result.
    return [row for row in rows.values() if row is not None]


# The live mirror fills the gap between export polls. Its date index bounds this
# query even when the owner opens an all-time report.
LIVE = """select external_id,contact_id,parent_id,occurred_at,
 case when payload->>'type'='37' then 'TYPE_INTERNAL_COMMENT'
      when payload->>'type'='45' then 'TYPE_REACTION'
      else payload->>'messageType' end,
 payload->>'direction',payload->>'userId',payload->>'source',
 coalesce(payload#>>'{meta,call,status}',payload->>'status'),
 coalesce(payload#>>'{meta,call,duration}',payload->>'duration'),
 case when payload->>'type'='37' or payload->>'messageType'='TYPE_INTERNAL_COMMENT' then ''
      when payload->>'messageType' in ('TYPE_EMAIL','TYPE_CUSTOM_EMAIL')
           and payload->>'direction'='outbound'
           and lower(payload->>'to') like '%@wallpanels.com%'
           and replace(lower(payload->>'to'),'@wallpanels.com','') not like '%@%'
           then '[internal]'
      else left(payload->>'body',420) end,payload->'activity'
 from sales_records where location_id=:loc and active and kind='messages'
 and occurred_at>=:start and occurred_at<:end order by occurred_at,external_id"""


# GHL's inbox index arrives before the separate message jobs finish. Fetch
# only the same two-day window as LIVE. Never use a digest to infer a KPI.
THREADS = """select external_id,contact_id,occurred_at,
 coalesce(nullif(payload->>'fullName',''),payload->>'contactName') as name,
 payload->>'assignedTo' as owner, payload->>'lastMessageDirection' as direction,
 payload->>'lastMessageType' as kind, payload->>'lastMessageDate' as last_date,
 payload->>'isLastMessageInternalComment' as note,
 left(payload->>'lastMessageBody',420) as excerpt,
 payload->'opportunities' as opportunities
 from sales_records where location_id=:loc and active and kind='conversations'
 and occurred_at>=:start and occurred_at<:end order by occurred_at,external_id"""


def merge_threads(book, threads):
    for row in threads:
        cid = row["contact_id"]
        thread = row["external_id"]
        if not cid or not thread:
            continue
        # A header may predate the mirrored opportunity. Fail closed for
        # known out-of-scope opportunities, even for mixed contacts.
        if "((verona))" in (row["name"] or "").lower() or any(
            not book.visible_pipeline(
                book.pipes.get(o.get("pipelineId")),
                book.stage_names.get(o.get("pipelineStageId")),
            )
            for o in (row["opportunities"] or []) if isinstance(o, dict)
        ):
            book.restricted_contacts.add(cid)
            continue
        if row["name"]:
            book.contacts[cid] = row["name"]
        book.threads[cid] = (thread, row["owner"] or book.threads.get(cid, ("", None))[1])


def merge_digests(book, threads):
    for row in threads:
        # lastMessageType can reference a previous call when the actual
        # newest item was a private staff comment. Never expose its body.
        kind = "TYPE_INTERNAL_COMMENT" if row["note"] == "true" else row["kind"]
        if not kind or not row["last_date"]:
            continue
        # Email recipients are only present on actual messages. A conversation
        # header alone can't distinguish internal mail or a delivery alert.
        if kind in ("TYPE_EMAIL", "TYPE_CUSTOM_EMAIL") and row["direction"] != "inbound":
            continue
        book.inbox_event((
            "", row["contact_id"], row["external_id"], row["occurred_at"], kind,
            row["direction"], None, None, None, None, row["excerpt"], None,
        ), digest=True)


async def load(db, start, end, pipeline, source, *, preview=False, recruitment=False, previous=None):
    book = Ledger(start, end, pipeline, source, preview=preview, recruitment=recruitment)
    await db.execute(text("SET LOCAL statement_timeout = '8s'"))
    args = {"loc": loc(), "start": max(start, now() - timedelta(days=2)), "end": end}
    lookups = (
        await db.execute(
            select(R.kind, R.external_id, R.payload).where(
                R.location_id == loc(),
                R.active.is_(True),
                R.kind.in_(["users", "pipelines"]),
            )
        )
    ).all()
    book.voice = set(
        (
            await db.scalars(
                select(R.payload["messageId"].astext).where(
                    R.location_id == loc(), R.kind == "calls"
                )
            )
        ).all()
    )
    deals = await deal_rows(db, previous)
    owners = (
        await db.execute(
            text("""
        select external_id, payload->>'assignedTo' from sales_records
        where location_id=:loc and kind='contacts' and active
        and payload->>'assignedTo' is not null
    """),
            args,
        )
    ).all()
    book.contact_owners.update(owners)
    changes = (
        await db.execute(
            select(R.occurred_at, R.payload)
            .where(R.location_id == loc(), R.active.is_(True), R.kind == "stage_events")
            .order_by(R.occurred_at.desc())
        )
    ).all()
    live = (await db.execute(text(LIVE), args)).all() if end > args["start"] else []
    threads = (
        (await db.execute(text(THREADS), args)).mappings().all()
        if preview and end > args["start"] else []
    )
    resources = {
        r.resource: r
        for r in (
            await db.scalars(
                select(SalesSync).where(
                    SalesSync.location_id == loc(),
                    SalesSync.resource.in_(
                        [
                            "recent",
                            "history",
                            "opportunities",
                            "opportunity_changes",
                            "pipelines",
                            "users",
                        ]
                    ),
                )
            )
        ).all()
    }
    recent = resources.get("recent")
    # Per-page success does not mean we reached the end of an update window.
    # Report the most recent completed scan or completed changes poll only.
    opportunities = resources.get("opportunities")
    changes_poll = resources.get("opportunity_changes")
    full_scan = stamp(opportunities.state.get("completed_at")) if opportunities else None
    checked = changes_poll.last_success if changes_poll and changes_poll.state.get("complete") else None
    deals_checked = max(filter(None, (full_scan, checked)), default=None)
    jobs = await db.scalar(
        select(func.count())
        .select_from(SalesJob)
        .where(SalesJob.location_id == loc(), SalesJob.kind == "messages")
    )
    book.meta = dict(
        location=loc(),
        asof=end.isoformat(),
        last=recent.last_success if recent else None,
        deals_checked=deals_checked,
        messages=jobs,
        errors=[k for k, r in resources.items() if r.error],
        complete=bool(full_scan),
    )
    # Release the pooled connection before reading the file or aggregating events.
    await db.commit()
    return await run_in_threadpool(assemble, book, lookups, deals, changes, live, threads)


def assemble(book, lookups, deals, changes, live, threads=()):
    with archive() as db:
        state = {}
        mail = set()
        if db:
            for key, data, error in db.execute(
                "select resource,state,error from progress"
            ):
                state[key] = json.loads(data)
                if error:
                    book.meta["errors"].append(key)
            for key, cid, name, owner in db.execute(
                "select id,cid,name,owner from threads"
            ):
                book.threads[cid] = (key, owner)
                if name:
                    book.contacts[cid] = name
            lookups.extend(
                (kind, key, json.loads(body))
                for kind, key, body in db.execute("select * from info")
            )
            # Only resolve live email conversation IDs. A full scan of every
            # historic email per refresh cost more as the archive grew.
            ids = [r[0] for r in live if r[4] == "TYPE_EMAIL"]
            for start in range(0, len(ids), 400):
                chunk = ids[start : start + 400]
                marks = ",".join("?" for _ in chunk)
                mail.update(
                    k[0]
                    for k in db.execute(
                        f"select distinct mail_thread from events where mail_thread in ({marks})",
                        chunk,
                    )
                )

        def done(k):
            return state.get(k, {}).get("complete")

        if not space_available(bulk=True):
            book.meta["errors"].append("storage")
        pending = (
            db.execute("select count(*) from threads where due is not null").fetchone()[
                0
            ]
            if db
            else 0
        )
        scanned = db.execute("select count(*) from threads").fetchone()[0] if db else 0
        calendar = state.get("calendar", {})
        book.meta.update(
            scanned=scanned,
            pending=pending,
            complete=bool(
                book.meta["complete"]
                and done("archive")
                and not pending
                and done("archive_email")
                and done("archive_channels")
            ),
            gaps=sum(
                state.get(k, {}).get(flag, 0)
                for k in (
                    "archive_email",
                    "archive_channels",
                    "recent_email",
                    "recent_channels",
                )
                for flag in ("shortfall", "recent_gap")
            ),
            calendars=bool(
                done("calendar_history")
                and (calendar.get("completed_at") or calendar.get("previous"))
            ),
        )
        for kind, key, row in lookups:
            if kind == "users":
                book.people[key] = row.get("name") or "—"
            if kind == "pipelines":
                book.pipes[key] = row.get("name")
                stages = [s for s in row.get("stages") or ()
                          if isinstance(s, dict) and s.get("id") and s.get("name")]
                book.stage_options[key] = [s["name"] for s in stages]
                book.stage_pipes.update({s["id"]: key for s in stages})
                book.stage_names.update({s["id"]: s["name"] for s in stages})
            if kind == "deal_fields":
                field = (row.get("fieldKey") or "").removeprefix("opportunity.")
                book.fields[key] = field
                book.labels[field] = (row.get("name") or field).replace(
                    " (Required)", ""
                )
            if kind == "lost_reasons":
                book.reasons[key] = row["name"]
            if kind == "report_calendars":
                book.calendars[key] = row.get("name")
            if kind == "appointments":
                book.bookings[key] = row
        book.meta["forms"] = all(
            k in book.fields.values() for group in FORMS for k in group
        )
        book.deal_inputs = {}
        remaining_fields = MAX_REUSED_FIELDS
        for r in deals:
            row = dict(r)
            if not isinstance(row["fields"], tuple):
                row["fields"] = tuple(card_items(row["fields"]))
            book.deal(row.copy())
            if (row["id"] in book.deals and len(book.deal_inputs) < MAX_REUSED_DEALS
                    and len(row["fields"]) <= remaining_fields):
                book.deal_inputs[row["id"]] = row
                remaining_fields -= len(row["fields"])
        deals.clear()
        merge_threads(book, threads)
        for when, r in changes:
            oid = r.get("opportunityId")
            if oid not in book.deals:
                continue
            before, after = r["before"], r["after"]
            if before.get("assignedTo") != after.get("assignedTo"):
                book.handoffs[oid].append((when, before.get("assignedTo")))
            if before.get("pipelineStageId") != after.get("pipelineStageId"):
                key = STEPS.get(
                    book.stage_key(book.stage_for(
                        book.deals[oid]["pipeline_id"], after.get("pipelineStageId")
                    ))
                )
                stage_at = stamp(r.get("stageAt"))
                book.transition(oid, key, stage_at or when, None, "snapshot" if stage_at else "observed")
            if before.get("status") != after.get("status") and after.get("status") in (
                "won",
                "lost",
                "abandoned",
            ):
                status_at = stamp(r.get("statusAt"))
                book.transition(
                    oid,
                    after["status"],
                    status_at or when,
                    None,
                    "status" if status_at else "observed",
                )
        current = {r[0]: r for r in live if r[4] != "TYPE_EMAIL" or r[0] not in mail}
        history = events(db, book.start, book.end) if db else []
        # A cached conversation can retain a provisional status indefinitely.
        # Resolve overlapping rows only within the live window, leaving older
        # events streaming. An export can finish after the last thread refresh.
        if db and current:
            for ident, kind, author, source, status, seconds in db.execute(
                """SELECT id,kind,author,source,status,duration FROM events
                   WHERE at>=? AND at<? AND (kind='TYPE_CALL' OR direction='outbound')""",
                (
                    int(max(book.start, now() - timedelta(days=3)).timestamp() * 1000),
                    int(book.end.timestamp() * 1000),
                ),
            ):
                if ident not in current or kind != current[ident][4]:
                    continue
                row = list(current[ident])
                if kind == "TYPE_CALL":
                    if (status in ("completed", "connected") and seconds) or (
                        book.preview
                        and row[8]
                        in (
                            None,
                            "",
                            "queued",
                            "initiated",
                            "ringing",
                            "in-progress",
                            "pending",
                        )
                        and status
                        in (
                            "missed",
                            "no-answer",
                            "busy",
                            "voicemail",
                            "canceled",
                            "failed",
                        )
                    ):
                        row[8:10] = (status, seconds)
                elif kind.removeprefix("TYPE_") in CHANNELS:
                    if row[8] in (
                        None,
                        "",
                        "pending",
                        "sending",
                        "queued",
                        "scheduled",
                        "sent",
                    ) and status in (
                        "delivered",
                        "read",
                        "sent",
                        "failed",
                        "undelivered",
                        "bounced",
                        "cancelled",
                        "canceled",
                    ):
                        row[8] = status
                else:
                    continue
                row[6] = row[6] or author
                row[7] = row[7] or source
                current[ident] = row
        for row in heapq.merge(
            current.values(),
            (r for r in history if r[0] not in current),
            key=lambda r: r[3],
        ):
            book.message(row)
    merge_digests(book, threads)
    book.finish()
    return book


# One immutable snapshot shared by the totals, detail drawer and export. One
# entry per process to bound RAM. The lock also coalesces concurrent refreshes.
_lock = asyncio.Lock()
_snapshot = None
_expiry = None


_revision = 0


def notify_change():
    """Called after collector commit. Retain a short floor to coalesce bursts."""
    global _revision
    _revision += 1


def expire():
    global _snapshot
    _snapshot = None


async def new_activity(db, book):
    # The live mirror may commit in a different process. Probe only the new
    # part of the date index, once per shared snapshot, never GHL per viewer.
    # Moving an existing deal doesn't change its creation date. The collector
    # records that change separately, even if the contact never sent a message.
    until = now()
    if book.end <= datetime.combine(until.astimezone(ZONE).date(), datetime.min.time(), ZONE):
        return False
    return bool(await db.scalar(text("""
        select 1 from sales_records
        where location_id=:loc and active
          and kind in ('messages', 'conversations', 'opportunities', 'stage_events')
        and occurred_at>=:start and occurred_at<=:end limit 1
    """), {"loc": loc(), "start": book.end, "end": until}))


async def snapshot(
    db, first, last, pipeline, source, *, preview=False, refresh=False, recruitment=False
):
    global _snapshot, _expiry
    key = (loc(), first, last, pipeline, source, preview, recruitment)
    long_range = (last - first).days > 90
    async with _lock:
        now_mono = time.monotonic()
        if (
            _snapshot
            and _snapshot[0] == key
            and now_mono < _snapshot[1]
            # A manual refresh reloads the local mirror. Bound repeated clicks
            # and coalesce simultaneous requests without polling GHL per user.
            and (not refresh or now_mono < _snapshot[5])
            and (
                not preview
                or _snapshot[3] == _revision
                or now_mono < _snapshot[4]
            )
        ):
            if (
                not preview or long_range or now_mono < _snapshot[4]
                or not await new_activity(db, _snapshot[2])
            ):
                if now_mono >= _snapshot[4]:
                    _snapshot = (*_snapshot[:4], now_mono + 4, _snapshot[5])
                return _snapshot[2]
        previous = None
        if _snapshot and _snapshot[0][0] == key[0] and _snapshot[0][-2:] == key[-2:]:
            previous = getattr(_snapshot[2], "deal_inputs", None)
        if _expiry:
            _expiry.cancel()
        _snapshot = None
        start = datetime.combine(first, datetime.min.time(), ZONE)
        end = min(
            datetime.combine(last + timedelta(days=1), datetime.min.time(), ZONE), now()
        )
        revision = _revision
        book = await load(db, start, end, pipeline, source, preview=preview,
                          recruitment=recruitment, previous=previous)
        completed = time.monotonic()
        _snapshot = (
            key,
            completed + (90 if long_range else 14),
            book,
            revision,
            completed + (45 if long_range else 4),
            completed + (10 if long_range else 2),
        )
        _expiry = asyncio.get_running_loop().call_later(120, expire)
        return book
