"""One pending, expiring Google authorization per recruitment sender."""
from alembic import op
import sqlalchemy as sa

revision = '0031_gmail_connect'
down_revision = '0030_candidate_messages'
branch_labels = depends_on = None


def upgrade():
    op.add_column('hr_mailbox', sa.Column('google_pending', sa.Text()))


def downgrade():
    op.drop_column('hr_mailbox', 'google_pending')
