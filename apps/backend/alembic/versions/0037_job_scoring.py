"""Per-job criteria and extracted CV evidence. Only derived scores are recalculated."""
import json

import sqlalchemy as sa
from alembic import op

revision = '0037_job_scoring'
down_revision = '0036_recruitment_list'
branch_labels = depends_on = None


def recalculate(db, compute):
    rows = db.execute(sa.text("SELECT id, vacancy_id, answers, created_at, score FROM hr_candidates"))
    changes = []
    for row in rows:
        score = compute(row)['score']
        if score != row.score:
            changes.append(dict(ident=row.id, score=score))
    if changes:
        db.execute(sa.text("UPDATE hr_candidates SET score=:score WHERE id=:ident"), changes)


def upgrade():
    from app.services.hr_match import DEFAULT, INTERIOR_ROLES, match_profile
    from app.services.recruitment import VACANCY
    op.add_column('hr_vacancies', sa.Column('rubric', sa.JSON(), nullable=True))
    op.add_column('hr_candidates', sa.Column('cv_facts', sa.JSON(), nullable=True))
    db = op.get_bind()
    interior = DEFAULT | {'roles': INTERIOR_ROLES}
    db.execute(sa.text('UPDATE hr_vacancies SET rubric=CAST(:rules AS json) WHERE id=:vid'),
               dict(rules=json.dumps(interior), vid=VACANCY))
    recalculate(db, lambda row: match_profile(row.answers, interior if row.vacancy_id == VACANCY else DEFAULT,
                                             as_of=row.created_at))


def downgrade():
    from app.services.hr_scoring import qualification_score
    recalculate(op.get_bind(), lambda row: qualification_score(row.answers or {}))
    op.drop_column('hr_candidates','cv_facts')
    op.drop_column('hr_vacancies','rubric')
