"""Kyiv calendar reporting. Count application IDs, not contacts or messages."""

from collections import defaultdict
from datetime import date, datetime, time, timedelta
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Response, Query
from sqlalchemy import select, union_all, literal, exists, func, case, DateTime
from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.hr import Vacancy, Candidate, HiddenVacancy, vacancy_order
from app.models.recruitment import Incoming, Outgoing
from app.models.interview import Interview

router = APIRouter(prefix="/hr")
KYIV = ZoneInfo("Europe/Kyiv")
METRICS = ("new", "sent", "replied", "processed", "waiting", "interviews")


def summarize(events, start, end):
    """Periods are distinct; each daily bucket is also distinct within that day."""
    daily = {
        str(start + timedelta(days=i)): defaultdict(set)
        for i in range((end - start).days + 1)
    }
    totals = defaultdict(set)
    groups = {
        key: defaultdict(lambda: defaultdict(set))
        for key in ("vacancies", "sources", "stages")
    }
    for ident, kind, stamp, job, channel, stage, handled in events:
        day = daily[str(stamp.astimezone(KYIV).date())]
        for metric in (
            [kind, "processed" if handled else "waiting"] if kind == "new" else [kind]
        ):
            day[metric].add(ident)
            totals[metric].add(ident)
            for key, group in zip(groups, (str(job), channel or "other", stage)):
                groups[key][group][metric].add(ident)

    def counts(bucket):
        return {key: len(bucket[key]) for key in METRICS}

    def series(buckets):
        return [dict(key=k, **counts(bucket)) for k, bucket in buckets.items()]

    return dict(
        totals=counts(totals),
        daily=series(daily),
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
    handled = (~Candidate.status.in_(["new", "sheet", ""])) | exists().where(
        Outgoing.candidate_id == Candidate.id, Outgoing.state == "sent"
    )
    q = select(
        Candidate.id,
        ev.c.kind,
        ev.c.at,
        Candidate.vacancy_id,
        Candidate.channel,
        Candidate.status,
        handled,
    ).join(ev, Candidate.id == ev.c.cid)
    if vacancy:
        q = q.where(Candidate.vacancy_id.in_(vacancy))
    if channel:
        q = q.where(Candidate.channel.in_(channel))
    if stage:
        q = q.where(Candidate.status.in_(stage))
    rows = await db.execute(q)
    result = summarize(rows, start, end)
    # Keep historical entries selectable without displacing the recruiter's live list.
    counts = select(Candidate.vacancy_id, func.count().label("total")).group_by(Candidate.vacancy_id).subquery()
    muted = exists().where(HiddenVacancy.user_id == user.id, HiddenVacancy.vacancy_id == Vacancy.id)
    jobs = await db.execute(
        select(Vacancy.id, Vacancy.name, counts.c.total, Vacancy.archived, muted.label("muted"))
        .outerjoin(counts, counts.c.vacancy_id == Vacancy.id)
        .order_by(Vacancy.archived, muted, *vacancy_order())
    )
    result["jobs"] = [
        dict(id=str(k), name=n, count=count or 0, archived=archived, muted=hidden)
        for k, n, count, archived, hidden in jobs
    ]
    result["channels"] = list(
        await db.scalars(
            select(Candidate.channel).distinct().order_by(Candidate.channel)
        )
    )
    return result
