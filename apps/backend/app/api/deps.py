from fastapi import Depends, HTTPException, status, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
import uuid
from app.core.database import get_db
from app.core.security import decode_token
from app.models.user import User

bearer = HTTPBearer()


async def get_current_user(
    credentials: HTTPAuthorizationCredentials = Depends(bearer),
    db: AsyncSession = Depends(get_db),
    request: Request = None,
) -> User:
    token = credentials.credentials
    payload = decode_token(token)
    if not payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    from app.core.config import settings
    if settings.PORTAL_AUTH_ENABLED or (settings.PORTAL_EMBED_ENABLED and payload.get('portal_module') in ('hr', 'estimating')):
        from app.services.portal_identity import verify_identity
        user = await verify_identity(db, payload)
        if request is not None:
            from app.services.page_access import authorize_request
            await authorize_request(user, db, request)
        return user
    user_id = payload.get("sub")
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid token payload")
    try:
        user_id = uuid.UUID(user_id)
    except (ValueError, TypeError):
        raise HTTPException(status_code=401, detail="Invalid token payload")
    result = await db.execute(select(User).where(User.id == user_id))
    user = result.scalar_one_or_none()
    if not user or getattr(user, "deleted_at", None) or not user.is_active or payload.get("ver", 0) != user.token_version:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found")
    db.info["actor"] = {"id": user.id, "name": user.name or user.email}
    if request is not None:
        from app.services.page_access import authorize_request
        await authorize_request(user, db, request)
    return user
