"""Remove employee access without cascading deletion into their estimates."""
from alembic import op
import sqlalchemy as sa

revision = '0021_employee_deletion'
down_revision = '0020_client_reports'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('users', sa.Column('deleted_at', sa.DateTime(timezone=True), nullable=True))


def downgrade():
    op.drop_column('users', 'deleted_at')
