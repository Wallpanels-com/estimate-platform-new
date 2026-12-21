"""Private document library. Immutable template revisions and individual signing envelopes."""

import asyncio
from datetime import date, datetime, timezone
from email.message import EmailMessage
from email.utils import make_msgid
import hmac
import re
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response, UploadFile
from fastapi.concurrency import run_in_threadpool as run
from pydantic import BaseModel, Field
from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.database import get_db
from app.models.user import User
from app.models.corporate import Document
from app.services import corporate_pdf as pdf
from app.services.employee_directory import colleague_handles, directory_entries
from app.services.hr_avatars import colleague_photos
from app.services.page_access import employee_sections, can_use_owner_preview, can_view_hr_preview

router = APIRouter(prefix="/corporate")
Scope = Literal["hr", "mine"]
OPEN = ("pending", "viewed")
LIMIT = asyncio.Semaphore(2)
CONSENT = "I have read this document and agree to sign this exact copy electronically."


def now():
    return datetime.now(timezone.utc)


def event(user, action, **extra):
    return dict(
        action=action,
        actor=user.name or user.email,
        account=str(user.id),
        at=now().isoformat(),
        **extra
    )


def record(row, user, action, **extra):
    row.meta = {
        **row.meta,
        "history": [*row.meta["history"], event(user, action, **extra)],
    }


def builtin(key):
    title, category, fields = pdf.DEFAULTS[key]
    return Document(
        id=None,
        family=key,
        revision=1,
        status="template",
        meta=dict(
            title=title,
            category=category,
            fields=fields,
            files={},
            history=[],
            sizes=pdf.sizes(pdf.library()[key + ".pdf"]),
        ),
    )


def identity(row):
    return str(row.id or row.family)


def summary(row):
    m = row.meta
    return dict(
        id=identity(row),
        family=row.family,
        revision=row.revision,
        status=row.status,
        purpose=m.get("purpose", "sign"),
        material=bool(row.id and row.status == "template" and all(f.get("literal") for f in m["fields"])),
        unseen=bool(row.unseen),
        title=m["title"],
        category=m["category"],
        name=m.get("name"),
        email=m.get("email"),
        reminder=row.status in OPEN and m.get("reminder", False),
        updated=m["history"][-1]["at"] if m["history"] else None,
    )


def seal(row):
    msg = "|".join(
        [
            identity(row),
            str(row.recipient),
            row.meta["files"]["original"]["sha"],
            row.meta["files"]["signed"]["sha"],
            row.meta["signedAt"],
            CONSENT,
        ]
    )
    return hmac.digest(
        settings.SECRET_KEY.encode(), ("corporate-v1:" + msg).encode(), "sha256"
    ).hex()


def template_fields(row):
    fields = row.meta["fields"]
    # Derive the extra room for existing templates too, without rewriting revisions.
    if row.family == "Offer" and row.status == "template":
        return pdf.offer_layout(fields)
    return fields


def details(row):
    if row.status == "signed" and not hmac.compare_digest(row.meta["seal"], seal(row)):
        raise HTTPException(409, "Invalid seal")
    return {
        **summary(row),
        **{k: v for k, v in row.meta.items() if k not in ("seal", "files")},
        "fields": template_fields(row),
        "sha": row.meta["files"].get("original", {}).get("sha"),
        "signedSha": row.meta["files"].get("signed", {}).get("sha"),
    }


async def lookup(db, user, scope, key, lock=False):
    if scope == "hr" and key in pdf.DEFAULTS:
        return builtin(key)
    try:
        ident = UUID(key)
    except ValueError:
        raise HTTPException(404)
    query = select(Document).where(Document.id == ident, visible(scope, user))
    row = await db.scalar(query.with_for_update() if lock else query)
    if not row:
        raise HTTPException(404)
    return row


def file(row, version="original"):
    if row.id is None and version == "original":
        if row.family == "W-8BEN":
            return pdf.blank_tax_form()
        return pdf.library()[row.family + ".pdf"]
    if version not in row.meta["files"]:
        raise HTTPException(404)
    if version == "signed":
        details(row)
    return pdf.read(row.meta["files"][version])


async def flush(db):
    try:
        await db.flush()
    except IntegrityError:
        raise HTTPException(
            409, "Версия или назначение уже существует. Обновите список."
        )


def visible(scope, user):
    if scope == "mine":
        return (Document.recipient == user.id) & (Document.status != "draft")
    # Previously private files stay private. HR shares new uploads and sent envelopes.
    mine = Document.meta["history"][0]["account"].as_string() == str(user.id)
    shared = Document.meta["shared"].as_boolean().is_(True)
    return shared | mine | ((Document.recipient == user.id) & Document.meta["purpose"].as_string().is_(None))


@router.get("/{scope}/badge")
async def badge(scope: Scope, db=Depends(get_db), user=Depends(get_current_user)):
    pending = Document.status.in_(OPEN) if scope == "mine" else Document.unseen.is_(True)
    count, reading = (await db.execute(
        select(func.count(), func.count().filter(Document.meta["purpose"].as_string() == "read"))
        .select_from(Document).where(visible(scope, user), pending)
    )).one()
    return {"count": count, "reading": reading}


def can_prepare(person, actor):
    return bool(person and can_view_hr_preview(actor, "documents")
                and "documents" in employee_sections(person))


@router.get("/hr/portraits")
async def portraits(response: Response, db=Depends(get_db), user=Depends(get_current_user)):
    response.headers["Cache-Control"] = "private, no-store"
    active = (await db.scalars(select(User).where(User.is_active, User.deleted_at.is_(None)))).all()
    accounts = [(u.id, u.email, u.name) for u in active if can_prepare(u, user)]
    try:
        return await colleague_photos(await run(colleague_handles, accounts))
    except (ValueError, RuntimeError, OSError, KeyError, HTTPException):
        return {}


@router.get("/{scope}/list")
async def library(scope: Scope, db=Depends(get_db), user=Depends(get_current_user)):
    rows = (
        await db.scalars(
            select(Document)
            .where(visible(scope, user))
            .order_by(Document.created_at.desc())
        )
    ).all()
    items = [summary(r) for r in rows]
    people = []
    if scope == "hr":
        items.extend(summary(builtin(key)) for key in pdf.DEFAULTS)
        active = (await db.scalars(
            select(User).where(User.is_active, User.deleted_at.is_(None)).order_by(User.name, User.id)
        )).all()
        eligible = [u for u in active if can_prepare(u, user)]
        team = can_view_hr_preview(user, "employees")
        accounts = [(u.id, u.email) for u in eligible if team or u.id == user.id]
        try:
            profiles = await run(directory_entries, accounts)
        except (ValueError, RuntimeError, OSError, KeyError, HTTPException):
            profiles = {}
        for u in eligible:
            info = profiles.get(u.id) or {}
            people.append(
                dict(
                    id=u.id,
                    name=info.get("display_name") or u.name or u.email,
                    email=u.email,
                    role=info.get("title", ""),
                    start=info.get("start_date", ""),
                )
            )
    return dict(items=items, people=people)


@router.post("/hr/upload")
async def upload(
    document: UploadFile, db=Depends(get_db), user=Depends(get_current_user)
):
    raw = await document.read(10 * 1024**2 + 1)
    async with LIMIT:
        filename = document.filename or "Document.pdf"
        flat, fields, source_ext, tax = await run(pdf.import_document, raw, filename)
        sizes = await run(pdf.sizes, flat)
        files = {
            "original": await run(pdf.store, flat),
            "source": await run(pdf.store, raw),
        }
    row = Document(
        family=pdf.digest(raw if can_use_owner_preview(user) else user.id.bytes + raw),
        revision=1,
        status="template",
        meta=dict(
            shared=True,
            title=filename.rsplit(".", 1)[0].strip()[:100] or "Document",
            category="PDF" if source_ext == "pdf" else "Word",
            sourceExt=source_ext,
            taxForm=tax,
            fields=fields,
            files=files,
            sizes=sizes,
            history=[event(user, "upload")],
        ),
    )
    db.add(row)
    await flush(db)
    return details(row)


class Placement(BaseModel):
    literal: str | None = Field(default=None, min_length=1, max_length=200)
    key: str = Field(pattern=r"^[\w -]{1,45}$")
    page: int = Field(ge=1, le=25)
    x: float = Field(ge=0, le=1500)
    y: float = Field(ge=0, le=1500)
    checkbox: bool | None = None
    width: float = Field(ge=7, le=1500)
    height: float = Field(ge=7, le=100)


class Revision(BaseModel):
    order: list[int] | None = Field(default=None, min_length=1, max_length=25)
    title: str = Field(min_length=1, max_length=100, pattern=r"^[^\r\n]+$")
    category: str = Field(min_length=1, max_length=48)
    fields: list[Placement] = Field(max_length=60)


@router.post("/hr/item/{key}/revision")
async def revision(
    key: str, data: Revision, db=Depends(get_db), user=Depends(get_current_user)
):
    base = await lookup(db, user, "hr", key, True)
    if base.status != "template":
        raise HTTPException(409)
    sizes = base.meta["sizes"]
    normal = list(range(1, len(sizes) + 1))
    order = data.order or normal
    if sorted(order) != normal or (base.family in pdf.DEFAULTS and order != normal):
        raise HTTPException(422, "Проверьте порядок страниц")
    sizes = [sizes[i - 1] for i in order]
    for f in data.fields:
        if f.literal is not None and (not f.literal.strip() or not f.key.startswith("text-")):
            raise HTTPException(422, "Заполните текст на странице")
        if (
            not f.key.strip()
            or f.key in ("signerCapacity", "__proto__", "constructor", "prototype", "toString", "valueOf",
                          "toLocaleString", "isPrototypeOf", "propertyIsEnumerable", "hasOwnProperty")
            or (f.checkbox and f.key in ("signature", "signedDate"))
            or (not f.checkbox and f.width < 18)
            or f.page > len(sizes)
            or f.x + f.width > sizes[f.page - 1][0]
            or f.y + f.height > sizes[f.page - 1][1]
        ):
            raise HTTPException(422, "Поле выходит за границы страницы")
    if any(
        not any(f.key == orig["key"] for f in data.fields)
        for orig in pdf.DEFAULTS.get(base.family, (None, None, []))[2]
        if base.family != "W-8BEN"
    ):
        raise HTTPException(422, "Укажите расположение обязательных полей")
    versions = select(func.max(Document.revision)).where(
        Document.family == base.family, Document.status == "template"
    )
    if (await db.scalar(versions.where(visible("hr", user))) or 1) > base.revision:
        raise HTTPException(409, "Откройте последнюю версию шаблона.")
    # (family, revision) is globally unique, even for private revisions.
    latest = await db.scalar(versions) or 1
    files = dict(base.meta["files"]) or {"original": await run(pdf.store, file(base))}
    literals = [f.model_dump() for f in data.fields if f.literal is not None]
    if order != normal or literals or "background" in files:
        async with LIMIT:
            background = await run(pdf.read, files.pop("background", files["original"]))
            if order != normal:
                background = await run(pdf.reorder, background, order)
            files["original"] = await run(pdf.store, background)
            if literals:
                files["background"] = files["original"]
                raw = await run(pdf.render, background, literals, {f["key"]: f["literal"] for f in literals})
                files["original"] = await run(pdf.store, raw)
    fields = [f.model_dump(exclude_none=True) for f in data.fields]
    if base.family not in pdf.DEFAULTS and not base.meta.get("taxForm"):
        async with LIMIT:
            fields = await run(pdf.uploaded_layout, await run(pdf.read, files["original"]), fields)
    row = Document(
        family=base.family,
        revision=latest + 1,
        status="template",
        meta={
            **data.model_dump(exclude={"order"}, exclude_none=True),
            "fields": fields,
            "shared": base.meta.get("shared", False),
            "sourceExt": base.meta.get("sourceExt"),
            "taxForm": base.meta.get("taxForm", False),
            "files": files,
            "sizes": sizes,
            "history": [*base.meta["history"], event(user, "revision", base=key)],
        },
    )
    db.add(row)
    await flush(db)
    return details(row)


class Assignment(BaseModel):
    purpose: Literal["read", "sign"] = "sign"
    templates: list[str] = Field(min_length=1, max_length=8)
    recipients: list[UUID] = Field(min_length=1, max_length=20)
    values: dict[str, str] = Field(default_factory=dict, max_length=60)


@router.post("/hr/prepare")
async def prepare(data: Assignment, db=Depends(get_db), user=Depends(get_current_user)):
    if (
        any(len(v) > 200 for v in data.values.values())
        or len(data.recipients) * len(data.templates) > 20
    ):
        raise HTTPException(422)
    templates = [await lookup(db, user, "hr", k) for k in dict.fromkeys(data.templates)]
    if len({r.family for r in templates}) != len(templates):
        raise HTTPException(422, "Choose one version")
    items = []
    for uid in sorted(set(data.recipients)):
        target = await db.get(User, uid, with_for_update=True)
        if not can_prepare(target, user):
            raise HTTPException(403, "У сотрудника нет доступа к документам в кабинете.")
        for tpl in templates:
            fields = [f for f in template_fields(tpl) if not f.get("literal")]
            if (
                tpl.status != "template"
                or (data.purpose == "sign" and not any(f["key"] == "signature" for f in fields))
            ):
                raise HTTPException(422, "Сначала разместите подпись")
            if data.purpose == "read":
                fields = [f for f in fields if f["key"] not in ("signature", "signedDate")]
            values = {k: v.strip() for k, v in data.values.items() if v.strip()}
            if len(data.recipients) > 1 and "name" in values:
                values["name"] = target.name or target.email
            for key in {field["key"] for field in fields} & values.keys():
                if key in ("date", "start"):
                    try:
                        date.fromisoformat(values.get(key, ""))
                    except ValueError:
                        raise HTTPException(422, "Проверьте дату оффера и дату начала работы.") from None
                if key in ("trialUSD", "monthlyUSD") and not re.fullmatch(
                    r"\d{1,8}(?:\.\d{1,2})?", values.get(key, "")
                ):
                    raise HTTPException(422, "Проверьте сумму в долларах.")
            async with LIMIT:
                raw = await run(file, tpl)
                prepared = await run(pdf.render, raw, fields, values) if fields else raw
                ref = await run(pdf.store, prepared)
            ident = uuid4()
            row = Document(
                id=ident,
                family=tpl.family,
                revision=tpl.revision,
                recipient=uid,
                status="draft",
                meta={
                    **{
                        k: tpl.meta[k] for k in ("fields", "title", "category", "sizes")
                    },
                    "base": identity(tpl),
                    "taxForm": tpl.meta.get("taxForm", False),
                    "fields": fields,
                    "purpose": data.purpose,
                    "email": target.email,
                    "name": target.name or target.email,
                    "files": {"original": ref},
                    "history": [event(user, "prepare")],
                },
            )
            db.add(row)
            items.append(details(row))
    await flush(db)
    return items


@router.get("/{scope}/item/{key}")
async def item(
    scope: Scope, key: str, db=Depends(get_db), user=Depends(get_current_user)
):
    row = await lookup(db, user, scope, key)
    result = details(row)
    if row.status == "signed" and not result.get("signedPages"):
        result["signedPages"] = len(await run(pdf.sizes, await run(file, row, "signed")))
    return result


class PreviewValues(BaseModel):
    values: dict[str, str] = Field(max_length=60)


@router.post("/hr/item/{key}/preview/{page}")
async def preview(
    key: str,
    page: int,
    data: PreviewValues,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    """Render entered values with the final PDF engine without storing a draft."""
    template = await lookup(db, user, "hr", key)
    if template.status != "template":
        raise HTTPException(409)
    if not 1 <= page <= len(template.meta["sizes"]):
        raise HTTPException(404)
    if any(len(v) > 200 for v in data.values.values()):
        raise HTTPException(422)
    placements = [
        f for f in template_fields(template)
        if not f.get("literal") and f["page"] == page and data.values.get(f["key"], "").strip()
    ]
    async with LIMIT:
        raw = await run(file, template)
        if placements:
            raw = await run(pdf.render, raw, placements, data.values)
        image = await run(pdf.preview, raw, page)
    return Response(image, media_type="image/png", headers={"Cache-Control":"private, no-store"})


@router.get("/{scope}/item/{key}/page/{page}")
async def page(
    scope: Scope,
    key: str,
    page: int,
    signed: bool = False,
    editing: bool = False,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    row = await lookup(db, user, scope, key)
    async with LIMIT:
        background = (scope == "hr" and editing and row.status == "template"
                      and "background" in row.meta["files"])
        data = await run(file, row, "background" if background else "signed" if signed else "original")
        image = await run(pdf.preview, data, page)
    return Response(image, media_type="image/png")


@router.get("/{scope}/item/{key}/file/{mode}")
async def download(
    scope: Scope,
    key: str,
    mode: Literal["original", "signed", "source"],
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    row = await lookup(db, user, scope, key)
    if (
        mode == "source"
        and row.family in pdf.DEFAULTS
        and row.family != "W-8BEN"
        and row.status == "template"
    ):
        return Response(
            pdf.library()[row.family + ".docx"],
            media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        )
    return Response(
        await run(file, row, mode),
        media_type=(
            "application/pdf" if mode != "source" else "application/octet-stream"
        ),
        headers={"Content-Disposition": "attachment"},
    )


class Batch(BaseModel):
    ids: list[UUID] = Field(min_length=1, max_length=20)


@router.post("/hr/assign")
async def assign(data: Batch, db=Depends(get_db), user=Depends(get_current_user)):
    for ident in sorted(set(data.ids)):
        row = await lookup(db, user, "hr", str(ident), True)
        target = await db.get(User, row.recipient) if row.recipient else None
        if (
            row.status != "draft"
            or not can_prepare(target, user)
            or target.email != row.meta["email"]
        ):
            raise HTTPException(409)
        await run(file, row)
        row.meta = {**row.meta, "shared": True}
        row.status = "pending"
        record(row, user, "assign")
    await flush(db)
    return {"count": len(set(data.ids))}


class Action(BaseModel):
    action: Literal["read", "view", "sign", "decline", "ack", "remind", "email"]
    reason: str = Field(default="", max_length=500)
    consent: bool = False
    capacity: bool = False
    sha: str = ""
    png: str = Field(default="", max_length=500000)


async def send(row, user, db):
    from app.api.v1 import recruitment as mail

    target = await db.get(User, row.recipient)
    if (
        not can_prepare(target, user)
        or target.email != row.meta["email"]
        or not re.fullmatch(r"[\w.+-]+@[\w.-]+\.[a-zA-Z]+", target.email)
    ):
        raise HTTPException(403)
    mailbox = await db.get(mail.Mailbox, mail.SENDER)
    refresh = mail.gmail.refresh_token(mailbox) if mailbox else None
    secret = None if refresh else await mail.password(db)
    if not (refresh or secret):
        raise HTTPException(409, "Почта HR не подключена")
    raw = await run(file, row, "signed" if row.status == "signed" else "original")
    if len(raw) > 15 * 1024**2:
        raise HTTPException(413)
    msg = EmailMessage()
    msg["From"] = mail.SENDER
    msg["To"] = target.email
    msg["Subject"] = row.meta["title"]
    msg["Message-ID"] = make_msgid(domain="wallpanels.com")
    msg.set_content(
        "Your individual document is attached."
        + (
            (" Open Documents in your Estimate Platform workspace to confirm reading."
             if row.meta.get("purpose") == "read" else
             " For electronic signing, open Documents in your Estimate Platform workspace.")
            if row.status in OPEN
            else ""
        )
    )
    msg.add_attachment(
        raw, maintype="application", subtype="pdf", filename=row.meta["title"] + ".pdf"
    )
    record(row, user, "sending")
    await db.commit()
    try:
        if refresh:
            await mail.gmail.deliver(refresh, msg)
        else:
            await run(mail.transport, secret, msg)
    except Exception:
        raise HTTPException(
            502, "Статус отправки неизвестен. Проверьте отправленные письма."
        )
    current = await db.scalar(
        select(Document)
        .where(Document.id == row.id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    record(current, user, "email")
    return current


@router.post("/{scope}/item/{key}/action")
async def action(
    scope: Scope,
    key: str,
    data: Action,
    db=Depends(get_db),
    user=Depends(get_current_user),
):
    row = await lookup(db, user, scope, key, True)
    a = data.action
    if scope == "mine" and a in ("view", "sign", "decline", "read") and row.status in OPEN:
        if row.status == "pending" and a != "view":
            raise HTTPException(409)
        if a == "view":
            if row.status == "pending":
                row.status = "viewed"
                record(row, user, a)
        elif row.meta.get("purpose") == "read":
            if a != "read" or data.sha != row.meta["files"]["original"]["sha"]:
                raise HTTPException(409)
            await run(file, row)
            row.status = "read"
            row.unseen = True
            record(row, user, "read")
        elif a == "decline" and data.reason.strip():
            row.status = "declined"
            row.unseen = True
            record(row, user, a, reason=data.reason)
        elif (
            a == "sign"
            and data.consent
            and hmac.compare_digest(
                data.sha.encode(), row.meta["files"]["original"]["sha"].encode()
            )
        ):
            stamp = now()
            signed_fields = row.meta["fields"]
            values = {"signedDate": stamp.date().isoformat()}
            if row.family == "W-8BEN" or row.meta.get("taxForm"):
                if not data.capacity:
                    raise HTTPException(422, "Подтвердите право подписать форму.")
                signed_fields = [*signed_fields, {**pdf.field("signerCapacity", 1, 110, 98, 8, 8), "checkbox": True}]
                values = {"signedDate": stamp.strftime("%m-%d-%Y"), "signerCapacity": "X"}
            async with LIMIT:
                result = await run(
                    pdf.render,
                    await run(file, row),
                    signed_fields,
                    values,
                    data.png,
                )
                ref = await run(pdf.store, result)
            row.meta = {
                **row.meta,
                "files": {**row.meta["files"], "signed": ref},
                "signedAt": stamp.isoformat(),
                "signedPages": len(row.meta["sizes"]),
            }
            row.meta = {**row.meta, "seal": seal(row)}
            row.unseen = True
            row.status = "signed"
            record(row, user, a, consent=CONSENT, capacity=data.capacity)
        else:
            raise HTTPException(422, "Подтвердите документ или укажите причину отказа")
    elif scope == "hr" and row.recipient:
        if a == "email" and row.status == "draft":
            raise HTTPException(403, "Сначала назначьте документ сотруднику.")
        if a == "ack" and row.unseen:
            row.unseen = False
            record(row, user, a)
        elif (a == "remind" and row.status in OPEN) or (
            a == "email" and row.status != "declined"
        ):
            action_key = "sending" if a == "email" else "remind"
            if any(
                e["action"] == action_key
                and (now() - datetime.fromisoformat(e["at"])).total_seconds() < 3600
                for e in row.meta["history"]
            ):
                raise HTTPException(429, "Повтор доступен через час")
            if a == "email":
                row = await send(row, user, db)
            else:
                row.meta = {**row.meta, "reminder": True}
                record(row, user, a)
        else:
            raise HTTPException(409)
    else:
        raise HTTPException(409)
    await flush(db)
    return details(row)
