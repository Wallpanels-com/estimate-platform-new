"""Keep recruiter-confirmed facts separate from applications and resume indexes."""
from alembic import op
import sqlalchemy as sa

revision = "0056_hr_score_facts"
down_revision = "0055_smm_market"


def upgrade():
    op.add_column("hr_candidates", sa.Column("score_overrides", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("hr_candidates", "score_overrides")
