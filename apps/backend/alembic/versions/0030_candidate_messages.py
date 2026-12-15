"""Personal outreach drafts and vacancy publication order."""
import uuid

from alembic import op
import sqlalchemy as sa

revision = '0030_candidate_messages'
down_revision = '0029_staff_files'
branch_labels = depends_on = None


def upgrade():
    op.create_table('hr_candidate_messages',
        sa.Column('candidate_id', sa.Uuid(), sa.ForeignKey('hr_candidates.id'), primary_key=True),
        sa.Column('body', sa.Text(), nullable=False),
        sa.Column('template_revision', sa.Integer(), nullable=False),
        sa.Column('revision', sa.Integer(), nullable=False))
    op.add_column('hr_vacancies', sa.Column('listed_at', sa.DateTime(timezone=True)))
    # Publish the current campaign ahead of imported history, without changing creation dates.
    link = 'https://docs.google.com/spreadsheets/d/1sRPk1B9xbNJ4l5b_9kAck3yeYV-lUVCCYiWb2u1WewM/edit#gid=583002132'
    op.execute(sa.text('UPDATE hr_vacancies SET listed_at = CURRENT_TIMESTAMP WHERE id = :vid')
               .bindparams(vid=uuid.uuid5(uuid.NAMESPACE_URL, link)))


def downgrade():
    op.drop_column('hr_vacancies', 'listed_at')
    op.drop_table('hr_candidate_messages')
