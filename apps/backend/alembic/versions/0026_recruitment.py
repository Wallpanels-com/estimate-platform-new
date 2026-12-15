"""Recruitment inbox and one-time source register."""
from alembic import op
import sqlalchemy as sa

revision = '0026_recruitment'
down_revision = '0025_staff_ops'
branch_labels = depends_on = None


def upgrade():
    op.create_table('hr_recruitment_seed',sa.Column('done',sa.Boolean(),primary_key=True))
    op.create_table('hr_mailbox',sa.Column('sender',sa.String(100),primary_key=True),
                    sa.Column('credential',sa.Text(),nullable=False))
    op.create_table('hr_mail_templates',
                    sa.Column('vacancy_id',sa.Uuid(),sa.ForeignKey('hr_vacancies.id'),primary_key=True),
                    sa.Column('subject',sa.Text(),nullable=False), sa.Column('body',sa.Text(),nullable=False),
                    sa.Column('revision',sa.Integer(),nullable=False))
    op.create_table('hr_outgoing',
                    sa.Column('id',sa.Uuid(),primary_key=True),
                    sa.Column('candidate_id',sa.Uuid(),sa.ForeignKey('hr_candidates.id'),nullable=False,index=True),
                    sa.Column('digest',sa.String(64),nullable=False,unique=True),
                    sa.Column('recipient',sa.Text(),nullable=False),
                    sa.Column('subject',sa.Text(),nullable=False), sa.Column('body',sa.Text(),nullable=False),
                    sa.Column('actor',sa.Text(),nullable=False),sa.Column('state',sa.String(20),nullable=False),
                    sa.Column('created_at',sa.DateTime(timezone=True),server_default=sa.func.now(),nullable=False))


def downgrade():
    for table in ('hr_outgoing','hr_mail_templates','hr_mailbox','hr_recruitment_seed'):
        op.drop_table(table)
