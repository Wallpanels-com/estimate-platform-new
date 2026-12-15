"""One revocable interview per application. Media stays outside the web root."""
from alembic import op
import sqlalchemy as sa

revision = "0024_interviews"
down_revision = "0023_delegation"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "hr_interviews",
        sa.Column("candidate_id", sa.Uuid(), sa.ForeignKey("hr_candidates.id"), primary_key=True),
        sa.Column("questions", sa.JSON(), nullable=False),
        sa.Column("answers", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("invite_nonce", sa.Uuid()),
        sa.Column("invite_until", sa.DateTime(timezone=True)),
        sa.Column("viewer_nonce", sa.Uuid()),
        sa.Column("viewer_until", sa.DateTime(timezone=True)),
    )


def downgrade():
    op.drop_table("hr_interviews")
