"""Private mind maps, separate from employee and HR projections."""
from alembic import op
import sqlalchemy as sa

revision = "0049_personal_board"
down_revision = "0048_interview_reviews"


def upgrade():
    op.create_table(
        "personal_boards",
        sa.Column("owner_id", sa.Uuid(), sa.ForeignKey("users.id"), primary_key=True),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("maps", sa.JSON(), nullable=False),
    )


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM personal_boards)")):
        raise RuntimeError("Archive personal maps before downgrading.")
    op.drop_table("personal_boards")
