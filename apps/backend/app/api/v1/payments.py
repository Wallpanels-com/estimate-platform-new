"""Authenticated, read-only access to the live Payments sheet."""
from fastapi import APIRouter, Depends, HTTPException, Response
from app.api.deps import get_current_user
from app.services.payments import feed

router = APIRouter(prefix='/payments', tags=['Payments'], dependencies=[Depends(get_current_user)])


@router.get('')
async def payments(response: Response):
    response.headers['Cache-Control'] = 'no-store'
    try:
        return await feed.get()
    except ValueError as exc:
        raise HTTPException(503, str(exc)) from None
