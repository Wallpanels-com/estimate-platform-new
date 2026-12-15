"""Rich task details and private image payloads loaded only on demand."""
from alembic import op
import sqlalchemy as sa

revision = '0032_task_images'
down_revision = '0031_gmail_connect'
branch_labels = depends_on = None


def upgrade():
    op.add_column('employee_assignments', sa.Column('details', sa.JSON()))
    op.create_table('employee_task_images',
        sa.Column('id', sa.Uuid(), primary_key=True),
        sa.Column('author_id', sa.Uuid(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
        sa.Column('task_id', sa.Uuid(), nullable=False),
        sa.Column('shared', sa.Boolean(), nullable=False),
        sa.Column('body', sa.LargeBinary(), nullable=False))
    op.create_index('ix_employee_task_images_task_id', 'employee_task_images', ['task_id'])


def downgrade():
    op.drop_table('employee_task_images')
    op.drop_column('employee_assignments', 'details')
