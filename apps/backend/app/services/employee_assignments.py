"""Delegated tasks never enter private employee state or the team HR projection."""
from collections import Counter
from datetime import date, datetime, timezone

from fastapi import HTTPException
from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import load_only

from app.models.employee_pilot import EmployeeAssignment as Task
from app.models.user import User
from app.services.task_details import store_details
from app.services.page_access import can_assign_tasks


def require_tasks(actor):
    if not can_assign_tasks(actor):
        raise HTTPException(403, 'Раздел задач недоступен.')


def participants(user_id):
    return or_(Task.author_id == user_id, Task.assignee_id == user_id)


async def assignments(db, actor):
    require_tasks(actor)
    # Expose only names of active accounts eligible for assignments. Do not use
    # the HR directory or expose login addresses, role, or personal profile fields.
    accounts = await db.scalars(select(User).options(load_only(
        User.id, User.name, User.is_active, User.deleted_at, User.page_access
    )).where(User.id != actor.id, User.is_active.is_(True), User.deleted_at.is_(None))
        .order_by(User.name, User.id))
    names = {u.id: (u.name or '').strip() or 'Сотрудник'
             for u in accounts if can_assign_tasks(u)}
    counts = Counter(names.values())
    names = {key: f'{name} · {str(key)[:6]}' if counts[name] > 1 or name == 'Сотрудник' else name
             for key, name in names.items()}
    rows = await db.scalars(select(Task).where(participants(actor.id)).order_by(Task.created_at.desc()))
    tasks = []
    for row in rows:
        outgoing = row.author_id == actor.id
        other = row.assignee_id if outgoing else row.author_id
        tasks.append({
            'id': row.id, 'category': 'assignment', 'title': row.title,
            'revision': row.revision, 'due_date': row.due_date, 'priority': row.priority,
            'in_progress': row.in_progress, 'completed': row.completed_at is not None, 'completed_at': row.completed_at,
            'outgoing': outgoing, 'peer': names.get(other, 'Сотрудник недоступен'),
            'assignee_id': row.assignee_id, 'details': row.details,
        })
    return {'tasks': tasks, 'people': [{'id': key, 'name': name} for key, name in names.items()]}


async def save_assignment(db, actor, command):
    require_tasks(actor)
    if command.action == 'assignment_save':
        recipient = await db.get(User, command.assignee_id)
        if not recipient or recipient.id == actor.id or not can_assign_tasks(recipient):
            raise HTTPException(422, 'Выберите активного сотрудника.')
        fields = dict(assignee_id=recipient.id, title=command.title, priority=command.priority,
                      due_date=date.fromisoformat(command.due_date) if command.due_date else None)
        if command.revision == 0:
            # The same form retries with the same UUID, including after a lost response.
            created = await db.scalar(insert(Task).values(id=command.task_id, author_id=actor.id, **fields)
                                      .on_conflict_do_nothing(index_elements=[Task.id]).returning(Task.id))
            if not created:
                row = await db.scalar(select(Task).where(Task.id == command.task_id, Task.author_id == actor.id))
                if not row or any(getattr(row, key) != value for key, value in fields.items()):
                    raise HTTPException(409, 'Задача уже сохранена. Проверьте список поручений.')
            elif command.details is not None:
                row = await db.get(Task, command.task_id)
                row.details = await store_details(db, actor.id, row.id, True, command.details)
                await db.flush()
            return
    row = await db.scalar(select(Task).where(Task.id == command.task_id, participants(actor.id))
                          .with_for_update().execution_options(populate_existing=True))
    if row is None:
        raise HTTPException(404, 'Задача не найдена.')
    if command.action == 'assignment_set' and row.assignee_id != actor.id:
        raise HTTPException(403, 'Статус изменяет только исполнитель.')
    if command.action == 'assignment_delete' and row.author_id != actor.id:
        raise HTTPException(403, 'Поручение удаляет только автор.')
    if row.revision != command.revision:
        raise HTTPException(409, 'Задача изменилась. Откройте её заново.')
    if command.action == 'assignment_delete':
        if row.details:
            await store_details(db, actor.id, row.id, True, None, row.details)
        await db.delete(row)
        await db.flush()
        return
    if command.action == 'assignment_save':
        if row.author_id != actor.id:
            raise HTTPException(403, 'Условия задачи может изменить только автор.')
        if row.completed_at:
            raise HTTPException(409, 'Сначала верните задачу в работу.')
        if command.details is not None:
            row.details = await store_details(db, actor.id, row.id, True, command.details, row.details)
        if row.assignee_id != recipient.id:
            row.in_progress = False
        for key, value in fields.items():
            setattr(row, key, value)
    else:
        if command.completed == bool(row.completed_at) and command.in_progress == row.in_progress:
            return
        row.in_progress = command.in_progress
        row.completed_at = datetime.now(timezone.utc) if command.completed else None
    row.revision += 1
    await db.flush()
