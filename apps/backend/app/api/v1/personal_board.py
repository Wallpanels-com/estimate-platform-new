"""Map-scoped collaboration. The workspace grant alone never grants access to a map."""
from datetime import datetime, timezone
from hashlib import sha256
from uuid import UUID
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select, func, or_, delete
from sqlalchemy.dialects.postgresql import insert

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.personal_board import BoardMap, BoardMember, BoardComment
from app.models.user import User
from app.services.page_access import employee_sections, is_access_manager

router = APIRouter(prefix="/employee-pilot/board", tags=["Personal board"])


Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
Title = Annotated[str, Field(min_length=1, max_length=120, pattern=r"\S")]
Coord = Annotated[float, Field(ge=-1_000_000, le=1_000_000)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, allow_inf_nan=False)


class Card(Strict):
    id: Key
    x: Coord
    y: Coord
    title: Title
    note: str = Field(max_length=3000)
    color: int = Field(ge=0, le=6)
    collapsed: bool = False
    status: Key | None = None
    icon: Key | None = None


class Status(Strict):
    id: Key
    name: Annotated[str, Field(min_length=1, max_length=32, pattern=r"\S")]
    color: int = Field(ge=0, le=6)


class Connection(Strict):
    id: Key
    source: Key
    target: Key
    kind: Literal["branch", "dependency"]
    label: str = Field(max_length=60)


class MindMap(Strict):
    id: Key
    title: Title
    cards: list[Card] = Field(max_length=500)
    statuses: list[Status] | None = Field(default=None, max_length=40)
    links: list[Connection] = Field(max_length=1500)

    @model_validator(mode="after")
    def check_graph(self):
        ids = {card.id for card in self.cards}
        if len(ids) != len(self.cards) or len({e.id for e in self.links}) != len(self.links):
            raise ValueError("Duplicate identifiers")
        statuses = self.statuses or []
        keys = {s.id for s in statuses}
        if (len(keys) != len(statuses) or len({s.name.strip().casefold() for s in statuses}) != len(keys)
                or any(c.status and c.status not in keys for c in self.cards)):
            raise ValueError("Invalid status")
        if len(self.model_dump_json().encode()) > 4_000_000 or any("\x00" in v for v in [self.title, *(c.title + c.note for c in self.cards), *(e.label for e in self.links), *(s.name for s in statuses)]):
            raise ValueError("Invalid content")
        parents, seen = {}, set()
        for edge in self.links:
            a, b = edge.source, edge.target
            if a == b or a not in ids or b not in ids or (a, b) in seen:
                raise ValueError("Invalid connection")
            seen.add((a, b))
            if edge.kind == "branch":
                if b in parents:
                    raise ValueError("Multiple parents")
                parents[b] = a
                while a in parents:
                    a = parents[a]
                    if a == b:
                        raise ValueError("Circular branch")
        return self


class Write(Strict):
    revision: int = Field(ge=0, lt=2147483647)
    content: MindMap


class Comment(Strict):
    body: Annotated[str, Field(min_length=1, max_length=3000, pattern=r"\S")]


def actor(response: Response, user=Depends(get_current_user)):
    if 'board' not in employee_sections(user):
        raise HTTPException(403, 'Board access required.')
    response.headers["Cache-Control"] = "private, no-store"
    return user


def accessible(uid):
    member = select(BoardMember.map_id).where(BoardMember.user_id == uid)
    return or_(BoardMap.owner_id == uid, BoardMap.id.in_(member))


async def by_id(db, key, user, *, owner=False, lock=False):
    stmt = select(BoardMap).where(BoardMap.id == key, accessible(user.id))
    row = await db.scalar(stmt.with_for_update() if lock else stmt)
    if not row or (owner and row.owner_id != user.id):
        raise HTTPException(404, "Map unavailable.")
    # Recheck after taking the same row lock as membership changes.
    if lock and row.owner_id != user.id and not await db.get(BoardMember, (key, user.id)):
        raise HTTPException(404, "Map unavailable.")
    return row


def display(user):
    return user.name or user.email.split('@')[0]


@router.get("")
async def read_board(since: str = "", user=Depends(actor), db=Depends(get_db)):
    stmt = select(BoardMap.id, BoardMap.revision, BoardMap.activity).where(
        accessible(user.id)).order_by(BoardMap.id)
    versions = (await db.execute(stmt)).all()
    stamp = sha256(str([tuple(r) for r in versions]).encode()).hexdigest()
    if since == stamp:
        return {"stamp": stamp}
    rows = (await db.execute(select(BoardMap, User).join(User, User.id == BoardMap.owner_id)
                             .where(accessible(user.id)).order_by(BoardMap.id))).all()
    ids = [row.id for row, _ in rows]
    info = {row.id: {"revision": row.revision, "activity": row.activity,
                     "owner": row.owner_id == user.id, "name": display(person),
                     "members": 0, "counts": {}} for row, person in rows}
    if ids:
        for key, count in await db.execute(select(BoardMember.map_id, func.count())
                .where(BoardMember.map_id.in_(ids)).group_by(BoardMember.map_id)):
            info[key]["members"] = count
        for key, card, count in await db.execute(select(BoardComment.map_id, BoardComment.card_id, func.count())
                .where(BoardComment.map_id.in_(ids)).group_by(BoardComment.map_id, BoardComment.card_id)):
            info[key]["counts"][card] = count
    return {"stamp": stamp, "maps": [row.content for row, _ in rows], "info": info}


@router.put("")
async def legacy(user=Depends(actor)):
    raise HTTPException(409, "Reload to use the collaborative editor.")


@router.put("/maps")
async def write_map(data: Write, user=Depends(actor), db=Depends(get_db)):
    key = data.content.id
    content = data.content.model_dump(exclude_none=True)
    if not data.revision:
        await db.scalar(select(User.id).where(User.id == user.id).with_for_update())
        count = await db.scalar(select(func.count()).select_from(BoardMap).where(BoardMap.owner_id == user.id))
        if count >= 40:
            raise HTTPException(422, "Map limit reached.")
        created = await db.scalar(insert(BoardMap).values(id=key, owner_id=user.id, revision=1, activity=0,
            content=content).on_conflict_do_nothing().returning(BoardMap.id))
        if created:
            await db.commit()
            return {"revision": 1}
    row = await by_id(db, key, user, lock=True)
    if row.content != content:
        if row.revision != data.revision:
            raise HTTPException(409, "Map changed.")
        row.content = content
        row.revision += 1
    result = {"revision": row.revision}
    await db.commit()
    return result


@router.delete("/maps/{key}", status_code=204)
async def remove_map(key: Key, revision: int, user=Depends(actor), db=Depends(get_db)):
    row = await by_id(db, key, user, owner=True, lock=True)
    if row.revision != revision:
        raise HTTPException(409, "Map changed.")
    await db.delete(row)
    await db.commit()


@router.get("/maps/{key}/members")
async def members(key: Key, user=Depends(actor), db=Depends(get_db)):
    await by_id(db, key, user, owner=True)
    selected = set(await db.scalars(select(BoardMember.user_id).where(BoardMember.map_id == key)))
    people = await db.scalars(select(User).where(User.id != user.id, User.is_active.is_(True),
                               User.deleted_at.is_(None)).order_by(User.name))
    return [{"id": p.id, "name": display(p), "enabled": 'board' in employee_sections(p),
             "selected": p.id in selected} for p in people
            if is_access_manager(user) or p.id in selected or 'board' in employee_sections(p)]


@router.put("/maps/{key}/members/{person}", status_code=204)
@router.delete("/maps/{key}/members/{person}", status_code=204)
async def membership(key: Key, person: UUID, request: Request, user=Depends(actor), db=Depends(get_db)):
    row = await by_id(db, key, user, owner=True, lock=True)
    if request.method == "PUT":
        target = await db.get(User, person)
        if not target or person == user.id or 'board' not in employee_sections(target):
            raise HTTPException(422, "Board access required.")
        await db.execute(insert(BoardMember).values(map_id=key, user_id=person).on_conflict_do_nothing())
    else:
        await db.execute(delete(BoardMember).where(BoardMember.map_id == key, BoardMember.user_id == person))
    row.activity += 1
    await db.commit()


@router.get("/maps/{key}/comments/{card}")
async def discussion(key: Key, card: Key, user=Depends(actor), db=Depends(get_db)):
    row = await by_id(db, key, user)
    if not any(c["id"] == card for c in row.content["cards"]):
        raise HTTPException(404, "Card unavailable.")
    comments = await db.scalars(select(BoardComment).where(BoardComment.map_id == key,
                                BoardComment.card_id == card).order_by(BoardComment.created))
    return [{"id": c.id, "author": c.author, "created": c.created, "body": c.body} for c in comments]


@router.post("/maps/{key}/comments/{card}", status_code=204)
async def comment(key: Key, card: Key, data: Comment, user=Depends(actor), db=Depends(get_db)):
    row = await by_id(db, key, user, lock=True)
    if not any(c["id"] == card for c in row.content["cards"]):
        raise HTTPException(404, "Card unavailable.")
    if "\x00" in data.body:
        raise HTTPException(422, "Invalid text.")
    db.add(BoardComment(map_id=key, card_id=card, author_id=user.id, author=display(user),
                        body=data.body.strip(), created=datetime.now(timezone.utc).isoformat()))
    row.activity += 1
    await db.commit()
