"""Shared folder commands. A move never edits a vacancy or its applications."""
from typing import Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.hr import PRACTICE_VACANCY, Vacancy, VacancyLayout, vacancy_order

router = APIRouter(prefix="/recruitment/vacancy-folders")


class Edit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    action: Literal["create", "rename", "remove", "move", "reorder"]
    folder: UUID | None = None
    job: UUID | None = None
    before: UUID | None = None
    icon: Literal["folder", "briefcase", "building", "globe", "flag", "star", "layers", "pen", "users", "pin"] | None = None
    name: str = Field(default="", max_length=80)


def view(row):
    return dict(revision=row.revision, folders=row.folders, root=row.root) if row else dict(
        revision=0, folders=[], root=[])


def change(row, command, jobs):
    if row.revision != command.revision:
        raise HTTPException(409, "Другой сотрудник изменил папки. Список обновлён, повторите действие.")
    folders = [dict(f, jobs=list(f["jobs"])) for f in row.folders]
    root = list(row.root)
    dest = next((f for f in folders if f["id"] == str(command.folder)), None)
    if not dest and (command.folder or command.action not in ("move", "create")):
        raise HTTPException(404, "Папка не найдена.")
    if command.action in ("create", "rename"):
        name = " ".join(command.name.split())
        occupied = {f["name"].casefold() for f in folders if f is not dest}
        if not name or name.casefold() in occupied | {"без папки", "unfiled"}:
            raise HTTPException(422, "Укажите уникальное название папки.")
        if command.action == "create":
            if dest or len(folders) >= 100:
                raise HTTPException(422, "Можно добавить до 100 папок.")
            if command.job and str(command.job) not in jobs:
                raise HTTPException(404, "Вакансия недоступна. Обновите список.")
            if command.job:
                for group in [root, *(f["jobs"] for f in folders)]:
                    if str(command.job) in group:
                        group.remove(str(command.job))
            folders.append(dict(id=str(uuid4()), name=name, jobs=[str(command.job)] if command.job else []))
        else:
            dest["name"] = name
        if command.icon is not None:
            (dest if dest is not None else folders[-1])["icon"] = command.icon
    elif command.action == "remove":
        root.extend(dest["jobs"])
        folders.remove(dest)
    elif command.action == "reorder":
        folders.remove(dest)
        position = next((i for i, f in enumerate(folders) if f["id"] == str(command.before)), None)
        if command.before and position is None:
            raise HTTPException(422, "Проверьте порядок папок.")
        folders.insert(position if position is not None else len(folders), dest)
    else:
        job = str(command.job)
        if job not in jobs or command.before and str(command.before) not in jobs:
            raise HTTPException(404, "Вакансия недоступна. Обновите список.")
        # New vacancies appear first, in the original recruitment order.
        known = set(root).union(*(f["jobs"] for f in folders))
        root = [j for j in jobs if j not in known] + root
        for group in [root, *(f["jobs"] for f in folders)]:
            if job in group:
                group.remove(job)
        target = dest["jobs"] if dest else root
        if command.before and str(command.before) not in target:
            raise HTTPException(422, "Проверьте порядок вакансий.")
        target.insert(target.index(str(command.before)) if command.before else len(target), job)
    row.root, row.folders = root, folders
    row.revision += 1


@router.get("")
async def layout(response: Response, db=Depends(get_db), user=Depends(get_current_user)):
    response.headers["Cache-Control"] = "private, no-store"
    return view(await db.get(VacancyLayout, 1))


@router.post("")
async def edit(command: Edit, db=Depends(get_db), user=Depends(get_current_user)):
    await db.execute(insert(VacancyLayout).values(id=1, revision=0, folders=[], root=[])
                     .on_conflict_do_nothing(index_elements=[VacancyLayout.id]))
    row = await db.get(VacancyLayout, 1, with_for_update=True, populate_existing=True)
    jobs = []
    if command.action == "move" or (command.action == "create" and command.job):
        jobs = [str(job) for job in await db.scalars(
            select(Vacancy.id).where(~Vacancy.archived, Vacancy.id != PRACTICE_VACANCY)
            .order_by(*vacancy_order()))]
    change(row, command, jobs)
    await db.flush()
    return view(row)
