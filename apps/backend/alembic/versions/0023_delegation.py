"""Shared tasks, separate from private employee states."""
from alembic import op
import sqlalchemy as sa

revision = '0023_delegation'
down_revision = '0022_employee_pilot'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'employee_assignments',
        sa.Column('id', sa.Uuid(), primary_key=True),
        sa.Column('author_id', sa.Uuid(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('assignee_id', sa.Uuid(), sa.ForeignKey('users.id'), nullable=False),
        sa.Column('revision', sa.Integer(), nullable=False, server_default='1'),
        sa.Column('title', sa.String(200), nullable=False),
        sa.Column('due_date', sa.Date(), nullable=True),
        sa.Column('priority', sa.String(10), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint('author_id <> assignee_id', name='ck_employee_assignments_parties'),
        sa.CheckConstraint("priority in ('urgent','normal','low')", name='ck_employee_assignments_priority'),
    )
    for column in ('author_id', 'assignee_id'):
        op.create_index('ix_employee_assignments_' + column, 'employee_assignments', [column])


def downgrade():
    op.drop_table('employee_assignments')
