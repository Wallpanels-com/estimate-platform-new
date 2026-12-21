"""Track manual job-board totals without generating candidate records."""
from alembic import op
import sqlalchemy as sa

revision = "0047_resume_reviews"
down_revision = "0046_vacancy_folders"


def upgrade():
    op.create_table(
        "hr_resume_reviews",
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("vacancy_id", sa.Uuid(), sa.ForeignKey("hr_vacancies.id"), primary_key=True),
        sa.Column("author_id", sa.Uuid(), primary_key=True),
        sa.Column("source_key", sa.String(160), primary_key=True),
        sa.Column("source", sa.String(60), nullable=False),
        sa.Column("author_name", sa.String(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.CheckConstraint("quantity BETWEEN 0 AND 100000", name="ck_hr_reviews_quantity"),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM hr_resume_reviews)")):
        raise RuntimeError("Archive the job-board activity before downgrading.")
    op.drop_table("hr_resume_reviews")
