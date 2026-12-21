"""Index invitation fingerprints without storing the public link."""
from alembic import op
import sqlalchemy as sa

revision = "0045_interview_link"
down_revision = "0044_report_cards"
branch_labels = depends_on = None
depends_on = None


def upgrade():
    op.add_column("hr_interviews", sa.Column("invite_fingerprint", sa.String(64), nullable=True))
    op.create_index("ix_hr_invite_fingerprint", "hr_interviews", ["invite_fingerprint"],
                    unique=True, postgresql_where=sa.text("invite_fingerprint IS NOT NULL"))


def downgrade():
    op.drop_index("ix_hr_invite_fingerprint", table_name="hr_interviews")
    op.drop_column("hr_interviews", "invite_fingerprint")
