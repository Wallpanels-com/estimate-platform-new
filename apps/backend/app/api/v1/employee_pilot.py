"""Self-service and a separately authorized HR projection."""
from uuid import UUID
from typing import Annotated
from starlette.concurrency import run_in_threadpool
from fastapi import Query, APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import load_only
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.database import get_db
from app.models.user import User
from app.models.employee_pilot import EmployeePilotState
from app.services import leave_policy
from app.schemas.employee_pilot import Revoke, EmployeeCommand, RequestReview, ChangeReview, AssignmentCommand
from app.services.employee_assignments import assignments, save_assignment
from app.services.employee_directory import directory_entry, with_directory
from app.services.employee_pilot import read_state, apply_command, envelope
from app.services.page_access import (
    employee_sections, can_view_hr_preview, can_use_owner_preview, can_read_team, can_use_hr_pilot,
)

router = APIRouter(prefix='/employee-pilot', tags=['Employee pilot'])
ACTIONS = {
    'leave': {'request_create', 'request_cancel', 'request_change', 'change_withdraw'},
    'tasks': {'task_create', 'task_update', 'task_set', 'task_delete'},
    'onboarding': {'task_set'},
    'profile': {'profile_update', 'avatar_update'},
    'documents': {'document_ack'},
}


def authorize(user, command=None):
    sections = employee_sections(user)
    if sections and command is None:
        return sections
    if sections and command:
        for section in sections:
            if command.action not in ACTIONS.get(section, ()):
                continue
            if command.action == 'avatar_update' and not can_use_owner_preview(user):
                continue
            if command.action in ('task_set', 'task_update'):
                onboard = (command.task_id in ('profile', 'handbook', 'first-request')
                           or str(command.task_id).startswith("step-"))
                if onboard and command.action == 'task_update' and 'onboarding' in sections:
                    return sections
                if onboard != (section == 'onboarding'):
                    continue
            return sections
    raise HTTPException(403, 'Нет доступа к этому действию в кабинете сотрудника.')


def project(state, sections, entry=None):
    visible = {'documents': state['documents'] if 'documents' in sections else []}
    visible['revision'] = state['revision']
    visible['requests'] = state['requests'] if 'leave' in sections else []
    visible['tasks'] = [t for t in state['tasks']
                        if ('onboarding' if t['category'] == 'onboarding' else 'tasks') in sections]
    visible['activity'] = [a for a in state['activity'] if 'overview' in sections and
                           (a['kind'] not in ('task_set', 'task_update') or {'tasks', 'onboarding'} <= set(sections)) and
                           (any(a['kind'] in ACTIONS.get(s, ()) for s in sections)
                            or ('leave' in sections and a['kind'] in ('request_review', 'change_review', 'revoke')))]
    visible['profile'] = state['profile'] if 'profile' in sections else envelope()['profile']
    return with_directory(visible, entry) if 'profile' in sections else visible


@router.get('')
async def read(response: Response, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    sections = authorize(user)
    response.headers['Cache-Control'] = 'private, no-store'
    state = await read_state(db, user.id)
    entry = await run_in_threadpool(directory_entry, user.id, user.email) if 'profile' in sections else None
    return project(state, sections, entry)


@router.post('/actions')
async def act(command: EmployeeCommand, response: Response,
              user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    sections = authorize(user, command)
    response.headers['Cache-Control'] = 'private, no-store'
    entry = await run_in_threadpool(directory_entry, user.id, user.email) if 'profile' in sections else None
    if command.action == 'profile_update' and entry:
        inherited = {key: '' for key in ('display_name', 'phone', 'location', 'contact_email')
                     if getattr(command, key) == entry[key]}
        command = command.model_copy(update=inherited)
    return project(await apply_command(db, user.id, command, leave_preview='leave' in sections), sections, entry)


def team_projection(user, records):
    leave = can_view_hr_preview(user, 'leave')
    documents = can_view_hr_preview(user, 'documents')
    onboarding = can_view_hr_preview(user, 'onboarding')
    result = {'requests': [], 'people': [], 'active_count': 0}
    roster = can_view_hr_preview(user, 'employees')
    for account, record in records:
        if not account.is_active or account.deleted_at:
            continue
        sections = employee_sections(account)
        data = record.data if record else None
        if not data and not sections:
            continue
        data = data or envelope()
        # Reviewers see the account identity, never a self-edited contact or personal tasks.
        person = {'id': str(account.id), 'name': account.name or account.email}
        if roster:
            person['handle'] = data['profile'].get('avatar_handle')
        if leave:
            result['requests'].extend({
                **r, 'person': dict(person), 'revision': record.revision,
                'can_review': user.id != account.id or can_use_owner_preview(user),
                'can_review_policy': can_view_hr_preview(user, 'leave'),
            } for r in data['requests'] if not r.get('policy_versions') or can_use_hr_pilot(user))
        if sections and (documents or onboarding):
            if documents and 'documents' in sections:
                person['documents'] = [{k: d.get(k) for k in ('id', 'title', 'acknowledged_at')}
                                       for d in data['documents']]
            if onboarding and 'onboarding' in sections:
                person['steps'] = [{k: t.get(k) for k in ('id', 'title', 'completed', 'completed_at')}
                                   for t in data['tasks'] if t['category'] == 'onboarding']
            if 'documents' in person or 'steps' in person:
                result['people'].append(person)
    result['requests'].sort(key=lambda r: (r.get('changes') or [r])[0]['created_at'], reverse=True)
    return result


class OnboardingPlan(BaseModel, extra="forbid"):
    account: UUID
    key: UUID
    steps: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=180)]] = Field(min_length=1, max_length=20)
    material: UUID | None = None


@router.post("/onboarding")
async def assign_onboarding(plan: OnboardingPlan, user=Depends(get_current_user), db: AsyncSession=Depends(get_db)):
    from sqlalchemy.dialects.postgresql import insert
    from app.services.employee_pilot import initial_data

    if not can_view_hr_preview(user, "onboarding"):
        raise HTTPException(403, "Нет доступа к адаптации.")
    account = await db.get(User, plan.account, with_for_update=True)
    if not account or "onboarding" not in employee_sections(account):
        raise HTTPException(422, "Сотруднику нужен доступ к адаптации в кабинете.")
    await db.execute(insert(EmployeePilotState).values(user_id=account.id, revision=0, data=initial_data())
                     .on_conflict_do_nothing(index_elements=[EmployeePilotState.user_id]))
    row = await db.get(EmployeePilotState, account.id, with_for_update=True, populate_existing=True)
    prefix = f"step-{plan.key}-"
    tasks = row.data["tasks"]
    existing = [t for t in tasks if t["id"].startswith(prefix)]
    if existing:
        if (existing[0].get("assigned_by") != str(user.id)
                or [t["title"] for t in existing] != plan.steps
                or existing[0].get("material") != (str(plan.material) if plan.material else None)):
            raise HTTPException(409, "Этот план уже назначен. Откройте новый план.")
        return {"count": len(existing)}
    titles = {s.casefold() for s in plan.steps}
    if len(titles) != len(plan.steps) or any(t["category"] == "onboarding" and not t["completed"]
                                           and t["title"].casefold() in titles for t in tasks):
        raise HTTPException(409, "Такой шаг уже есть в плане. Проверьте названия.")
    if len(tasks) + len(plan.steps) > 500:
        raise HTTPException(409, "Превышен лимит задач.")
    material = None
    if plan.material:
        if not can_view_hr_preview(user, "documents") or "documents" not in employee_sections(account):
            raise HTTPException(403, "Для отправки материала нужен доступ к документам.")
        from app.api.v1 import corporate
        key = str(plan.material)
        template = await corporate.lookup(db, user, "hr", key)
        if template.status != "template" or any(not f.get("literal") for f in template.meta["fields"]):
            raise HTTPException(422, "Выберите готовый PDF без полей для заполнения.")
        doc, = await corporate.prepare(corporate.Assignment(templates=[key], recipients=[account.id],
                                                          purpose="read", values={}), db, user)
        await corporate.assign(corporate.Batch(ids=[doc["id"]]), db, user)
        material = key
    steps = [dict(id=prefix + str(i), title=title, category="onboarding", assigned_by=str(user.id),
                  material=material, completed=False, completed_at=None, due_date=None)
             for i, title in enumerate(plan.steps)]
    row.data = {**row.data, "tasks": [*tasks, *steps]}
    row.revision += 1
    await db.flush()
    return {"count": len(steps)}


@router.get('/team')
async def team(response: Response, user=Depends(get_current_user), db: AsyncSession = Depends(get_db),
               pending_only: bool = False):
    if not can_read_team(user):
        raise HTTPException(403, 'Нет доступа к данным команды.')
    response.headers['Cache-Control'] = 'private, no-store'
    if pending_only:
        if not can_view_hr_preview(user,'leave'):
            raise HTTPException(403, 'Нет доступа к заявкам.')
        # Navigation badges need no names, attachments, employee profiles or task lists.
        query = select(EmployeePilotState.data['requests']).join(
            User, User.id == EmployeePilotState.user_id
        ).where(User.is_active.is_(True), User.deleted_at.is_(None))
        if not can_use_owner_preview(user):
            query = query.where(User.id != user.id)
        groups = await db.scalars(query)
        count = sum(1 for group in groups for item in (group or [])
                    if not item.get('policy_versions') or can_use_hr_pilot(user)
                    if item.get('status') == 'pending'
                    or (item.get('changes') or [{}])[0].get('status') == 'pending')
        return {'pending_count': count}
    rows = await db.execute(select(User, EmployeePilotState).outerjoin(
        EmployeePilotState, EmployeePilotState.user_id == User.id
    ).where(User.is_active.is_(True), User.deleted_at.is_(None)).order_by(User.name, User.id))
    return team_projection(user, rows)


@router.post('/team/{account_id}')
async def review(account_id: UUID, command: Annotated[RequestReview | ChangeReview | Revoke, Field(discriminator='action')],
                 user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    if not can_view_hr_preview(user, 'leave') or (user.id == account_id and not can_use_owner_preview(user)):
        raise HTTPException(403, 'Нет прав на согласование этой заявки.')
    account = await db.get(User, account_id)
    if not account or account.deleted_at or not account.is_active:
        raise HTTPException(404, 'Сотрудник не найден.')
    await apply_command(db, account_id, command, actor=user.id,
                        leave_preview=can_view_hr_preview(user, 'leave'))
    return Response(status_code=204, headers={'Cache-Control': 'private, no-store'})


@router.get('/assignments')
async def get_assignments(response: Response, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    response.headers['Cache-Control'] = 'private, no-store'
    return await assignments(db, user)


@router.post('/assignments')
async def put_assignment(command: AssignmentCommand, response: Response,
                         user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    await save_assignment(db, user, command)
    return await get_assignments(response, user, db)


@router.get('/assignments/photos')
async def assignment_photos(response: Response, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    from app.services.employee_assignments import require_tasks
    from app.services.employee_directory import colleague_handles
    from app.services.hr_avatars import colleague_photos
    from app.services.page_access import can_assign_tasks
    require_tasks(user)
    response.headers['Cache-Control'] = 'private, no-store'
    accounts = await db.scalars(select(User).options(load_only(
        User.id, User.email, User.name, User.page_access, User.is_active, User.deleted_at
    )).where(User.is_active.is_(True), User.deleted_at.is_(None)))
    eligible = [(u.id, u.email, u.name) for u in accounts if can_assign_tasks(u)]
    contacts = await run_in_threadpool(colleague_handles, eligible)
    contacts.pop(str(user.id), None)
    return await colleague_photos(contacts)


@router.get('/task-images/{image_id}')
async def task_image(image_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    from app.services.task_details import image_bytes
    return Response(await image_bytes(db, user, image_id), media_type='image/webp',
                    headers={'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
                             'Cross-Origin-Resource-Policy': 'same-origin'})


@router.get('/leave-policy')
async def leave_account(response: Response, year:int=Query(ge=2027,le=2200),
                        user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    if 'leave' not in employee_sections(user):
        raise HTTPException(403,'Нет доступа к отпускам.')
    response.headers['Cache-Control']='private, no-store'
    return await leave_policy.profile(db,user,year)


@router.get('/leave-policy/team')
async def leave_team(response: Response,year:int=Query(ge=2027,le=2200),
                     user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    if not can_use_hr_pilot(user) or not can_view_hr_preview(user,'leave'):
        raise HTTPException(403,'Нет доступа к политике отпусков.')
    response.headers['Cache-Control']='private, no-store'
    return await leave_policy.dashboard(db,year)


@router.put('/leave-policy')
async def save_policy(body:leave_policy.Update,user=Depends(get_current_user),db:AsyncSession=Depends(get_db)):
    if not can_use_hr_pilot(user) or not can_view_hr_preview(user,'leave'):
        raise HTTPException(403,'Нет доступа к политике отпусков.')
    return await leave_policy.save(db,user,body)
