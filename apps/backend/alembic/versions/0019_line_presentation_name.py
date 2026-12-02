"""Optional client-facing line title; original scope and pricing stay intact."""
from alembic import op
import sqlalchemy as sa

revision = '0019_line_presentation_name'
down_revision = '0018_shared_crm_preestimates'
branch_labels = None
depends_on = None


def upgrade():
    op.add_column('line_items', sa.Column('presentation_name', sa.String(500), nullable=True))


def downgrade():
    op.drop_column('line_items', 'presentation_name')
