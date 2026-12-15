"""A read-only Google worksheet belongs to a single recruitment vacancy."""
import uuid
import sqlalchemy as sa
from alembic import op

revision = '0027_vacancy_sheet'
down_revision = '0026_recruitment'
branch_labels = depends_on = None


def upgrade():
    op.add_column('hr_vacancies', sa.Column('sheet_url', sa.String(240)))
    op.add_column('hr_vacancies', sa.Column('sheet_mapping', sa.JSON()))
    op.create_unique_constraint('uq_hr_vacancy_sheet', 'hr_vacancies', ['sheet_url'])
    link = 'https://docs.google.com/spreadsheets/d/1sRPk1B9xbNJ4l5b_9kAck3yeYV-lUVCCYiWb2u1WewM/edit#gid=583002132'
    op.execute(sa.text('UPDATE hr_vacancies SET sheet_url = :url WHERE id = :vid')
               .bindparams(url=link, vid=uuid.uuid5(uuid.NAMESPACE_URL, link)))


def downgrade():
    op.drop_constraint('uq_hr_vacancy_sheet', 'hr_vacancies', type_='unique')
    op.drop_column('hr_vacancies','sheet_mapping')
    op.drop_column('hr_vacancies','sheet_url')
