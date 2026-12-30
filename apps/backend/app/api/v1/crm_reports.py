"""Reporting with explicit read access. Transcripts and recordings load on demand."""

from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool

from app.api.deps import get_current_user
from app.core.database import get_db
from app.services.page_access import can_view_crm_reports, can_view_hr_preview
from app.services.sales import report_transcript
from app.services.sales.report_data import snapshot
from app.services.sales.report_engine import ZONE
from app.services.sales.report_rules import topic
from app.services.sales.report_marketing import marketing
from app.services.sales.store import loc, now


async def owner(user=Depends(get_current_user)):
    if not can_view_crm_reports(user):
        raise HTTPException(403, "Private CRM reports.")


router = APIRouter(
    prefix="/crm-reports", tags=["CRM reports"], dependencies=[Depends(owner)]
)


async def report(
    first: date,
    last: date,
    pipeline: str = Query("", max_length=120),
    source: list[str] = Query(default=[]),
    refresh: bool = False,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    if first > last or first.year < 1970 or last > now().astimezone(ZONE).date():
        raise HTTPException(422, "Invalid reporting period.")
    if len(source) > 100 or any(len(v) > 500 for v in source):
        raise HTTPException(422, "Invalid source filter.")
    return await snapshot(
        db,
        first,
        last,
        pipeline,
        tuple(sorted(set(filter(None, source)))),
        preview=can_view_crm_reports(user),
        recruitment=can_view_hr_preview(user, "recruitment"),
        refresh=refresh,
    )


def detail(b, h, *, inbox=False):
    conv = b.threads.get(h.cid)
    thread = h.thread or (conv and conv[0])
    if h.cid in b.restricted_contacts:
        thread = None
    latest = b.last.get(thread)
    context = None
    call = b.last_call.get(h.cid)
    if latest and (not call or latest.at > call.at):
        context = dict(
            topic=topic(latest.text), customer=latest.basis == "owner", at=latest.at
        )
    booking = b.bookings.get(h.ref, {})
    extra = {}
    if b.preview and h.oid in b.checks and h.basis == "current":
        values = b.deals[h.oid]["fields"]
        extra["checks"] = [
            {"label": b.labels.get(k, k), "filled": k in values}
            for k in b.checks[h.oid]
        ]
    deals = [b.deals[k] for k in ([h.oid] if h.oid else b.by_contact.get(h.cid, []))]
    if inbox:
        extra["direction"] = h.direction or None
    return dict(
        at=h.at,
        cid="" if h.cid.startswith("deal:") else h.cid,
        name=b.contacts.get(h.cid, "—"),
        thread=thread if thread and not thread.startswith("missing:") else None,
        context=context,
        contact_owner=b.contact_owners.get(h.cid) or (conv and conv[1]),
        call_ref=(
            h.ref
            if h.basis != "system"
            and h.seconds
            and h.kind in ("completed", "connected")
            else None
        ),
        last_call=(
            dict(at=call.at, actor=call.owner, ref=call.ref, seconds=call.seconds)
            if call and (not h.ref or booking)
            else None
        ),
        actor=h.owner,
        basis=h.basis,
        kind=h.kind,
        text=h.text,
        seconds=h.seconds,
        delivery=h.delivery,
        appointment=booking.get("startTime"),
        host=booking.get("assignedUserId"),
        ref=h.ref,
        **extra,
        deals=[
            {
                k: d[k]
                for k in (
                    "id",
                    "stage",
                    "name",
                    "status",
                    "owner",
                    "source",
                    "pipeline",
                )
            }
            for d in deals
        ],
    )


def overview(b, person):
    summary = b.summary(person)
    stages = [
        {"key": "stage_" + k, "name": name, "pipeline": b.pipes.get(b.stage_pipes.get(k))}
        for k, name in b.stage_names.items()
        if summary["totals"].get("stage_" + k)
    ]
    return {
        **summary,
        "meta": b.meta,
        "people": b.people,
        "pipelines": sorted(
            {name for name in b.pipes.values() if b.visible_pipeline(name)},
            key=str.casefold,
        ),
        "sources": sorted(b.sources),
        "stages": stages,
        "alerts": [
            detail(b, h)
            for h in sorted(
                b.hits("signals", person), key=lambda h: h.at, reverse=True
            )[:4]
        ],
    }


@router.get("")
async def summary(
    person: list[str] = Query(default=[], max_length=100), b=Depends(report)
):
    return await run_in_threadpool(overview, b, person)


@router.get("/marketing")
async def marketing_report(b=Depends(report)):
    return await run_in_threadpool(marketing, b)


def page_of(b, metric, person, page, q, bucket=""):
    rows = b.hits(metric, person)
    if bucket:
        # Use the same New York calendar boundaries as Ledger.summary.
        period = {7: "%Y-%m", 10: "%Y-%m-%d", 13: "%Y-%m-%dT%H"}[len(bucket)]
        rows = [h for h in rows if h.at.astimezone(ZONE).strftime(period) == bucket]
    if term := q.strip().casefold():
        # Search precisely the visible links returned by detail(), even when a
        # contact has multiple deals and the conversation has no single owner.
        def matches(h):
            if term in (b.contacts.get(h.cid, "") + " " + h.text + " " + h.kind).casefold():
                return True
            ids = (h.oid,) if h.oid else b.by_contact.get(h.cid, ())
            return any(term in b.deals[ident]["name"].casefold() for ident in ids)

        rows = [h for h in rows if matches(h)]
    inbox = metric == "dialogs"
    rows = sorted(rows, key=lambda h: (h.at, h.thread if inbox else ""), reverse=True)
    return dict(
        total=len(rows),
        items=[detail(b, h, inbox=inbox) for h in rows[(page - 1) * 40 : page * 40]],
    )


@router.get("/items")
async def items(
    metric: str,
    person: list[str] = Query(default=[], max_length=100),
    page: int = Query(1, ge=1),
    q: str = Query("", max_length=120),
    bucket: str = Query(
        "", pattern=r"^(?:[0-9]{4}-[0-9]{2}(?:-[0-9]{2}(?:T[0-9]{2})?)?)?$"
    ),
    b=Depends(report),
):
    return await run_in_threadpool(page_of, b, metric, person, page, q, bucket)


def excel(b, person, first, last):
    result = b.summary(person)
    keys = [
        "leads",
        "calls",
        "connections",
        "reached",
        "converted",
        "qualified",
        "booked",
        "meeting",
        "phone_booking",
        "attended",
        "messages",
        "incoming",
        "waiting",
        "callback",
        "issues",
        "signals",
        "lost",
        "design",
        "project",
    ]
    rows = [
        [
            "CRM • WallPanels",
            str(first),
            str(last),
            "America/New_York",
            (
                "Частичные данные"
                if not b.meta["complete"]
                or not b.meta["calendars"]
                or b.meta["errors"]
                or b.meta["gaps"]
                or not b.meta["forms"]
                or b.meta["messages"]
                or not b.meta["last"]
                or (now() - b.meta["last"]).total_seconds() > 180
                or not b.meta.get("deals_checked")
                or (now() - b.meta["deals_checked"]).total_seconds() > 180
                else "По загруженным событиям"
            ),
        ],
        [
            "Менеджер",
            "Создано сделок",
            "Исходящие",
            "Соединения",
            "Дозвоны (клиенты)",
            "Квалиф. после звонка",
            "Квалификации",
            "Записи",
            "Встречи",
            "Телефонные записи",
            "Посетили",
            "Вручную",
            "Входящие",
            "Ждут ответа",
            "Перезвонить",
            "Карточки на проверку",
            "Сигналы",
            "Lost",
            "Design sold",
            "Project sold",
        ],
    ]
    for row in result["team"] + [dict(id="total", metrics=result["totals"])]:
        name = (
            "Отдел" if row["id"] == "total" else b.people.get(row["id"]) or "Без автора"
        )
        rows.append([name] + [row["metrics"].get(k, 0) for k in keys])
    rows.append([])
    rows.append(
        [
            "Дата",
            "Исходящие",
            "Соединения",
            "Сообщения",
            "Квалификации",
            "Записи",
            "Лиды",
        ]
    )
    for day, t in sorted(result["trend"].items()):
        rows.append(
            [day]
            + [
                t[k]
                for k in [
                    "calls",
                    "connections",
                    "messages",
                    "qualified",
                    "booked",
                    "leads",
                ]
            ]
        )
    rows.append([])
    from io import BytesIO

    from openpyxl import Workbook
    from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
    from openpyxl.utils import get_column_letter

    book = Workbook(write_only=True)
    sheet = book.create_sheet("WallPanels")
    sheet.freeze_panes = "B3"
    for idx in range(1, len(keys) + 2):
        sheet.column_dimensions[get_column_letter(idx)].width = 30 if idx == 1 else 20

    def safe(v):
        if not isinstance(v, str):
            return v
        v = ILLEGAL_CHARACTERS_RE.sub("", v)
        return "'" + v if v.lstrip().startswith(("=", "+", "-", "@")) else v

    for row in rows:
        sheet.append(list(map(safe, row)))
    sheet = book.create_sheet("События")
    sheet.freeze_panes = "B2"
    for idx in range(1, 12):
        sheet.column_dimensions[get_column_letter(idx)].width = 38 if idx > 7 else 24
    sheet.append(
        [
            "Клиент",
            "Время NY",
            "Событие",
            "Сотрудник",
            "Основание",
            "Источник",
            "Этап сейчас",
            "Контакт",
            "Диалог",
            "Сделка",
            "Детали",
        ]
    )
    base = f"https://app.gohighlevel.com/v2/location/{loc()}/"
    for metric in ["qualified", "booked", "issues", "signals", "waiting", "callback"]:
        for h in b.hits(metric, person):
            v = detail(b, h)
            d = b.deals.get(h.oid, {})
            sheet.append(
                list(
                    map(
                        safe,
                        [
                            v["name"],
                            h.at.astimezone(ZONE).strftime("%Y-%m-%d %H:%M"),
                            metric,
                            b.people.get(h.owner, "—"),
                            h.basis,
                            d.get("source"),
                            d.get("stage"),
                            base + "contacts/detail/" + v["cid"] if v["cid"] else "",
                            (
                                base + "conversations/conversations/" + v["thread"]
                                if v["thread"]
                                else ""
                            ),
                            (
                                base
                                + "opportunities/list/"
                                + h.oid
                                + "?tab=OpportunityDetails"
                                if h.oid
                                else ""
                            ),
                            h.kind + " " + h.text,
                        ],
                    )
                )
            )
    out = BytesIO()
    book.save(out)
    return out.getvalue()


@router.get("/export")
async def export(
    first: date,
    last: date,
    person: list[str] = Query(default=[], max_length=100),
    b=Depends(report),
):
    return Response(
        await run_in_threadpool(excel, b, person, first, last),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )


@router.get("/transcript")
async def call_transcript(
    response: Response,
    message_id: str = Query(..., pattern=r"^[A-Za-z0-9_-]{1,128}$"),
    contact_id: str = Query(..., pattern=r"^[A-Za-z0-9_-]{1,64}$"),
    b=Depends(report),
    db=Depends(get_db),
):
    response.headers.update(report_transcript.PRIVATE)
    return await report_transcript.transcript(db, b, message_id, contact_id)


@router.get("/recording")
async def call_recording(
    message_id: str = Query(..., pattern=r"^[A-Za-z0-9_-]{1,128}$"),
    contact_id: str = Query(..., pattern=r"^[A-Za-z0-9_-]{1,64}$"),
    b=Depends(report),
    db=Depends(get_db),
):
    return await report_transcript.recording(db, b, message_id, contact_id)


async def require_preview(user=Depends(get_current_user)):
    if not can_view_crm_reports(user):
        raise HTTPException(
            403, "CRM reports access required.", headers=report_transcript.PRIVATE
        )


@router.get("/brief", dependencies=[Depends(require_preview)])
async def brief(
    response: Response,
    contact_id: str = Query(..., min_length=1, max_length=128),
    thread_id: str = Query(..., min_length=1, max_length=128),
    lang: str = Query(..., pattern="^(ru|en)$"),
    audio_ref: str = Query("", pattern=r"^[A-Za-z0-9_-]{0,128}$"),
    b=Depends(report),
    db=Depends(get_db),
):
    from app.services.sales import report_brief

    await db.rollback()
    response.headers.update(report_transcript.PRIVATE)
    return await report_brief.brief(b, contact_id, thread_id, lang, audio_ref)


@router.get("/history", dependencies=[Depends(require_preview)])
async def history(
    response: Response,
    contact_id: str = Query(..., min_length=1, max_length=128),
    thread_id: str = Query(..., min_length=1, max_length=128),
    before: str = Query("", pattern=r"^[A-Za-z0-9_-]{0,128}$"),
    b=Depends(report),
    db=Depends(get_db),
):
    from app.services.sales import report_brief

    await db.rollback()
    response.headers.update(report_transcript.PRIVATE)
    return await report_brief.history(b, contact_id, thread_id, before)
