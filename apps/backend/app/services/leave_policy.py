"""Remote-team leave plan. Approved requests are the only absence ledger.

No automatic contract classification. The supplied 2027 PDF is a draft. HR must
publish a calendar AND confirm the contract of each participating employee.
"""

from calendar import monthrange
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select, text
from sqlalchemy.orm import load_only

from app.models.employee_pilot import EmployeePilotState, LeavePolicyVersion
from app.models.user import User
from app.services.page_access import employee_sections

Scope = LeavePolicyVersion
Number = Annotated[Decimal, Field(ge=0, le=366, decimal_places=2, allow_inf_nan=False)]
Adjustment = Annotated[Decimal, Field(ge=-366, le=366, decimal_places=2, allow_inf_nan=False)]
Days = Annotated[int, Field(ge=0, le=366, strict=True)]
Absence = Literal["annual", "unpaid", "sick", "other"]
DAY = timedelta(days=1)


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Policy(Strict):
    published: bool = False
    fixed: Number = Decimal("14")
    hourly: Number = Decimal("14")
    sick: Number = Decimal("5")
    hourly_sick: Number = Decimal("0")
    monthly: Number = Decimal("1.17")
    wait: int = Field(default=6, ge=0, le=120)
    month_limit: Number | None = None
    consecutive: Days = 10
    short_notice: Days = 3
    medium_notice: Days = 14
    long_notice: Days = 30
    certificate: Days = 3
    half_days: bool = False
    enabled: list[Absence] = Field(
        default_factory=lambda: ["annual", "unpaid", "sick", "other"], min_length=1, max_length=4
    )
    weekends: list[int] = Field(default_factory=lambda: [5, 6], max_length=6)
    holidays: list[date] = Field(default_factory=list, max_length=366)
    notes: str = Field(default="", max_length=2800)

    @model_validator(mode="after")
    def calendar(self):
        if len(set(self.enabled)) != len(self.enabled) or any(d not in range(7) for d in self.weekends):
            raise ValueError("Проверьте дни недели и типы отсутствия.")
        if len(set(self.weekends)) != len(self.weekends) or len(set(self.holidays)) != len(self.holidays):
            raise ValueError("Дата или день недели указаны повторно.")
        return self


class Terms(Strict):
    contract: Literal["unset", "fixed", "hourly", "external"] = "unset"
    hired: date | None = None
    vacation: Number | None = None
    sick: Number | None = None
    monthly: Number | None = None
    wait: int | None = Field(default=None, ge=0, le=120)
    vacation_delta: Adjustment = Decimal("0")
    sick_delta: Adjustment = Decimal("0")
    paid: bool | None = None
    holidays_paid: bool | None = None
    agreement: str = Field(default="", max_length=1000)


class Update(Strict):
    year: int = Field(ge=2027, le=2200)
    version: int = Field(ge=0)
    reason: str = Field(min_length=1, max_length=500)
    person: UUID | None = None
    data: Terms | Policy

    @model_validator(mode="after")
    def check(self):
        if isinstance(self.data, Terms):
            if not self.person:
                raise ValueError("Выберите сотрудника.")
            if self.data.contract in ("fixed", "hourly") and (
                not self.data.hired or not 1900 <= self.data.hired.year <= self.year
            ):
                raise ValueError("Заполните дату начала работы.")
        elif self.person or any(d.year != self.year for d in self.data.holidays):
            raise ValueError("Проверьте год праздников.")
        return self


def today():
    return datetime.now(ZoneInfo("Europe/Kyiv")).date()


def add_months(start, count):
    y, m = divmod(start.year * 12 + start.month - 1 + count, 12)
    return date(y, m + 1, min(start.day, monthrange(y, m + 1)[1]))


def on_duty(day, p):
    return day.weekday() not in p.weekends and day not in p.holidays


def dates(start, end):
    for i in range((end - start).days + 1):
        yield start + timedelta(days=i)


def effective(p, t):
    return p.published and t.contract in ("fixed", "hourly") and t.hired is not None


def limits(p, t):
    fixed = t.contract == "fixed"
    annual = t.vacation if t.vacation is not None else p.fixed if fixed else p.hourly
    sick = t.sick if t.sick is not None else p.sick if fixed else p.hourly_sick
    wait = t.wait if t.wait is not None else p.wait if fixed else 0
    monthly = t.monthly if t.monthly is not None else p.monthly if fixed else None
    return annual, sick, wait, monthly


def earned(year, p, t, as_of):
    """Completed months since Jan 1 or later hire date. No automatic carry."""
    annual, _, wait, monthly = limits(p, t)
    anchor = max(date(year, 1, 1), t.hired)
    at = min(date(year, 12, 31), as_of)
    months = sum(add_months(anchor, i) <= at + DAY for i in range(1, 13))
    value = annual if monthly is None and at >= anchor else min(annual, (monthly or 0) * months)
    available = as_of + DAY >= add_months(t.hired, wait) and at >= anchor - DAY
    return value, max(Decimal(0), value + t.vacation_delta) if available else Decimal(0)


def work_dates(item, year, p):
    start = max(date.fromisoformat(item["start_date"]), date(year, 1, 1))
    end = min(date.fromisoformat(item["end_date"]), date(year, 12, 31))
    if end < start:
        return []
    # Keep amounts of previously approved requests stable after calendar edits.
    if item["status"] == "approved" and item.get("work_dates") is not None:
        return [
            date.fromisoformat(x) for x in item["work_dates"] if start.isoformat() <= x <= end.isoformat()
        ]
    return [d for d in dates(start, end) if on_duty(d, p)]


def usage(items, year, p, kind):
    used = {}
    for item in items:
        if item["type"] != kind or item["status"] != "approved":
            continue
        for d in work_dates(item, year, p):
            used[d] = Decimal("0.5") if item.get("half_day") else Decimal(1)
    return used


def balance(year, p, t, items, at):
    if not effective(p, t):
        return None
    annual, sick, wait, monthly = limits(p, t)
    accrued, available = earned(year, p, t, at)
    if at < max(date(year, 1, 1), add_months(t.hired, wait)):
        available = Decimal(0)
    annual_cap = max(Decimal(0), annual + t.vacation_delta)
    sick_cap = max(Decimal(0), sick + t.sick_delta)
    result = dict(
        eligible=add_months(t.hired, wait),
        earned=accrued,
        monthly=monthly,
        paid=t.paid if t.paid is not None else t.contract == "fixed",
        holidays_paid=t.holidays_paid if t.holidays_paid is not None else t.contract == "fixed",
    )
    for kind, cap in [("annual", annual_cap), ("sick", sick_cap)]:
        counted = usage(items, year, p, kind)
        total = sum(counted.values(), Decimal(0))
        used = sum((n for d, n in counted.items() if d <= at), Decimal(0))
        result[kind] = dict(
            total=cap,
            used=used,
            planned=total - used,
            left=max(0, cap - total),
            available=max(
                0,
                (available if kind == "annual" else sick_cap if at >= max(date(year, 1, 1), t.hired) else 0)
                - total,
            ),
            excess=max(0, total - cap),
        )
    return result


def on_shift(d, plans):
    return (
        on_duty(d, plans[d.year][0]) if d.year in plans and plans[d.year][0].published else d.weekday() < 5
    )


def evaluate(item, plans, items, submitted, *, validate=False):
    """Calculate once per year. This is called under the employee row lock."""
    first = date.fromisoformat(item["start_date"])
    last = date.fromisoformat(item["end_date"])
    years = range(first.year, last.year + 1)
    active = [year for year in years if year in plans and effective(*plans[year][:2])]
    if not active:
        if item.get("half_day") and validate:
            raise HTTPException(422, "Неполный день доступен только для настроенной политики.")
        return {}
    if len(active) != len(years):
        if validate:
            raise HTTPException(422, "Годы с разными условиями оформите отдельными заявками.")
        return {}
    kind = item["type"]
    planned = kind in ("annual", "unpaid")
    days = [d for d in dates(first, last) if on_shift(d, plans)]
    if not days and validate:
        raise HTTPException(422, "Выберите хотя бы один рабочий день.")
    half = item.get("half_day", False)
    weight = Decimal("0.5") if half else Decimal(1)
    length = weight * len(days)
    notes = []
    warnings = []
    policy = plans[first.year][0]
    if planned:
        if length <= 2:
            gap = 0
            for d in dates(submitted, first - DAY):
                gap += on_shift(d, plans)
                if gap >= policy.short_notice:
                    break
            late = gap < policy.short_notice
        else:
            late = (first - submitted).days < (policy.medium_notice if length <= 5 else policy.long_notice)
        if late:
            warnings.append("Заявка подана позже обычного срока.")
        if length > policy.consecutive:
            warnings.append("Для длительного отпуска нужно отдельное согласование.")
    if kind == "sick" and length > policy.certificate:
        notes.append("Руководитель может запросить подтверждение болезни.")
    for year in active:
        p, t, _ = plans[year]
        year_days = [d for d in days if d.year == year]
        if not year_days:
            continue
        if validate and (kind not in p.enabled or (half and not p.half_days)):
            raise HTTPException(422, "Тип отсутствия или половина дня недоступны по политике.")
        if validate and year_days[0] < t.hired:
            raise HTTPException(422, "Заявка начинается до приёма на работу.")
        current = usage([r for r in items if r["id"] != item["id"]], year, p, kind)
        if kind == "sick":
            sick = limits(p, t)[1]
            available = max(0, sick + t.sick_delta - sum(current.values()))
            unpaid = max(0, len(year_days) * weight - available)
            if unpaid:
                notes.append(f"{year} г. Без оплаты по этой заявке — {unpaid} дн.")
        if kind != "annual":
            continue
        _, _, wait, monthly = limits(p, t)
        if validate and year_days[0] < add_months(t.hired, wait):
            raise HTTPException(
                422, "Ежегодный отпуск доступен с " + add_months(t.hired, wait).strftime("%d.%m.%Y") + "."
            )
        current.update({d: weight for d in year_days})
        if validate and p.month_limit is not None:
            for month in set(d.month for d in year_days):
                if sum(n for d, n in current.items() if d.month == month) > p.month_limit:
                    raise HTTPException(422, f"Превышен лимит на месяц {month:02}.{year}.")
        # An earlier approved absence must not consume a future reservation twice.
        consumed = Decimal(0)
        for d, n in sorted(current.items()):
            consumed += n
            # Accrual completed before the absence starts, not during vacation.
            as_of = (year_days[0] if d in year_days else d) - DAY
            earned_now = earned(year, p, t, as_of)[1]
            if monthly is None and as_of >= max(t.hired, date(year, 1, 1)) - DAY:
                earned_now = max(0, limits(p, t)[0] + t.vacation_delta)
            if validate and d >= year_days[0] and consumed > earned_now:
                raise HTTPException(
                    422,
                    f"На {d.strftime('%d.%m.%Y')} не хватает дней с учётом согласованных заявок. Доступно к этой дате {earned_now}, запрошено суммарно {consumed}.",
                )
    returning = last + DAY
    while not on_shift(returning, plans):
        returning += DAY
    return dict(
        days=float(length),
        work_dates=[d.isoformat() for d in days],
        return_to_work=returning.isoformat(),
        policy_versions={str(y): plans[y][2] for y in active},
        policy_notes=notes,
        exceptions=warnings,
        manager_required=planned,
    )


async def lock(db, *, writing=False):
    # Policy edits exclude approvals, different employees can still apply concurrently.
    fn = "pg_advisory_xact_lock" if writing else "pg_advisory_xact_lock_shared"
    await db.execute(text(f"SELECT {fn}(41542176)"))


async def latest(db, years, person=None):
    query = select(Scope).where(Scope.year.in_(years))
    if person:
        query = query.where(Scope.scope.in_(["team", str(person)]))
    rows = await db.scalars(
        query.distinct(Scope.year, Scope.scope).order_by(Scope.year, Scope.scope, Scope.version.desc())
    )
    return {(row.year, row.scope): row for row in rows}


def settings_for(records, year, person):
    base = records.get((year, "team"))
    contract = records.get((year, str(person)))
    p = Policy.model_validate(base.data) if base else Policy()
    t = Terms.model_validate(contract.data) if contract else Terms()
    return p, t, [base.version if base else 0, contract.version if contract else 0]


async def enforce(db, person, state, command, actor):
    create = command.action == "request_create"
    item = next(r for r in state["requests"] if create or r["id"] == command.request_id)
    if create:
        item.update(handover=command.handover, half_day=command.half_day)
    else:
        target = item["changes"][0] if command.action == "change_review" else item
        target["reviewer_id"] = str(actor)
        if command.decision != "approved" or item["status"] != "approved":
            return
    start = date.fromisoformat(item["start_date"])
    end = date.fromisoformat(item["end_date"])
    years = range(start.year - 1, end.year + 2)
    await lock(db)
    records = await latest(db, years, person)
    plans = {y: settings_for(records, y, person) for y in years}
    submitted = datetime.fromisoformat(item["created_at"]).astimezone(ZoneInfo("Europe/Kyiv")).date()
    if command.action == "change_review":
        # An earlier return only releases days. Do not requalify a historic vacation.
        if "work_dates" in item:
            item["work_dates"] = [d for d in item["work_dates"] if d <= item["end_date"]]
            item["days"] = len(item["work_dates"])
            item["return_to_work"] = item["changes"][0]["return_date"]
        return
    if not create:
        item.pop("work_dates", None)
    computed = evaluate(item, plans, state["requests"], submitted, validate=True)
    if not computed:
        if item.get("policy_versions"):
            raise HTTPException(409, "Настройки изменились. Проверьте лимиты сотрудника до согласования.")
        return
    if computed["manager_required"]:
        if not item.get("handover") and not item.get("comment"):
            raise HTTPException(422, "Укажите план передачи дел в заявке или комментарии.")
        if not create:
            if not command.approval:
                raise HTTPException(
                    422,
                    "Укажите, кем и когда письменно подтверждён отпуск. Для исключения укажите отдельное согласование.",
                )
            if computed["exceptions"] and not command.exception:
                raise HTTPException(
                    422, "Требуется отдельное согласование. " + " ".join(computed["exceptions"])
                )
            item.update(approval=command.approval, exception=command.exception)
    item.update(computed)


async def save(db, user, body):
    scope = str(body.person) if body.person else "team"
    if body.person:
        account = await db.get(User, body.person)
        if not account or "leave" not in employee_sections(account):
            raise HTTPException(404, "Сотрудник с доступом к отпускам не найден.")
    await lock(db, writing=True)
    records = await latest(db, [body.year], scope)
    previous = records.get((body.year, scope))
    if body.version != (previous.version if previous else 0):
        raise HTTPException(409, "Условия изменены другим пользователем. Откройте обновлённую версию.")
    if not body.person and previous and previous.data.get("published") and not body.data.published:
        raise HTTPException(422, "Опубликованные правила нельзя вернуть в черновик.")
    if (
        body.person
        and previous
        and previous.data.get("contract") in ("fixed", "hourly")
        and body.data.contract == "unset"
    ):
        raise HTTPException(422, "Укажите тип оплаты сотрудника или выберите отдельный учёт.")
    value = body.data.model_dump(mode="json")
    if previous and previous.data == value:
        return {"version": previous.version}
    db.add(
        Scope(
            year=body.year,
            scope=scope,
            version=body.version + 1,
            data=value,
            author=str(user.id),
            reason=body.reason,
        )
    )
    await db.flush()
    return {"version": body.version + 1}


def summary(year, records, person, items):
    p, t, version = settings_for(records, year, person)
    return dict(
        id=str(person),
        terms=t.model_dump(mode="json"),
        version=version[1],
        balance=balance(year, p, t, items, today()),
    )


async def profile(db, user, year):
    records = await latest(db, [year], user.id)
    p, _, vers = settings_for(records, year, user.id)
    items = await db.scalar(
        select(EmployeePilotState.data["requests"]).where(EmployeePilotState.user_id == user.id)
    )
    return dict(
        year=year,
        policy=p.model_dump(mode="json"),
        revision=vers[0],
        **summary(year, records, user.id, items or []),
    )


async def dashboard(db, year):
    records = await latest(db, [year])
    p, _, vers = settings_for(records, year, "")
    rows = await db.execute(
        select(User, EmployeePilotState.data["requests"])
        .options(
            load_only(User.id, User.name, User.email, User.page_access, User.is_active, User.deleted_at)
        )
        .outerjoin(EmployeePilotState, EmployeePilotState.user_id == User.id)
        .where(User.is_active.is_(True), User.deleted_at.is_(None))
        .order_by(User.name, User.id)
    )
    people = [
        dict(name=user.name or user.email, **summary(year, records, user.id, items or []))
        for user, items in rows
        if "leave" in employee_sections(user)
    ]
    history = await db.scalars(
        select(Scope).where(Scope.year == year).order_by(Scope.created_at.desc()).limit(100)
    )
    return dict(
        year=year,
        policy=p.model_dump(mode="json"),
        version=vers[0],
        people=people,
        history=[
            dict(
                scope=r.scope,
                version=r.version,
                author=r.author,
                reason=r.reason,
                created_at=r.created_at,
                data=r.data,
            )
            for r in history
        ],
    )
