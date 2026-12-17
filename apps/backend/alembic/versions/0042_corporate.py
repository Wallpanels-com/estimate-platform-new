"""Isolated corporate templates and signing records. Files stay on the private volume."""

import sqlalchemy as sa
from alembic import op

revision = "0042_corporate"
down_revision = "0041_leave_policy"
branch_labels = depends_on = None


def upgrade():
    op.create_table(
        "corporate_documents",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("family", sa.String(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("recipient", sa.Uuid()),
        sa.Column("status", sa.String(), nullable=False),
        sa.Column("unseen", sa.Boolean(), nullable=False),
        sa.Column("meta", sa.JSON(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_corp_recipient", "corporate_documents", ["recipient", "status"])
    op.create_index(
        "uq_corp_version",
        "corporate_documents",
        ["family", "revision"],
        unique=True,
        postgresql_where=sa.text("recipient IS NULL"),
    )
    op.create_index(
        "uq_corp_active",
        "corporate_documents",
        ["recipient", "family"],
        unique=True,
        postgresql_where=sa.text("status IN ('pending','viewed')"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM corporate_documents)")):
        raise RuntimeError(
            "Preserve corporate records. Roll back the application only."
        )
    op.drop_table("corporate_documents")
