"""Owner-only workspace. No employee projections or client-selected owner IDs."""
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.personal_board import PersonalBoard
from app.services.page_access import can_use_owner_preview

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
    links: list[Connection] = Field(max_length=1500)

    @model_validator(mode="after")
    def check_graph(self):
        ids = {card.id for card in self.cards}
        if len(ids) != len(self.cards) or len({e.id for e in self.links}) != len(self.links):
            raise ValueError("Duplicate identifiers")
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


class Workspace(Strict):
    revision: int = Field(ge=0, lt=2147483647)
    maps: list[MindMap] = Field(min_length=1, max_length=40)

    @model_validator(mode="after")
    def check_maps(self):
        if len({m.id for m in self.maps}) != len(self.maps):
            raise ValueError("Duplicate maps")
        if len(self.model_dump_json().encode()) > 4_000_000 or any("\x00" in v for v in str_values(self)):
            raise ValueError("Invalid board size or text")
        return self


def str_values(workspace):
    for m in workspace.maps:
        yield m.title
        for card in m.cards:
            yield card.title
            yield card.note
        for edge in m.links:
            yield edge.label


def owner(response: Response, user=Depends(get_current_user)):
    if not can_use_owner_preview(user) or getattr(user, "deleted_at", None):
        raise HTTPException(403, "Personal workspace only.")
    response.headers["Cache-Control"] = "private, no-store"
    return user.id


@router.get("")
async def read_board(uid=Depends(owner), db=Depends(get_db)):
    row = await db.get(PersonalBoard, uid)
    if row is None:
        return {"revision": 0, "maps": []}
    return {"revision": row.revision, "maps": row.maps}


@router.put("")
async def save_board(data: Workspace, uid=Depends(owner), db=Depends(get_db)):
    maps = data.model_dump()["maps"]
    if data.revision == 0:
        stmt = insert(PersonalBoard).values(owner_id=uid, revision=1, maps=maps).on_conflict_do_nothing()
    else:
        stmt = update(PersonalBoard).where(
            PersonalBoard.owner_id == uid, PersonalBoard.revision == data.revision
        ).values(revision=data.revision + 1, maps=maps)
    revision = await db.scalar(stmt.returning(PersonalBoard.revision))
    if revision is None:
        # Idempotent retry if a response was lost after commit.
        current = await db.scalar(select(PersonalBoard).where(PersonalBoard.owner_id == uid))
        if current is None or current.maps != maps:
            raise HTTPException(409, "A newer board exists.")
        revision = current.revision
    await db.commit()
    return {"revision": revision}
