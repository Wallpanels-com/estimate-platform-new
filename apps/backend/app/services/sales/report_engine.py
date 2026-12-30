"""Deterministic event ledger. Each dashboard count is the length of a drill-down."""

from collections import Counter, defaultdict
from datetime import datetime
from statistics import median
from typing import NamedTuple
from zoneinfo import ZoneInfo

from .report_rules import (
    ADVANCED,
    AUTOMATION,
    BAD,
    CHANNELS,
    DECLINE,
    EARLY,
    FORMS,
    MANUAL,
    NOTES,
    STANDARD_PIPELINES,
    QUALIFIED,
    SERVICE,
    STEPS,
    booking_status,
    booking_type,
    card_values,
    missing,
    plain,
    signal,
)
from .store import stamp

ZONE = ZoneInfo("America/New_York")
UNKNOWN = "unknown"

INBOX_CHANNELS = CHANNELS | NOTES | {
    "CALL", "VOICEMAIL", "REACTION", "SMS_REACTION", "TIKTOK", "CUSTOM",
    "NO_SHOW", "LIVECHAT",
}


# Metrics displayed in the report strip and activity plot. "reached" is
# counted after deduplication across the selected owners below.
TREND_METRICS = frozenset({
    "calls", "connections", "messages", "qualified", "booked", "leads",
    "design", "project", "lost", "cards", "checked", "missing", "skipped",
    "issues", "dialogs", "incoming", "waiting", "callback",
})


class Hit(NamedTuple):
    at: datetime
    cid: str
    owner: str
    oid: str = ""
    thread: str = ""
    kind: str = ""
    text: str = ""
    basis: str = "author"
    seconds: int = 0
    ref: str = ""
    delivery: str = ""
    direction: str = ""


def selection(value):
    if isinstance(value, str):
        return frozenset([value]) if value else frozenset()
    return frozenset(filter(None, value))


class Ledger:
    def __init__(self, start, end, pipeline="", source="", *, preview=False, recruitment=False):
        self.preview = preview
        self.recruitment = recruitment
        self.start = start
        self.end = end
        self.pipeline = pipeline
        self.source = selection(source)
        self.people = {}
        self.sources = Counter()
        self.threads = {}
        self.contacts = {}
        self.contact_owners = {}
        self.last_call = {}
        self.deals = {}
        self.by_contact = defaultdict(list)
        self.excluded = set()
        # WallPanels opportunity.lead_source also works during a cold start
        # before the hourly custom field catalogue arrives. Synced keys win.
        self.fields = {"f2Zf2ZWmA8gJ78Gru5EK": "lead_source"}
        self.labels = {}
        self.reasons = {}
        self.calendars = {}
        self.rows = defaultdict(list)
        self.steps = {}
        self.bookings = {}
        self.handoffs = defaultdict(list)
        self.voice = set()
        self.pending = {}
        self.pending_rows = defaultdict(list)
        self.checks = {}
        self.identifiers = {}
        # The inbox covers all visible activity. self.last stays strictly
        # human communication for response times, alerts and pending replies.
        self.inbox = {}
        self.restricted_contacts = set()
        self.last = {}
        self.hints = {}
        self.touched = {}
        self.reached = {}
        self.conversions = {}
        self.connected = defaultdict(list)
        self.meta = {}
        self.stage_names = {}
        self.stage_options = {}
        self.stage_pipes = {}
        self.pipes = {}

        self.missed = {}

    def stage_key(self, name):
        value = (name or "").upper()
        if self.preview and value == "DESIGN SOLD (CHEAP LEAD)":
            return "DESIGN SOLD"
        return value

    def visible_pipeline(self, name, stage=""):
        if not name:
            return False
        return self.recruitment or all(
            (value or "").strip().casefold() != "recruiting"
            for value in (name, stage)
        )

    def stage_for(self, pipeline_id, stage_id):
        if self.stage_pipes.get(stage_id, pipeline_id) != pipeline_id:
            return ""
        return self.stage_names.get(stage_id, "")

    def deal(self, d):
        oid, cid = d["id"], d["cid"] or "deal:" + d["id"]
        d["cid"] = cid
        # The generic mirror time can be a lastMessageDate. Pipeline cohorts
        # are based on the opportunity's own creation time, never activity.
        d["created"] = stamp(d.pop("created_at", None)) or d["created"]
        contact = d.pop("contact_name", None)
        d["name"] = d["name"] or contact or ""
        d["stage"] = self.stage_for(d["pipeline_id"], d["stage_id"])
        d["pipeline"] = self.pipes.get(d["pipeline_id"], "")
        if (
            not self.visible_pipeline(d["pipeline"], d["stage"])
            or "verona" in str(d["source"]).lower()
            or "((verona))" in (d["name"] or "").lower()
            or "((verona))" in (contact or "").lower()
        ):
            self.excluded.add(cid)
            self.restricted_contacts.add(cid)
            return
        if self.pipeline and d["pipeline"] != self.pipeline:
            self.excluded.add(cid)
            return
        d["fields"] = card_values(d.get("fields"), self.fields)
        # Keep raw Source for the visibility checks above and other pipelines.
        # Marketing tracks the form/channel on the deal, never a contact or UTM.
        if (
            d["pipeline"] in STANDARD_PIPELINES
            and (d["stage"] or "").strip().casefold() != "recruiting"
        ):
            d["source"] = d["fields"].get("lead_source")
        self.sources[d["source"] or "—"] += 1
        if self.source and (d["source"] or "—") not in self.source:
            self.excluded.add(cid)
            return
        self.deals[oid] = d
        self.by_contact[cid].append(oid)
        self.contacts[cid] = contact or self.contacts.get(cid) or d["name"] or "—"
        step = STEPS.get(self.stage_key(d["stage"]))
        if step:
            self.transition(oid, step, stamp(d["stage_at"]), None, "snapshot")
        if d["status"] in ("lost", "abandoned", "won"):
            self.transition(oid, d["status"], stamp(d["status_at"]), None, "status")

    def transition(self, oid, step, at, author, basis):
        if not at or not step or oid not in self.deals or at >= self.end:
            return
        # A name shared by another pipeline is not evidence of this sales milestone.
        if step in STEPS.values() and self.deals[oid]["pipeline"] not in STANDARD_PIPELINES:
            return
        key = oid, step
        previous = self.steps.get(key)
        # Earliest known entry per deal, prefer the dated GHL event to poll time.
        if not previous or (basis == "observed", at, not author) < (
            previous[0] == "observed",
            previous[1],
            not previous[2],
        ):
            self.steps[key] = (basis, at, author)

    def current_owner(self, cid, oid=""):
        return (
            (self.deals[oid]["owner"] if oid else None)
            or self.contact_owners.get(cid)
            or self.threads.get(cid, ("", None))[1]
            or UNKNOWN
        )

    def responsible(self, oid, at):
        who = self.deals[oid]["owner"]
        for when, before in self.handoffs[oid]:
            if when > at:
                who = before
        return who or UNKNOWN

    def identity(self, cid, thread=""):
        if cid in self.restricted_contacts:
            return None
        deals = self.by_contact.get(cid, [])
        if not deals and (cid in self.excluded or self.pipeline or self.source):
            return None
        # Communication belongs to a contact. Do not guess between concurrent deals.
        oid = deals[0] if len(deals) == 1 and cid not in self.excluded else ""
        return oid, self.current_owner(cid, oid)

    def add(self, metric, hit):
        self.people.setdefault(hit.owner, "—")
        self.rows[metric].append(hit)
        if hit.oid:
            self.touched[hit.oid] = max(hit.at, self.touched.get(hit.oid, hit.at))

    def can_read_thread(self, cid, thread):
        # Multiple GHL conversations can belong to a single contact. Only
        # trust a pair actually observed on a permitted report row.
        if self.identity(cid) is None:
            return False
        event = self.inbox.get(thread)
        if event:
            return event.cid == cid
        pair = self.threads.get(cid)
        return bool(pair and pair[0] == thread)

    def inbox_event(self, m, *, digest=False):
        ident, cid, thread, at, kind, direction, author, source, status, duration, body, _ = m
        if not cid or not kind or not at or not self.start <= at < self.end:
            return
        channel = kind.removeprefix("TYPE_")
        if channel not in INBOX_CHANNELS or status in ("draft", "scheduled"):
            return
        scope = self.identity(cid)
        if not scope:
            return
        thread = thread or "missing:" + cid
        prior = self.inbox.get(thread)
        if prior and (
            prior.at > at or (digest and (at - prior.at).total_seconds() < 1)
        ):
            return
        note = channel in NOTES
        if not note and direction not in ("inbound", "outbound"):
            return
        automated = ident in self.voice or source in AUTOMATION
        excerpt = "" if note or (digest and channel in ("CALL", "VOICEMAIL")) else plain(body)
        if not note and (
            excerpt == "[internal]"
            or ((automated or digest) and direction == "outbound" and SERVICE.search(excerpt))
        ):
            return
        oid, owner = scope
        if note:
            channel = "INTERNAL_COMMENT"
            # GHL reports "delivered" even for staff-only notes.
            direction = status = ""
        elif channel == "SMS_REACTION":
            channel = "REACTION"
        if direction == "inbound":
            basis = "owner"
        elif automated:
            basis = "system"
        elif author:
            basis, owner = "author", author
        else:
            basis = "unknown"
        seconds = 0
        if channel in ("CALL", "VOICEMAIL") and str(duration).replace(".", "", 1).isdigit():
            seconds = int(float(duration))
        self.inbox[thread] = Hit(
            at, cid, owner, oid, thread, channel, excerpt, basis, seconds,
            ident or "", status or "", direction,
        )

    def message(self, m):
        (
            ident,
            cid,
            thread,
            at,
            kind,
            direction,
            author,
            source,
            status,
            duration,
            body,
            activity,
        ) = m
        if not cid or not at or not kind:
            return
        if thread and (cid not in self.threads or self.threads[cid][0] != thread):
            self.threads[cid] = (thread, self.threads.get(cid, (None, None))[1])
        thread = thread or "missing:" + cid
        cid = self.identifiers.setdefault(cid, cid)
        thread = self.identifiers.setdefault(thread, thread)
        author = self.identifiers.setdefault(author, author)
        if kind.startswith("TYPE_ACTIVITY"):
            event = activity or {}
            if not isinstance(event, dict):
                return
            info = event.get("data") or {}
            if not isinstance(info, dict):
                return
            if event.get("type") in (
                "opportunity_stage_updated",
                "opportunity_created",
                "opportunity_status_updated",
            ):
                stage = info.get("stage")
                if isinstance(stage, dict) and (
                    event.get("type") != "opportunity_status_updated"
                    or stage.get("oldStageName")
                    and stage.get("oldStageName") != stage.get("newStageName")
                ):
                    self.transition(
                        info.get("id"),
                        STEPS.get(self.stage_key(stage.get("newStageName"))),
                        at,
                        author,
                        "history",
                    )
            if event.get("type") == "opportunity_status_updated":
                status = info.get("status")
                if isinstance(status, dict):
                    status = status.get("newStatus")
                if (
                    status == "open"
                    and self.start <= at < self.end
                    and info.get("id") in self.deals
                ):
                    key = info["id"]
                    self.add(
                        "reopened",
                        Hit(
                            at,
                            cid,
                            self.responsible(key, at),
                            key,
                            thread,
                            "reopened",
                            basis="history",
                        ),
                    )
                if status in ("won", "lost", "abandoned"):
                    self.transition(info.get("id"), status, at, author, "history")
            elif event.get("type") == "appointment_created" and info.get("id"):
                self.bookings.setdefault(
                    info["id"],
                    dict(
                        id=info["id"],
                        contactId=cid,
                        dateAdded=at.isoformat(),
                        title=info.get("appointmentTitle"),
                        eventOnly=True,
                    ),
                )
            return
        if at < self.start or at >= self.end:
            return
        self.inbox_event(m)
        scope = self.identity(cid, thread)
        if not scope:
            return
        oid, owner = scope
        channel = self.identifiers.setdefault(kind, kind.removeprefix("TYPE_"))
        inbound = direction == "inbound"
        automated = source in AUTOMATION
        actor = author or UNKNOWN
        hit = Hit(
            at,
            cid,
            actor,
            oid,
            thread,
            channel,
            ref=ident if channel == "CALL" else "",
            basis="author" if author else "unknown",
        )
        if channel == "CALL":
            status = self.identifiers.setdefault(
                ("status", status), (status or "unknown").lower()
            )
            seconds = (
                int(float(duration))
                if duration and str(duration).replace(".", "", 1).isdigit()
                else 0
            )
            hit = hit._replace(kind=status, seconds=seconds)
            if ident in self.voice or automated:
                self.add("robot_calls", hit._replace(owner=UNKNOWN, basis="system"))
                return
            if direction not in ("inbound", "outbound"):
                return
            self.add("inbound_calls" if inbound else "calls", hit)
            if not inbound:
                self.missed.pop(cid, None)
            if status in ("completed", "connected") and seconds > 0:
                self.add("answered", hit)
                self.last_call[cid] = hit
                # A completed call resolves a callback request, not a later
                # question, an opt-out, or a separate appointment issue.
                hint = self.hints.get(oid)
                if (
                    hint
                    and hint.kind in ("call_hint", "call_commitment")
                    and hint.at <= at
                ):
                    self.hints.pop(oid)
                for key in (thread, self.threads.get(cid, ("",))[0]):
                    request = self.pending.get(key)
                    last = self.last.get(key)
                    if (
                        request
                        and last
                        and last.at <= at
                        and signal(last.text, True, "NEW LEAD") == "call_hint"
                    ):
                        self.pending.pop(key, None)
                        self.pending_rows.pop(key, None)
                if not inbound:
                    self.add("connections", hit)
                    self.reached.setdefault((cid, actor), hit)
                    self.connected[cid].append(hit)
                self.missed.pop(cid, None)
            elif inbound and status in (
                "missed",
                "no-answer",
                "busy",
                "voicemail",
                "canceled",
                "failed",
            ):
                self.add("missed", hit)
                self.missed[cid] = hit._replace(owner=owner, basis="owner")
            elif not inbound:
                self.add("unconfirmed", hit)
            return
        if channel == "INTERNAL_COMMENT":
            self.add("comments", hit)
            return
        if channel not in CHANNELS:
            return
        hit = hit._replace(text=plain(body))
        if not inbound and channel == "EMAIL" and hit.text == "[internal]":
            self.add(
                "internal",
                hit._replace(
                    text="",
                    owner=UNKNOWN if automated else actor,
                    basis="system" if automated else hit.basis,
                ),
            )
            return
        if automated and not inbound:
            hit = hit._replace(
                owner=UNKNOWN,
                basis="system",
                delivery=self.identifiers.setdefault(
                    ("delivery", status), status or ""
                ),
            )
            if hit.text == "[internal]" or SERVICE.search(hit.text):
                self.add("internal", hit._replace(text="", ref=""))
                return
            if not direction and source != "workflow":
                return
            self.add("automated", hit._replace(text="", ref=""))
            return
        if inbound:
            hit = hit._replace(owner=owner, basis="owner")
            self.add("incoming", hit)
            if DECLINE.fullmatch(hit.text) or signal(hit.text, True, "") in (
                "optout",
                "pause",
            ):
                self.pending.pop(thread, None)
                self.pending_rows.pop(thread, None)
            else:
                if self.preview:
                    self.pending_rows[thread].append(hit)
                self.pending.setdefault(thread, hit)
        elif direction == "outbound":
            if source not in MANUAL or not author or status in BAD:
                self.add("unverified", hit._replace(owner=UNKNOWN, basis="unknown"))
                return
            self.add("messages", hit)
            self.add("channel_" + channel, hit)
            self.pending_rows.pop(thread, None)
            first = self.pending.pop(thread, None)
            if first:
                self.add(
                    "replies",
                    hit._replace(seconds=int((at - first.at).total_seconds())),
                )
        else:
            return
        self.last[thread] = hit
        if oid and self.deals[oid]["status"] == "open":
            reason = signal(hit.text, inbound, self.stage_key(self.deals[oid]["stage"]))
            if reason and (
                not self.preview or getattr(self.hints.get(oid), "kind", "") != "optout"
            ):
                self.hints[oid] = hit._replace(kind=reason, owner=owner, basis="owner")

    def finish(self):
        for values in self.handoffs.values():
            values.sort(key=lambda v: v[0], reverse=True)
        for oid, d in self.deals.items():
            at = d["created"]
            if at and self.start <= at < self.end:
                self.add(
                    "leads",
                    Hit(
                        at,
                        d["cid"],
                        self.current_owner(d["cid"], oid),
                        oid,
                        kind="new",
                        basis="current",
                    ),
                )
        for (oid, step), (basis, at, author) in self.steps.items():
            if not self.start <= at < self.end:
                continue
            d = self.deals[oid]
            hit = Hit(
                at,
                d["cid"],
                author or self.responsible(oid, at),
                oid,
                kind=step,
                basis="author" if author else basis,
            )
            self.add(step, hit)
            if (
                step == "qualified"
                and len(self.by_contact[d["cid"]]) == 1
                and d["cid"] not in self.excluded
            ):
                previous = [
                    h
                    for h in self.connected[d["cid"]]
                    if h.at <= at and (not d["created"] or h.at >= d["created"])
                ]
                if previous:
                    caller = previous[-1]
                    self.conversions[caller.cid] = hit._replace(
                        owner=caller.owner,
                        basis="caller",
                        ref=caller.ref,
                        thread=caller.thread,
                    )
        for hit in self.conversions.values():
            self.add("converted", hit)
        # Unique per person. The team denominator is independently deduplicated.
        for hit in self.reached.values():
            self.add("reached", hit)
        for a in self.bookings.values():
            cid = a.get("contactId")
            scope = self.identity(cid)
            at = stamp(a.get("dateAdded"))
            if not cid or not scope:
                continue
            start = stamp(a.get("startTime"))
            booked = at is not None and self.start <= at < self.end
            scheduled = start is not None and self.start <= start < self.end
            if not (booked or scheduled):
                continue
            oid, owner = scope
            linked = a.get("opportunityId")
            if linked:
                # An explicit link must never be assigned to a different deal.
                if linked not in self.by_contact.get(cid, ()):
                    if self.source or self.pipeline:
                        continue
                    oid = ""
                else:
                    oid = linked
                owner = self.current_owner(cid, oid)
            creator = a.get("creator") or {}
            if not isinstance(creator, dict):
                creator = {}
            system = creator.get("source") in (
                "booking_widget",
                "workflow",
                "third_party",
                "google_calendar",
            )
            actor = None if system else creator.get("userId")
            status = booking_status(a)
            typ = booking_type(a.get("title"), self.calendars.get(a.get("calendarId")))
            hit = Hit(
                at if booked else start,
                cid,
                actor or UNKNOWN,
                oid,
                kind=typ,
                text=status,
                basis="creator" if actor else "system" if system else "unknown",
                ref=a["id"],
            )
            if booked:
                self.add("booked", hit)
                self.add(typ, hit)
            if scheduled:
                scheduled_hit = hit._replace(
                    at=start, owner=a.get("assignedUserId") or UNKNOWN, basis="host"
                )
                self.add("scheduled", scheduled_hit)
                if status in (
                    "showed",
                    "completed",
                    "attended",
                    "noshow",
                    "cancelled",
                    "canceled",
                    "deleted",
                ):
                    self.add(
                        (
                            "attended"
                            if status in ("showed", "completed", "attended")
                            else (
                                "noshow"
                                if status == "noshow"
                                else "cancelled"
                            )
                        ),
                        scheduled_hit,
                    )
            if (
                status not in ("deleted", "cancelled", "canceled")
                and (not self.preview or status != "noshow")
                and typ == "meeting"
            ):
                if (
                    oid
                    and self.deals[oid]["status"] == "open"
                    and self.deals[oid]["stage"].upper()
                    in EARLY | {"CONTACTED LEAD", "CONCTACTED LEAD", QUALIFIED}
                    and booked
                    and (
                        not self.preview
                        or oid not in self.hints
                        or (
                            self.hints[oid].kind
                            not in ("optout", "pause", "payment_hint")
                            and self.hints[oid].at <= at
                        )
                    )
                ):
                    self.hints[oid] = hit._replace(
                        kind="meeting_hint", owner=owner, basis="owner"
                    )
        for hit in self.inbox.values():
            # Do not mark cards touched or credit an automated staff reply.
            self.people.setdefault(hit.owner, "—")
            self.rows["dialogs"].append(hit)
        for thread, hit in self.last.items():
            if thread in self.pending:
                if self.preview:
                    self.rows["unanswered"].extend(self.pending_rows[thread])
                self.add(
                    "waiting",
                    hit._replace(
                        seconds=max(
                            0, int((self.end - self.pending[thread].at).total_seconds())
                        )
                    ),
                )
        for h in self.missed.values():
            self.add("callback", h)
        for h in self.hints.values():
            self.add("signals", h)
        forms_ready = all(k in self.fields.values() for group in FORMS for k in group)
        for oid, at in list(self.touched.items()):
            d = self.deals[oid]
            h = Hit(
                at,
                d["cid"],
                self.current_owner(d["cid"], oid),
                oid,
                kind="current",
                basis="current",
            )
            self.add("cards", h)
            stage = self.stage_key(d["stage"])
            if d["stage_id"] and d["stage"]:
                self.add("stage_" + d["stage_id"], h)
            values = d["fields"]
            standard = d["pipeline"] in STANDARD_PIPELINES
            marked = standard and values.get("qualified", "").casefold() == "qualified"
            observed = (oid, "qualified") in self.steps
            issues = []
            if standard and (stage == QUALIFIED or marked or observed):
                self.add("checked", h)
                if forms_ready:
                    absent = missing(values)
                    if self.preview:
                        # Hold only a shared form reference. Materialize field
                        # status for the visible detail page, never the whole CRM.
                        self.checks[oid] = max(
                            FORMS, key=lambda keys: sum(k in values for k in keys)
                        )
                    if absent:
                        issues.append("missing")
                        h = h._replace(text=", ".join(self.labels.get(k, k) for k in absent))
                if stage == QUALIFIED and not marked:
                    issues.append("flag_missing")
                if marked and not observed:
                    issues.append("date_missing")
            if standard and stage in ADVANCED and not (marked or observed):
                issues.append("skipped")
            if not d["owner"] and d["status"] == "open":
                issues.append("unassigned")
            if (
                d["status"] in ("lost", "abandoned")
                and not d.get("reason")
                and not values.get("closed_lost_reason")
            ):
                issues.append("no_reason")
            if issues:
                for key in issues:
                    self.add(key, h._replace(kind=key))
                self.add("issues", h._replace(kind="|".join(issues)))
        for h in self.rows["leads"]:
            for key in ("qualified", "design_appt", "design", "project", "deposit"):
                step = self.steps.get((h.oid, key))
                if step and h.at <= step[1] < self.end:
                    self.add("cohort_" + key, h._replace(at=step[1], kind=key))
        self.pending_rows.clear()
        self.pending.clear()
        self.reached.clear()
        self.missed.clear()
        self.identifiers.clear()
        self.connected.clear()
        self.handoffs.clear()

    def hits(self, metric, person=""):
        if self.preview and metric in ("longest", "last_activity"):
            if metric == "longest":
                candidates = self.hits("waiting", person)
                return sorted(candidates, key=lambda h: h.seconds, reverse=True)[:1]
            selected = selection(person)
            latest = max(
                (h for key in ("messages", "calls") for h in self.rows.get(key, ())
                 if h.owner != UNKNOWN and (not selected or h.owner in selected)),
                key=lambda h: h.at, default=None,
            )
            return [latest] if latest else []
        if metric == "unconfirmed_qualification":
            # Match the ring's scope. Two managers can reach the same contact,
            # but only the last caller before qualification receives credit.
            credited = {h.cid for h in self.hits("converted", person)}
            return [h for h in self.hits("reached", person) if h.cid not in credited]
        selected = selection(person)
        hits = self.rows.get(metric, [])
        if selected:
            hits = [h for h in hits if h.owner in selected]
        if metric == "reached":
            return list({h.cid: h for h in reversed(hits)}.values())
        return hits

    def summary(self, person=""):
        selected = selection(person)
        totals = {}
        groups = defaultdict(Counter)
        trend = defaultdict(Counter)
        replies = []
        hours = defaultdict(Counter)
        for key, events in self.rows.items():
            for h in events:
                if selected and h.owner not in selected:
                    continue
                groups[h.owner][key] += 1
                if key == "replies":
                    replies.append(h.seconds)
                if key in TREND_METRICS:
                    local = h.at.astimezone(ZONE)
                    bucket = local.date().isoformat()
                    trend[bucket][key] += 1
                    hours[local.hour][key] += 1
            totals[key] = sum(r[key] for r in groups.values())
        reached = self.hits("reached", selected)
        totals["reached"] = len(reached)
        for h in reached:
            local = h.at.astimezone(ZONE)
            trend[local.date().isoformat()]["reached"] += 1
            hours[local.hour]["reached"] += 1
        totals["median"] = int(median(replies)) if replies else None
        if self.preview:
            latest = self.hits("last_activity", selected)
            longest = self.hits("longest", selected)
            totals["average"] = round(sum(replies) / len(replies)) if replies else None
            totals["last_activity"] = int(latest[0].at.timestamp()) if latest else None
            totals["longest"] = longest[0].seconds if longest else None
        totals["seconds"] = sum(h.seconds for h in self.hits("answered", person))
        return dict(
            totals=totals,
            team=[dict(id=k, metrics=v) for k, v in groups.items()],
            trend=trend,
            hours=hours,
        )
