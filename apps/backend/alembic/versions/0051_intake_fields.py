"""Shared application fields and a unique Work.ua vacancy binding."""
from alembic import op
import sqlalchemy as sa

revision = "0051_intake_fields"
down_revision = "0050_board_maps"


def upgrade():
    op.add_column("hr_vacancies", sa.Column("intake_fields", sa.JSON()))
    op.add_column("hr_vacancies", sa.Column("work_job_id", sa.String(20)))
    op.create_unique_constraint("uq_hr_work_job", "hr_vacancies", ["work_job_id"])


def downgrade():
    op.drop_constraint("uq_hr_work_job", "hr_vacancies", type_="unique")
    op.drop_column("hr_vacancies", "work_job_id")
    op.drop_column("hr_vacancies", "intake_fields")
