"""One expiring, revocable review link per candidate."""
from alembic import op
import sqlalchemy as sa

revision = "0052_candidate_links"
down_revision = "0051_intake_fields"


def upgrade():
    op.create_table(
        "hr_candidate_links",
        sa.Column("candidate_id", sa.Uuid(), sa.ForeignKey("hr_candidates.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("key", sa.Uuid(), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("resume_id", sa.Uuid(), nullable=True),
    )


def downgrade():
    op.drop_table("hr_candidate_links")
