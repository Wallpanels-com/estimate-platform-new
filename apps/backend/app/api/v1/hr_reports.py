"""Kyiv calendar reporting. Count application IDs, not contacts or messages."""

from collections import defaultdict
from itertools import groupby
from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Response, Query
from pydantic import BaseModel, Field
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy import JSON, String, select, union_all, literal, exists, func, case, DateTime
from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.governance import AuditEvent
from app.services.hr_statuses import DEFAULT_STATUSES, status_rows
from app.models.hr import PRACTICE_VACANCY, ReportCards, Vacancy, Candidate, HiddenVacancy, vacancy_order
from app.models.recruitment import Incoming, Outgoing
from app.models.interview import Interview

router = APIRouter(prefix="/hr")
KYIV = ZoneInfo("Europe/Kyiv")
METRICS = ("new", "sent", "replied", "processed", "waiting", "interviews")


class CardSelection(BaseModel):
    stages: list[str] = Field(max_length=100)


async def active_stages(db):
    rows = await status_rows(db)
    return ({row.key for row in rows if not row.deleted} if rows else
            {key for key, *_ in DEFAULT_STATUSES}) | {"sheet"}


@router.get("/reports/cards")
async def read_cards(response: Response, db=Depends(get_db), user=Depends(get_current_user)):
    response.headers["Cache-Control"] = "private, no-store"
    pref = await db.get(ReportCards, user.id)
    if not pref:
        return []
    active = await active_stages(db)
    return [k for k in pref.stages if k in active]


@router.post("/reports/cards")
async def save_cards(body: CardSelection, db=Depends(get_db), user=Depends(get_current_user)):
    keys = list(dict.fromkeys(body.stages))
    if not set(keys) <= await active_stages(db):
        raise HTTPException(422, "Выберите действующий статус.")
    await db.execute(insert(ReportCards).values(user_id=user.id, stages=keys).on_conflict_do_update(
        index_elements=[ReportCards.user_id], set_={"stages": keys}
    ))
    return keys


def timeline(rows, lo, hi, selected):
    """Replay only the audited stage fields. A later edit never re-labels an earlier event."""
    for ident, group in groupby(rows, key=lambda r: r.cid):
        events = list(group)
        initial = next((e.primary["before"] for e in events if e.primary and e.action == "update"
                        and e.primary.get("before")), None)
        # Without a create entry, a later "before" only proves state at the
        # instant of that edit. Never infer a screening on the application date.
        current = "sheet" if (initial or events[0].status) == "sheet" else "new"
        extras = set()
        for e in events:
            assigned = set()
            if e.action:
                previous = (e.primary or {}).get("before") or current
                previous_extras = (e.extra or {}).get("before")
                before = {previous} | (extras if previous_extras is None else set(previous_extras))
                if e.primary and e.primary.get("after"):
                    current = e.primary["after"]
                if e.extra:
                    extras = set(e.extra.get("after") or [])
                if e.action == "update":
                    assigned = ({current} | extras) - before
                else:
                    continue  # initial assignment belongs to the creation event
            elif e.kind == "new":
                assigned = {current} | extras
            if not lo <= e.at < hi:
                continue
            if selected:
                assigned &= selected
            base = (ident, e.at, str(e.vacancy_id), e.channel or "other")
            if not e.action and (not selected or selected.intersection({current} | extras)):
                yield (*base, e.kind, None)
            for key in assigned:
                yield (*base, "status:" + key, key)


def summarize(events, start, end):
    daily = {
        str(start + timedelta(days=i)): defaultdict(set)
        for i in range((end - start).days + 1)
    }
    totals = defaultdict(set)
    groups = {key: defaultdict(lambda: defaultdict(set)) for key in ("vacancies", "sources")}
    stages = defaultdict(set)
    for ident, stamp, job, channel, metric, stage in events:
        day = daily[str(stamp.astimezone(KYIV).date())]
        if stage:
            stages[stage].add(ident)
        for bucket in (day, totals, groups["vacancies"][job], groups["sources"][channel]):
            bucket[metric].add(ident)
            if metric == "sent" or (stage and stage not in ("new", "sheet")):
                bucket["processed"].add(ident)

    def counts(bucket):
        bucket["waiting"] = bucket["new"] - bucket["processed"]
        result = {key: len(bucket[key]) for key in METRICS}
        result.update({key:len(ids) for key,ids in bucket.items() if key.startswith("status:")})
        return result

    def series(buckets):
        return [dict(key=k, **counts(bucket)) for k, bucket in buckets.items()]

    return dict(
        totals=counts(totals),
        daily=series(daily),
        stages=[dict(key=k, transitions=len(ids)) for k, ids in stages.items()],
        **{k: series(v) for k, v in groups.items()}
    )


@router.get("/reports")
async def reports(
    start: date,
    end: date,
    response: Response,
    vacancy: list[UUID] | None = Query(None, max_length=100),
    channel: list[str] | None = Query(None, max_length=100),
    stage: list[str] | None = Query(None, max_length=100),
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    if start > end or end > datetime.now(KYIV).date() or (end - start).days > 365:
        raise HTTPException(422, "Выберите до 366 дней включительно, без будущих дат.")
    response.headers["Cache-Control"] = "private, no-store"
    lo, hi = (
        datetime.combine(d, time.min, KYIV) for d in (start, end + timedelta(days=1))
    )

    def event(ident, stamp, kind, *criteria):
        return select(
            ident.label("cid"), stamp.label("at"), literal(kind).label("kind")
        ).where(stamp >= lo, stamp < hi, *criteria)

    # Interviews completed before the video library have server-stamped answers
    # but no completed_at. Reading their last timestamp does not opt them into AI.
    count = func.json_array_length(Interview.answers)
    last = Interview.answers[-1]["at"].as_string()
    finished = func.coalesce(
        Interview.completed_at,
        case(
            (
                (count > 0)
                & (count == func.json_array_length(Interview.questions))
                & last.like("____-__-__T%"),
                last.cast(DateTime(timezone=True)),
            )
        ),
    )
    ev = union_all(
        event(Candidate.id, Candidate.created_at, "new"),
        event(
            Outgoing.candidate_id, Outgoing.created_at, "sent", Outgoing.state == "sent"
        ),
        event(Incoming.candidate_id, Incoming.created_at, "replied"),
        event(Interview.candidate_id, finished, "interviews"),
    ).subquery()
    # Include old applications touched during the selected period. Resolve previous
    # state for those IDs only, without loading any audit text, notes or contact data.
    a = AuditEvent
    primary = a.changes["status"]
    extra = a.changes["extra_statuses"]
    history = select(
        a.entity_id.label("ref"), a.created_at.label("at"), a.action,
        primary.label("primary"), extra.label("extra"), a.id,
    ).where(
        a.entity == "hr_candidates", a.action.in_(["create", "update"]),
        (primary.is_not(None) | extra.is_not(None)),
    ).cte("history").prefix_with("NOT MATERIALIZED", dialect="postgresql")
    ref = Candidate.id.cast(String)
    touched = select(ev.c.cid.cast(String)).union(
        select(history.c.ref).where(history.c.at >= lo, history.c.at < hi, history.c.action == "update")
    )
    candidates = select(Candidate.id, Candidate.vacancy_id, Candidate.channel, Candidate.status).where(Candidate.vacancy_id != PRACTICE_VACANCY, ref.in_(touched))
    if vacancy:
        candidates = candidates.where(Candidate.vacancy_id.in_(vacancy))
    if channel:
        candidates = candidates.where(Candidate.channel.in_(channel))
    c = candidates.cte("people").c
    base = (c.id.label("cid"), c.vacancy_id, c.channel, c.status)
    activity = union_all(
        select(*base, ev.c.at, ev.c.kind, literal(None).label("action"),
               literal(None, JSON).label("primary"), literal(None, JSON).label("extra"), literal(None).label("aid"),
               literal(1).label("ordering")).join(ev, c.id == ev.c.cid),
        select(*base, history.c.at, literal("change"), history.c.action, history.c.primary,
               history.c.extra, history.c.id, case((history.c.action == "create", 0), else_=2))
        .join(history, c.id.cast(String) == history.c.ref),
    ).subquery()
    rows = await db.execute(select(activity).order_by(
        activity.c.cid, activity.c.at, activity.c.ordering, activity.c.aid
    ))
    result = summarize(timeline(rows, lo, hi, set(stage or [])), start, end)
    # Keep historical entries selectable without displacing the recruiter's live list.
    counts = select(Candidate.vacancy_id, func.count().label("total")).group_by(Candidate.vacancy_id).subquery()
    muted = exists().where(HiddenVacancy.user_id == user.id, HiddenVacancy.vacancy_id == Vacancy.id)
    jobs = await db.execute(
        select(Vacancy.id, Vacancy.name, counts.c.total, Vacancy.archived, muted.label("muted"))
        .outerjoin(counts, counts.c.vacancy_id == Vacancy.id)
        .where(Vacancy.id != PRACTICE_VACANCY)
        .order_by(Vacancy.archived, muted, *vacancy_order())
    )
    result["jobs"] = [
        dict(id=str(k), name=n, count=count or 0, archived=archived, muted=hidden)
        for k, n, count, archived, hidden in jobs
    ]
    result["channels"] = list(
        await db.scalars(
            select(Candidate.channel).where(Candidate.vacancy_id != PRACTICE_VACANCY).distinct().order_by(Candidate.channel)
        )
    )
    return result
