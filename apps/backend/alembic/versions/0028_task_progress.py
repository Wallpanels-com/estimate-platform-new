"""Track active delegated work separately from completion."""
from alembic import op
import sqlalchemy as sa

revision = '0028_task_progress'
down_revision = '0027_vacancy_sheet'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('employee_assignments', sa.Column('in_progress', sa.Boolean(), nullable=False,
                                                   server_default=sa.false()))


def downgrade():
    op.drop_column('employee_assignments', 'in_progress')
