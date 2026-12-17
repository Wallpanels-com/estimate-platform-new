"""Append-only remote team policy revisions. No changes to employee records."""

import sqlalchemy as sa
from alembic import op

revision = "0041_leave_policy"
down_revision = "0040_video_interviews"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "leave_policy_versions",
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("scope", sa.String(36), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("data", sa.JSON(), nullable=False),
        sa.Column("reason", sa.String(500), nullable=False),
        sa.Column("author", sa.String(36), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.PrimaryKeyConstraint("year", "scope", "version"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM leave_policy_versions)")):
        raise RuntimeError("Retain pilot records. Roll back the application only.")
    op.drop_table("leave_policy_versions")
