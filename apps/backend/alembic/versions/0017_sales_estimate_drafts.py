"""Private AI pre-estimate receipts; no changes to existing estimates."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

revision = '0017_sales_estimate_drafts'
down_revision = '0016_sales_control'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('sales_estimate_drafts',
        sa.Column('location_id', sa.String(64), primary_key=True),
        sa.Column('fingerprint', sa.String(64), primary_key=True),
        sa.Column('source_kind', sa.String(32), nullable=False),
        sa.Column('source_id', sa.String(128), nullable=False),
        sa.Column('contact_id', sa.String(64)),
        sa.Column('client_name', sa.String(300)),
        sa.Column('source_text', sa.Text(), nullable=False),
        sa.Column('status', sa.String(32), nullable=False),
        sa.Column('estimate_id', sa.String(36)),
        sa.Column('payload', JSONB(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('updated_at', sa.DateTime(timezone=True), nullable=False))
    op.create_index('ix_sales_estimate_drafts_contact_id', 'sales_estimate_drafts', ['contact_id'])
    op.create_index('ix_sales_estimate_drafts_created_at', 'sales_estimate_drafts', ['created_at'])


def downgrade():
    op.drop_table('sales_estimate_drafts')
