"""Personal vacancy visibility and consistent derived scores for existing applications."""
from alembic import op
import sqlalchemy as sa

revision = '0036_recruitment_list'
down_revision = '0035_mail_files'
branch_labels = depends_on = None


def upgrade():
    op.create_table('hr_hidden_vacancies',
        sa.Column('user_id', sa.Uuid(), sa.ForeignKey('users.id', ondelete='CASCADE'), primary_key=True),
        sa.Column('vacancy_id', sa.Uuid(), sa.ForeignKey('hr_vacancies.id', ondelete='CASCADE'), primary_key=True))
    from app.services.hr_scoring import qualification_score
    db = op.get_bind()
    rows = db.execute(sa.text("SELECT id, answers, score FROM hr_candidates WHERE answers::text <> '{}'"))
    changes = []
    for ident, answers, previous in rows:
        score = qualification_score(answers or {})['score']
        if score != previous:
            changes.append(dict(ident=ident, score=score, previous=previous))
    if changes:
        db.execute(sa.text("UPDATE hr_candidates SET score=:score WHERE id=:ident AND score IS NOT DISTINCT FROM :previous"), changes)


def downgrade():
    op.drop_table('hr_hidden_vacancies')
