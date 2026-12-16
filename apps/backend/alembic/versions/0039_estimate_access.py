"""Bind the first Studio cohort and estimate permissions once to existing accounts."""
from hashlib import sha256

import sqlalchemy as sa
from alembic import op

revision = '0039_estimate_access'
down_revision = '0038_application_evidence'
branch_labels = depends_on = None

# Fingerprints of the verified managed logins at rollout. Renames and future
# registrations never participate in this lookup after migration.
# Values: (estimate filter position, view only, Studio pilot).
COHORT = {
    '7d1a8f55684b769ec12a64821de37e760019444500eb4340d76f4306c0aaaac7': (1, False, False),
    'e4ee06d13f52021bfbfc793ebce404608a0efd7786e1accad9d113d099fbab48': (2, False, False),
    'ab06a80b879df44fc667fc30c4128d0917febc525c5eb912e0cf4c59006732a8': (3, False, False),
    'd8d6330659fdf807efad8f5798d188410e68aa023cf6956adda03edfce5bdb8c': (4, False, False),
    '56255fcce2368ce57083a2b19c03964a82d55bec39a606b7b2d5121101c0e226': (5, False, False),
    'ab3b407c297f3df22bc2211c8576b69a51b9ba7e159ba74d79cf4c31fccc398a': (None, True, True),
    'b47bee4add2a31163d00c4c69b12ac0e51ed3c7efce41fed98038cb138a9e321': (None, True, False),
    '92f5dde095fcd52bec88280fd5b0616d1f4eedf2e4fcd76d0e8f73b9cb024528': (None, True, False),
    'c9e7eb45115ece7e0c322b6c7acdb877ae79796c1fc05e5321ecdcc045f82d01': (None, False, True),
    'a410b5bf29327087f83e5a424c32316c8da82978be253494f15cb4be2aa76484': (None, False, True),
    '237f1e1959593c1dbf44bebbb69ae1b9b67dbd26d03d753571f7f67c75a340e3': (None, False, True),
}


def upgrade():
    op.add_column('users', sa.Column('estimate_mode', sa.String(6)))
    op.add_column('users', sa.Column('estimate_slot', sa.Integer()))
    op.add_column('users', sa.Column('studio_pilot', sa.Boolean(), nullable=False, server_default=sa.false()))
    seed(op.get_bind())


def seed(db):
    users = sa.table('users', sa.column('id'), sa.column('email'), sa.column('is_active'),
                     sa.column('deleted_at'), sa.column('page_access', sa.JSON),
                     sa.column('estimate_mode'), sa.column('estimate_slot'),
                     sa.column('studio_pilot'), sa.column('updated_at'))
    rows = db.execute(sa.select(users.c.id, users.c.email, users.c.page_access)
                      .where(users.c.is_active.is_(True), users.c.deleted_at.is_(None))).all()
    for uid, login, pages in rows:
        key = sha256(login.strip().lower().encode()).hexdigest()
        if key not in COHORT:
            continue
        slot, viewer, studio = COHORT[key]
        values = {'studio_pilot': studio, 'updated_at': sa.func.now()}
        if (viewer or slot) and (pages is None or 'estimates' in pages):
            values.update(estimate_mode='view' if viewer else 'create', estimate_slot=slot)
        db.execute(users.update().where(users.c.id == uid).values(**values))


def downgrade():
    for column in ('studio_pilot', 'estimate_slot', 'estimate_mode'):
        op.drop_column('users', column)
