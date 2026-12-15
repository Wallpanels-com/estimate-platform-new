"""Local HR edits and hires, separate from Google, legacy HR and login accounts."""
from alembic import op
import sqlalchemy as sa

revision = '0025_staff_ops'
down_revision = '0024_interviews'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'hr_roster_edits',
        sa.Column('key', sa.String(64), primary_key=True),
        sa.Column('office', sa.String(12), nullable=False),
        sa.Column('candidate_id', sa.Uuid(), sa.ForeignKey('hr_candidates.id'), unique=True),
        sa.Column('baseline', sa.JSON(), nullable=False),
        sa.Column('changes', sa.JSON(), nullable=False),
        sa.Column('archived', sa.Boolean(), nullable=False),
        sa.Column('version', sa.Integer(), nullable=False),
        sa.Column('updated_by', sa.Uuid(), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("office IN ('main','miami')", name='ck_roster_office'),
    )


def downgrade():
    op.drop_table('hr_roster_edits')
