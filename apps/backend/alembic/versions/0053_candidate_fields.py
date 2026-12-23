"""Keep the intake labels and order that each candidate was entered with."""
import json
from alembic import op
import sqlalchemy as sa

revision = "0053_candidate_fields"
down_revision = "0052_candidate_links"


def upgrade():
    op.add_column("hr_candidates", sa.Column("intake_fields", sa.JSON()))
    standard = [("english", "Английский"), ("us_market", "Рынок США"),
                ("drawings", "Чертежи"), ("skills", "Навыки и инструменты")]
    smm = [standard[0], standard[-1], ("field_pay", "Желаемая зарплата"),
           ("field_format", "Формат работы"), ("field_portfolio", "Портфолио и соцсети")]

    def encode(items):
        return json.dumps([dict(key=k, label=v) for k, v in items], ensure_ascii=False)

    op.get_bind().execute(sa.text(r"""
        UPDATE hr_candidates c SET intake_fields =
          CASE WHEN json_typeof(v.intake_fields) = 'array' THEN v.intake_fields
               WHEN v.name ~* '\msmm\M' THEN CAST(:smm AS json)
               ELSE CAST(:standard AS json) END
        FROM hr_vacancies v WHERE v.id = c.vacancy_id
    """), {"standard": encode(standard), "smm": encode(smm)})


def downgrade():
    op.drop_column("hr_candidates", "intake_fields")
