"""Additive intake, resume and candidate conversation metadata."""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import ARRAY

revision = '0034_recruiting'
down_revision = '0033_mail_format'
branch_labels = depends_on = None


def upgrade():
    op.add_column('hr_candidates', sa.Column('extra_statuses', ARRAY(sa.String(30)), nullable=False, server_default='{}'))
    op.add_column('hr_candidates', sa.Column('channel', sa.String(20), nullable=False, server_default='other'))
    op.execute("""UPDATE hr_candidates SET channel=CASE
        WHEN source='Manual' THEN 'manual'
        WHEN source LIKE '%1sRPk1B9xbNJ4l5b_9kAck3yeYV-lUVCCYiWb2u1WewM%'
          OR source ~* '\\.(xlsx?|csv)$' OR answers::jsonb ? 'ad_id' THEN 'target'
        ELSE 'other' END WHERE source <> ''""")
    op.add_column('hr_mailbox', sa.Column('can_read', sa.Boolean(), nullable=False, server_default='false'))
    op.add_column('hr_outgoing', sa.Column('message_id', sa.Text()))
    op.add_column('hr_outgoing', sa.Column('thread_id', sa.Text()))
    op.create_table('hr_incoming',
        sa.Column('id', sa.String(80), primary_key=True),
        sa.Column('candidate_id', sa.Uuid(), sa.ForeignKey('hr_candidates.id'), nullable=False, index=True),
        sa.Column('sender', sa.String(320), nullable=False),
        sa.Column('subject', sa.Text(), nullable=False),
        sa.Column('body', sa.Text(), nullable=False),
        sa.Column('files', sa.JSON(), nullable=False),
        sa.Column('created_at', sa.DateTime(timezone=True), nullable=False),
        sa.Column('seen', sa.Boolean(), nullable=False, server_default='false'))
    op.add_column('hr_candidate_attachments', sa.Column('resume', sa.Boolean(), nullable=False, server_default='false'))


def downgrade():
    op.drop_column('hr_candidate_attachments', 'resume')
    op.drop_table('hr_incoming')
    for key in ('message_id','thread_id'):
        op.drop_column('hr_outgoing', key)
    op.drop_column('hr_mailbox','can_read')
    op.drop_column('hr_candidates','channel')
    op.drop_column('hr_candidates','extra_statuses')
