"""Record outbound attachment names and sizes, never duplicate attachment bytes."""
from alembic import op
import sqlalchemy as sa

revision = '0035_mail_files'
down_revision = '0034_recruiting'
branch_labels = depends_on = None


def upgrade():
    op.add_column('hr_outgoing',sa.Column('attachments',sa.JSON(),nullable=True))


def downgrade():
    op.drop_column('hr_outgoing','attachments')
