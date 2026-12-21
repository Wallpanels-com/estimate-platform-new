"""One release only. Remove one explicitly identified self-assigned QA envelope."""
from hashlib import sha256
from pathlib import Path

from sqlalchemy import select

from app.api.v1.corporate import file
from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.models.corporate import Document
from app.models.user import User


def fingerprint(value):
    return sha256(value.encode()).hexdigest()


async def retire():
    async with AsyncSessionLocal.begin() as db:
        rows = list(await db.scalars(select(Document).where(
            Document.family == 'Offer', Document.status == 'signed',
            Document.revision == 1,
            Document.meta['signedAt'].as_string().startswith('2026-12-21T14:30:57'),
        ).with_for_update()))
        matches = [r for r in rows if fingerprint(r.meta['files']['signed']['sha']) ==
                   'a32848b562d54a6d663c28c0de6e8d740a80717631f3ace736dbc19d6bb0435a']
        if len(matches) != 1:
            return 'no unique fixture'
        row, = matches
        user = await db.get(User, row.recipient)
        if not user or fingerprint(user.email.lower()) != '53ace7b91a7158ea65bd521277bb7a01aa7b6ac7632908579c9e27f40263f155':
            return 'recipient mismatch'
        if not all(any(e['action'] == action and e['account'] == str(row.recipient)
                       for e in row.meta['history']) for action in ('prepare','assign','sign')):
            return 'actor mismatch'
        file(row, 'signed')
        file(row)
        key = row.id
        tokens = {row.meta['files'][kind]['sha'] for kind in ('signed','original')}
        await db.delete(row)
    async with AsyncSessionLocal.begin() as db:
        if await db.get(Document, key) is not None:
            return 'verification failed'
        for files in await db.scalars(select(Document.meta['files'])):
            tokens.difference_update(ref['sha'] for ref in files.values())
        for token in tokens:
            (Path(settings.STORAGE_PATH) / 'corporate' / token).unlink()
    return f'verified removed one envelope; {len(tokens)} unshared copies removed'
