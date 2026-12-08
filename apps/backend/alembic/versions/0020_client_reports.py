"""Versioned, private financial report source snapshots (no upstream writes)."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = '0020_client_reports'
down_revision = '0019_line_presentation_name'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table('client_report_snapshots',
        sa.Column('id', sa.String(36), primary_key=True),
        sa.Column('location_id', sa.String(64), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('created_by', sa.String(36), nullable=False),
        sa.Column('source_name', sa.Text(), nullable=False),
        sa.Column('payload', postgresql.JSONB(), nullable=False))
    op.create_index('ix_client_report_snapshots_location_id', 'client_report_snapshots', ['location_id'])
    op.create_index('ix_client_report_snapshots_created_at', 'client_report_snapshots', ['created_at'])


def downgrade():
    op.drop_table('client_report_snapshots')
