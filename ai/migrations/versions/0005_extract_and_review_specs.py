"""extract and review specs

Revision ID: 0005
Revises: 0004
Create Date: 2026-12-22 15:30:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = '0005'
down_revision: Union[str, Sequence[str], None] = '0004'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ACTIVE = sa.text("status IN ('queued', 'running')")


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('documents', sa.Column('extracted_specs', postgresql.JSONB(none_as_null=True), nullable=True))
    op.add_column('documents', sa.Column('specs_reviewed_by', sa.Text(), nullable=True))

    op.add_column('items', sa.Column('specs_document_id', sa.BigInteger(), nullable=True))
    op.create_foreign_key('fk_items_specs_document_id_documents', 'items', 'documents', ['specs_document_id'], ['id'], use_alter=True)
    op.drop_constraint(op.f('ck_items_verified_specs_exist'), 'items', type_='check')
    op.create_check_constraint(op.f('ck_items_specs_are_verified'), 'items', 'num_nulls(specs, specs_verified_by, specs_document_id) IN (0, 3)')

    op.add_column('ingestion_jobs', sa.Column('kind', sa.String(length=32), server_default='ingest', nullable=False))
    op.create_check_constraint(op.f('ck_ingestion_jobs_kind'), 'ingestion_jobs', "kind IN ('ingest', 'specs')")
    op.drop_index('uq_ingestion_jobs_document_id_active', table_name='ingestion_jobs', postgresql_where=ACTIVE)
    op.create_index('uq_ingestion_jobs_document_id_active', 'ingestion_jobs', ['document_id', 'kind'], unique=True, postgresql_where=ACTIVE)

    # Manuals that were published before this existed.
    op.execute("INSERT INTO ingestion_jobs (document_id, kind) SELECT id, 'specs' FROM documents WHERE status = 'published'")


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM ingestion_jobs WHERE kind = 'specs'")
    op.drop_index('uq_ingestion_jobs_document_id_active', table_name='ingestion_jobs', postgresql_where=ACTIVE)
    op.create_index('uq_ingestion_jobs_document_id_active', 'ingestion_jobs', ['document_id'], unique=True, postgresql_where=ACTIVE)
    op.drop_constraint(op.f('ck_ingestion_jobs_kind'), 'ingestion_jobs', type_='check')
    op.drop_column('ingestion_jobs', 'kind')

    op.drop_constraint(op.f('ck_items_specs_are_verified'), 'items', type_='check')
    op.create_check_constraint(op.f('ck_items_verified_specs_exist'), 'items', 'specs_verified_by IS NULL OR specs IS NOT NULL')
    op.drop_constraint('fk_items_specs_document_id_documents', 'items', type_='foreignkey')
    op.drop_column('items', 'specs_document_id')

    op.drop_column('documents', 'specs_reviewed_by')
    op.drop_column('documents', 'extracted_specs')
