"""Release verified CRM-generated drafts to the ordinary estimate register.

Owner test-form fixtures and unrelated private previews remain private.
"""
from alembic import op

revision = '0018_shared_crm_preestimates'
down_revision = '0017_sales_estimate_drafts'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("""
        UPDATE estimates e
        SET pdf_layout = (e.pdf_layout::jsonb - 'private_preview_owner')::json
        FROM sales_estimate_drafts d
        WHERE d.estimate_id = e.id::text
          AND d.source_kind IN ('notes', 'messages')
          AND d.status = 'ready'
          AND e.pdf_layout->'sales_note_import'->>'fingerprint' = d.fingerprint
          AND e.pdf_layout->'sales_note_import'->>'source_id' = d.source_id
          AND e.pdf_layout->'sales_note_import'->>'source_kind' = d.source_kind
          AND e.pdf_layout->>'private_preview_owner' = e.user_id::text
    """)


def downgrade():
    # Access release is intentional; reverting code must not silently hide shared work.
    pass
