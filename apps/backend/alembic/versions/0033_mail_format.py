"""Optional structured text for outgoing email, templates and personal drafts."""
from alembic import op
import sqlalchemy as sa

revision = '0033_mail_format'
down_revision = '0032_task_images'
branch_labels = depends_on = None

tables = ('hr_mail_templates', 'hr_candidate_messages', 'hr_outgoing')


def upgrade():
    for table in tables:
        op.add_column(table, sa.Column('formatting', sa.JSON(none_as_null=True), nullable=True))


def downgrade():
    for table in tables:
        op.drop_column(table, 'formatting')
