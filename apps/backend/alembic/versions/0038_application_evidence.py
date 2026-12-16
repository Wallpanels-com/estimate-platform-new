"""Rebuild the derived score for all applications, including hidden and archived ones."""
import json

import sqlalchemy as sa
from alembic import op

revision = '0038_application_evidence'
down_revision = '0037_job_scoring'
branch_labels = depends_on = None


def upgrade():
    from app.services.hr_match import INTERIOR_ROLES, ORIGINAL_INTERIOR_ROLES, match_profile
    from app.services.recruitment import VACANCY

    db = op.get_bind()
    # Continue to serve reads. No concurrent import or edit can be lost while
    # the materialized sort/filter value is being rebuilt.
    db.execute(sa.text('LOCK TABLE hr_vacancies, hr_candidates IN SHARE ROW EXCLUSIVE MODE'))
    rules = dict(db.execute(sa.text('SELECT id, rubric FROM hr_vacancies')).tuples().all())
    interior = rules.get(VACANCY)
    if interior and interior.get('roles') == ORIGINAL_INTERIOR_ROLES:
        interior['roles'] = INTERIOR_ROLES
        db.execute(sa.text('UPDATE hr_vacancies SET rubric=CAST(:value AS json) WHERE id=:id'),
                   dict(value=json.dumps(interior), id=VACANCY))
    rows = db.execute(sa.text('SELECT id,vacancy_id,answers,cv_facts,created_at,score FROM hr_candidates'))
    updates = []
    total = 0
    for row in rows:
        total += 1
        score = match_profile(row.answers, rules.get(row.vacancy_id), row.cv_facts, row.created_at)['score']
        if score != row.score:
            updates.append({'id':str(row.id),'score':score})
    if updates:
        result = db.execute(sa.text("""
            UPDATE hr_candidates AS c SET score=u.score
              FROM jsonb_to_recordset(CAST(:batch AS jsonb)) AS u(id uuid, score integer)
             WHERE c.id=u.id
        """),dict(batch=json.dumps(updates)))
        if result.rowcount != len(updates):
            raise RuntimeError('Incomplete recruitment score update')
    print(f'Application scores checked: {total}, changed: {len(updates)}')


def downgrade():
    # No schema, original submissions or manual edits are removed by this migration.
    pass
