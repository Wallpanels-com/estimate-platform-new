"""Personal HR dashboard settings. Existing applications and grants stay untouched."""
from alembic import op
import sqlalchemy as sa

revision = "0044_report_cards"
down_revision = "0043_recruiter"


def upgrade():
    op.create_table(
        "hr_report_cards",
        sa.Column("user_id", sa.Uuid(), sa.ForeignKey("users.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("stages", sa.JSON(), nullable=False),
    )


def downgrade():
    op.drop_table("hr_report_cards")
