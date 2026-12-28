"""Independent maps, explicit collaborators and server-attributed discussions."""
import json
from pathlib import Path
from alembic import op
import sqlalchemy as sa

revision = "0050_board_maps"
down_revision = "0049_personal_board"


def upgrade():
    from app.core.config import settings

    op.create_table(
        "board_maps",
        sa.Column("id", sa.String, primary_key=True),
        sa.Column("owner_id", sa.Uuid, sa.ForeignKey("users.id"), nullable=False, index=True),
        sa.Column("revision", sa.Integer, nullable=False),
        sa.Column("activity", sa.Integer, nullable=False),
        sa.Column("content", sa.JSON, nullable=False),
    )
    op.create_table(
        "board_members",
        sa.Column("map_id", sa.String, sa.ForeignKey("board_maps.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("user_id", sa.Uuid, sa.ForeignKey("users.id"), primary_key=True, index=True),
    )
    op.create_table(
        "board_comments",
        sa.Column("id", sa.Uuid, primary_key=True),
        sa.Column("map_id", sa.String, sa.ForeignKey("board_maps.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("card_id", sa.String, nullable=False),
        sa.Column("author_id", sa.Uuid, sa.ForeignKey("users.id"), nullable=False),
        sa.Column("author", sa.String, nullable=False),
        sa.Column("body", sa.String, nullable=False),
        sa.Column("created", sa.String, nullable=False),
    )
    # Keep the old snapshot for recovery. Block stale replicas from acknowledging
    # writes to that snapshot during the rolling deployment.
    op.execute("LOCK TABLE personal_boards IN SHARE ROW EXCLUSIVE MODE")
    op.execute("""CREATE FUNCTION frozen_personal_boards() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'Board format changed. Reload the page.'; END; $$""")
    op.execute("""CREATE TRIGGER frozen_personal_boards BEFORE INSERT OR UPDATE ON personal_boards
                  FOR EACH STATEMENT EXECUTE FUNCTION frozen_personal_boards()""")
    # Wider cards have room for multi-line notes. Keep the relative geometry of
    # pre-existing trees, including their left/right ordering, at the new size.
    op.execute("""INSERT INTO board_maps (id, owner_id, revision, activity, content)
                  SELECT item->>'id', owner_id, revision, 0,
                     jsonb_set(item::jsonb, '{cards}', COALESCE((
                        SELECT jsonb_agg(card || jsonb_build_object(
                           'x', (card->>'x')::numeric * 1.26,
                           'y', (card->>'y')::numeric * 2.08
                        ) ORDER BY pos)
                        FROM jsonb_array_elements((item->'cards')::jsonb) WITH ORDINALITY AS cards(card, pos)
                     ), '[]'::jsonb))::json
                  FROM personal_boards, LATERAL json_array_elements(maps) AS item""")
    owner = settings.ACCESS_MANAGER_USER_ID or settings.AGENTATION_USER_ID
    if owner:
        seed = json.loads(Path(__file__).with_name("crm_plan.json").read_text(encoding="utf8"))
        seeded = op.get_bind().execute(sa.text("""
            INSERT INTO board_maps (id, owner_id, revision, activity, content)
            SELECT :key, id, 1, 0, CAST(:data AS json) FROM users
            WHERE id = :owner AND is_active AND deleted_at IS NULL
        """), {"key": seed["id"], "owner": owner, "data": json.dumps(seed, ensure_ascii=False)})


        if seeded is not None:
            print(f"Private CRM map created: {seeded.rowcount}, grants: 0")


def downgrade():
    if op.get_bind().scalar(sa.text("SELECT EXISTS (SELECT FROM board_maps)")):
        raise RuntimeError("Archive collaborative maps before downgrading.")
    op.execute("DROP TRIGGER frozen_personal_boards ON personal_boards")
    op.execute("DROP FUNCTION frozen_personal_boards()")
    for name in ("board_comments", "board_members", "board_maps"):
        op.drop_table(name)
