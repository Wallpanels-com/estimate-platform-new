"""Shared recruitment folders, independent of vacancies and personal visibility."""
from alembic import op
import sqlalchemy as sa

revision = "0046_vacancy_folders"
down_revision = "0045_interview_link"


def upgrade():
    op.create_table(
        "hr_vacancy_layout",
        sa.Column("id", sa.Integer(), primary_key=True, autoincrement=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("folders", sa.JSON(), nullable=False),
        sa.Column("root", sa.JSON(), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM hr_vacancy_layout)")):
        raise RuntimeError("Export the shared vacancy layout before downgrading.")
    op.drop_table("hr_vacancy_layout")
