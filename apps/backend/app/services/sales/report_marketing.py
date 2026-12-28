"""One row per visible active opportunity, with event counts in report time."""

import re
from collections import defaultdict
from decimal import Decimal
from datetime import timedelta

from .report_rules import ADVANCED, QUALIFIED, STANDARD_PIPELINES, booking_type
from .store import now, stamp


def cents(value):
    # Don't inflate ranges, notes, malformed grouping or non-USD currencies.
    text = str(value or "").strip()
    match = re.fullmatch(r"\$?\s*(\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.(\d{1,2}))?\s*(?:USD)?", text, re.I)
    if not match or len(text) > 24:
        return None
    whole = match[1].replace(",", "")
    if len(whole) > 12:
        return None
    amount = int(Decimal(whole + "." + (match[2] or "0")) * 100)
    return amount or None


def meetings(book):
    result = defaultdict(lambda: {"booked": 0, "held": 0, "pending": []})
    ambiguous = 0
    current = now()
    for item in book.bookings.values():
        if item.get("deleted") or booking_type(
            item.get("title"), book.calendars.get(item.get("calendarId"))
        ) != "meeting":
            continue
        status = re.sub(r"[\s_-]", "", str(item.get("appointmentStatus") or "").lower())
        if status == "deleted":
            continue
        created = stamp(item.get("dateAdded"))
        start = stamp(item.get("startTime"))
        booked = bool(created and book.start <= created < book.end)
        scheduled = bool(start and book.start <= start < book.end)
        if not (booked or scheduled):
            continue
        cid = item.get("contactId")
        scope = book.identity(cid)
        if not cid or not scope or not book.by_contact.get(cid):
            continue
        oid = item.get("opportunityId") or scope[0]
        if oid not in book.by_contact[cid]:
            ambiguous += 1
            continue
        row = result[oid]
        row["booked"] += int(booked)
        if scheduled:
            if status in ("showed", "completed", "attended"):
                row["held"] += 1
            elif status not in ("cancelled", "canceled", "noshow", "rescheduled", "invalid"):
                # A confirmed slot isn't proof of attendance. Old archive rows
                # without endTime get a grace period before flagging a meeting.
                end = stamp(item.get("endTime"))
                if (end or start + timedelta(hours=1)) <= current:
                    row["pending"].append(start.isoformat())
    return result, ambiguous


def marketing(book):
    calendar, ambiguous = meetings(book)
    rows = []
    for oid in book.touched.keys() | calendar.keys():
        d = book.deals[oid]
        fields = d["fields"]
        events = []
        if d["created"] and book.start <= d["created"] < book.end:
            events.append("leads")
        for step in ("qualified", "design", "project", "lost"):
            event = book.steps.get((oid, step))
            if event and book.start <= event[1] < book.end:
                events.append(step)

        stage = book.stage_key(d["stage"])
        standard = d["pipeline"] in STANDARD_PIPELINES
        qualified = standard and (
            (oid, "qualified") in book.steps or stage == QUALIFIED or stage in ADVANCED
            or fields.get("qualified", "").casefold() == "qualified"
        )
        design = cents(fields.get("design_budget"))
        project = cents(fields.get("project_total_amount"))
        missing = []
        if not fields.get("lead_source"):
            missing.append("source")
        if qualified and not fields.get("budget"):
            missing.append("budget")
        if standard and ((oid, "design") in book.steps or stage == "DESIGN SOLD") and not design:
            missing.append("design")
        if standard and (
            (oid, "project") in book.steps or (oid, "deposit") in book.steps
            or stage in ("PROJECT SOLD", "DEPOSIT RECEIVED")
        ) and not project:
            missing.append("project")
        slot = calendar.get(oid, {})
        if slot.get("pending"):
            missing.append("meeting")
        reason = d.get("reason")
        rows.append(dict(
            id=oid, name=d["name"], stage=d["stage"], pipeline=d["pipeline"],
            owner=book.current_owner(d["cid"], oid), source=fields.get("lead_source"),
            utm=fields.get("utm_source"), campaign=fields.get("utm_campaign"),
            content=fields.get("utm_content"), budget=fields.get("budget"),
            reason=book.reasons.get(reason, "?" if reason else None),
            events=events, missing=missing, design=design, project=project,
            booked=slot.get("booked", 0), held=slot.get("held", 0),
            pending=sorted(slot.get("pending", [])),
        ))
    return dict(
        rows=sorted(rows, key=lambda row: (row["name"].casefold(), row["id"])),
        location=book.meta.get("location"), people=book.people, ambiguous=ambiguous,
        pipelines=sorted({x for x in book.pipes.values() if book.visible_pipeline(x)}),
        calendars=book.meta.get("calendars", False),
        complete=book.meta.get("complete", False),
        fields=all(k in book.fields.values() for k in (
            "lead_source", "utm_source", "utm_campaign", "utm_content",
            "budget", "design_budget", "project_total_amount",
        )),
    )
