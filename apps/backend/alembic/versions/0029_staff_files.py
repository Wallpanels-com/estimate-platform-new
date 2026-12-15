"""Encrypted private HR documents, separate from Drive and public assets."""
from alembic import op
import sqlalchemy as sa

revision = '0029_staff_files'
down_revision = '0028_task_progress'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('hr_staff_files',
        sa.Column('id', sa.Uuid(), primary_key=True),
        sa.Column('roster_key', sa.String(64), sa.ForeignKey('hr_roster_edits.key'), nullable=False, index=True),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('size', sa.Integer(), nullable=False),
        sa.Column('ciphertext', sa.LargeBinary(), nullable=False),
        sa.Column('created_by', sa.Uuid(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()))


def downgrade():
    op.drop_table('hr_staff_files')
