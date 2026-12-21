"""Track viewing of completed interviews separately for each recruiter."""

from alembic import op
import sqlalchemy as sa

revision = "0048_interview_reviews"
down_revision = "0047_resume_reviews"


def upgrade():
    op.create_table(
        "hr_interview_reviews",
        sa.Column("candidate_id", sa.Uuid(), sa.ForeignKey(
            "hr_interviews.candidate_id", ondelete="CASCADE"), primary_key=True),
        sa.Column("reviewer_id", sa.Uuid(), primary_key=True),
        sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM hr_interview_reviews)")):
        raise RuntimeError("Archive individual interview read receipts before downgrading.")
    op.drop_table("hr_interview_reviews")
