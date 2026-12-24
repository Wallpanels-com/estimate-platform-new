"""Re-index SMM scores after recognizing explicit US assignments."""
from alembic import op
import sqlalchemy as sa

revision = '0055_smm_market'
down_revision = '0054_smm_scores'


def upgrade():
    from app.services.hr_match import match_profile

    db = op.get_bind()
    rows = db.execute(sa.text("""
        SELECT c.id, c.answers, c.cv_facts, c.created_at, c.score, v.name, v.rubric
        FROM hr_vacancies v JOIN hr_candidates c ON c.vacancy_id = v.id
        WHERE lower(btrim(v.name)) = 'smm'
        FOR UPDATE OF v, c
    """)).all()
    changed = []
    for row in rows:
        result = match_profile(row.answers, row.rubric, row.cv_facts, row.created_at, vacancy_name=row.name)
        if row.score != result['score']:
            changed.append(dict(id=row.id, score=result['score']))
    if changed:
        db.execute(sa.text('UPDATE hr_candidates SET score=:score WHERE id=:id'), changed)
    print(f'SMM market scores checked: {len(rows)}, changed: {len(changed)}')


def downgrade():
    # Data-only refresh. The previous app version can re-index from the same answers.
    pass
