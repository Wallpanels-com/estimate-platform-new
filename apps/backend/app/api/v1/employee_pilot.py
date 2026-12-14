"""Owner-only, persisted employee self-service trial."""
from starlette.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.ext.asyncio import AsyncSession
from app.api.deps import get_current_user
from app.core.database import get_db
from app.schemas.employee_pilot import EmployeeCommand
from app.services.employee_directory import directory_entry, with_directory
from app.services.employee_pilot import read_state, apply_command
from app.services.page_access import can_use_employee_pilot

router = APIRouter(prefix='/employee-pilot', tags=['Employee pilot'])


def authorize(user):
    if not can_use_employee_pilot(user):
        raise HTTPException(403, 'Личный пилот сотрудника доступен только владельцу.')


@router.get('')
async def read(response: Response, user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    authorize(user)
    response.headers['Cache-Control'] = 'private, no-store'
    state = await read_state(db, user.id)
    return with_directory(state, await run_in_threadpool(directory_entry, user.id, user.email))


@router.post('/actions')
async def act(command: EmployeeCommand, response: Response,
              user=Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    authorize(user)
    response.headers['Cache-Control'] = 'private, no-store'
    entry = await run_in_threadpool(directory_entry, user.id, user.email)
    # Keep inherited contacts live across source updates. Only save local overrides.
    if command.action == 'profile_update' and entry:
        inherited = {key: '' for key in ('display_name', 'phone', 'location', 'contact_email')
                     if getattr(command, key) == entry[key]}
        command = command.model_copy(update=inherited)
    return with_directory(await apply_command(db, user.id, command), entry)
