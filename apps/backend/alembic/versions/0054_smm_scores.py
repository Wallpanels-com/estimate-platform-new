"""Refresh only derived SMM sorting scores. No answers, stages or files change."""
import sqlalchemy as sa
from alembic import op

revision = "0054_smm_scores"
down_revision = "0053_candidate_fields"


def _refresh(use_smm):
    from app.services.hr_match import match_profile

    db = op.get_bind()
    jobs = db.execute(sa.text(
        "SELECT id, name, rubric FROM hr_vacancies WHERE lower(btrim(name))='smm' FOR UPDATE"
    )).all()
    for job in jobs:
        rows = db.execute(sa.text(
            "SELECT id, answers, cv_facts, created_at, score FROM hr_candidates "
            "WHERE vacancy_id=:job FOR UPDATE"), {"job": job.id})
        updates = []
        total = 0
        for row in rows:
            total += 1
            score = match_profile(row.answers, job.rubric, row.cv_facts, row.created_at,
                                  vacancy_name=job.name if use_smm else "")["score"]
            if score != row.score:
                updates.append({"id": row.id, "score": score})
        if updates:
            db.execute(sa.text("UPDATE hr_candidates SET score=:score WHERE id=:id"), updates)
        print(f"SMM scores checked: {total}, changed: {len(updates)}")


def upgrade():
    _refresh(True)


def downgrade():
    _refresh(False)
