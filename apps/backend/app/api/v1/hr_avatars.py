"""Private employee thumbnails. Only roster row numbers are accepted."""
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from app.api.deps import get_current_user
from app.api.v1.hr_preview import snapshot_path
from app.services.hr_avatars import photos
from app.services.page_access import can_view_hr_preview

router = APIRouter(prefix='/hr-avatars', tags=['HR preview'])


@router.get('')
async def employee_photos(response: Response,
                          rows: str = Query(pattern=r'^[1-9][0-9]{0,5}(,[1-9][0-9]{0,5}){0,7}$'),
                          user=Depends(get_current_user)):
    if not can_view_hr_preview(user, 'employees'):
        raise HTTPException(403, 'Employee photos are private.')
    response.headers['Cache-Control'] = 'private, no-store'
    return await photos(snapshot_path(), {int(value) for value in rows.split(',')})
