"""Keep issued interviews immutable while the library evolves."""
import sqlalchemy as sa
from alembic import op

revision = "0040_video_interviews"
down_revision = "0039_estimate_access"
branch_labels = depends_on = None
dates = ("invited_at", "sent_at", "opened_at", "started_at", "completed_at", "reviewed_at")


def upgrade():
    op.create_table(
        "hr_video_templates",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("vacancy_id", sa.Uuid(), sa.ForeignKey("hr_vacancies.id"), nullable=False),
        sa.Column("details", sa.JSON(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_table(
        "hr_video_clips",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("candidate_id", sa.Uuid()),
        sa.Column("prompt", sa.String(), nullable=False),
        sa.Column("mime", sa.String(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("lease", sa.Uuid()),
        sa.Column("available", sa.DateTime(timezone=True), index=True),
        sa.Column("attempts", sa.Integer(), nullable=False),
        sa.Column("transcript", sa.JSON()),
        sa.Column("summary", sa.JSON()),
    )
    op.add_column("hr_interviews", sa.Column("template_id", sa.Uuid()))
    op.add_column("hr_interviews", sa.Column("invitation", sa.JSON()))
    for key in dates:
        op.add_column("hr_interviews", sa.Column(key, sa.DateTime(timezone=True)))


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM hr_video_templates UNION ALL SELECT FROM hr_video_clips UNION ALL SELECT FROM hr_interviews WHERE invited_at IS NOT NULL)")):
        raise RuntimeError("Retain pilot records. Roll back the application only.")
    for key in (*dates, "invitation", "template_id"):
        op.drop_column("hr_interviews", key)
    op.drop_table("hr_video_clips")
    op.drop_table("hr_video_templates")
