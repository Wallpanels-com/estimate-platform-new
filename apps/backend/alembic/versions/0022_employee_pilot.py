"""Add isolated, owner-only employee self-service pilot state."""
from alembic import op
import sqlalchemy as sa

revision = '0022_employee_pilot'
down_revision = '0021_employee_deletion'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'employee_pilot_states',
        sa.Column('user_id', sa.Uuid(), sa.ForeignKey('users.id'), primary_key=True),
        sa.Column('revision', sa.Integer(), nullable=False, server_default='0'),
        sa.Column('data', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint('revision >= 0', name='ck_employee_pilot_revision'),
    )


def downgrade():
    op.drop_table('employee_pilot_states')
