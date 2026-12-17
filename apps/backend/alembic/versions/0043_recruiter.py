"""Bind HR pilot access once to the existing managed recruiter account."""

import logging
from hashlib import sha256

import sqlalchemy as sa
from alembic import op

revision = "0043_recruiter"
down_revision = "0042_corporate"
branch_labels = depends_on = None

# Only the existing Studio accounts seeded by 0039 are eligible. Never
# resolve a display name at login or auto-grant permissions on signup.
OPERATOR = "a410b5bf29327087f83e5a424c32316c8da82978be253494f15cb4be2aa76484"
HR = ("hr_workspace", "hr_preview_overview", "hr_preview_recruitment",
      "hr_preview_employees", "hr_preview_leave", "hr_preview_documents", "hr_preview_onboarding")


def seed(db):
    users = sa.table("users", sa.column("id"), sa.column("email"), sa.column("name"),
                     sa.column("is_active"), sa.column("deleted_at"), sa.column("studio_pilot"),
                     sa.column("hr_recruiter"), sa.column("page_access", sa.JSON), sa.column("updated_at"))
    rows = db.execute(sa.select(users).where(
        users.c.is_active.is_(True), users.c.deleted_at.is_(None), users.c.studio_pilot.is_(True)
    ).with_for_update()).all()
    source = [u for u in rows if sha256(u.email.strip().lower().encode()).hexdigest() == OPERATOR]
    target = [u for u in rows if " ".join((u.name or "").lower().split()) == "viktoriia recruiter"]
    if len(source) != 1 or len(target) != 1 or target[0].id == source[0].id:
        logging.getLogger("alembic").warning("Recruiter HR binding skipped: no unique managed match")
        return
    grants = [p for p in HR if p in (source[0].page_access or [])]
    if "hr_workspace" not in grants:
        return
    current = target[0].page_access
    if current is None:
        current = ["estimates", "quick_estimate", "price_book", "users", "trash"]
    db.execute(users.update().where(users.c.id == target[0].id).values(
        hr_recruiter=True, updated_at=sa.func.now(), page_access=list(dict.fromkeys([*current, *grants]))))


def upgrade():
    op.add_column("users", sa.Column("hr_recruiter", sa.Boolean(), nullable=False, server_default=sa.false()))
    seed(op.get_bind())


def downgrade():
    # Preserve independently administered page permissions.
    op.drop_column("users", "hr_recruiter")
