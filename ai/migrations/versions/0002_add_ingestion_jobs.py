"""add ingestion jobs

Revision ID: 0002
Revises: 0001
Create Date: 2026-12-21 22:54:25.233252

"""
from typing import Sequence, Union

from alembic import op
import pgvector.sqlalchemy
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0002'
down_revision: Union[str, Sequence[str], None] = '0001'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('ingestion_jobs',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('document_id', sa.BigInteger(), nullable=False),
    sa.Column('status', sa.Enum('queued', 'running', 'succeeded', 'failed', name='status', native_enum=False, create_constraint=True, length=32), server_default='queued', nullable=False),
    sa.Column('attempts', sa.Integer(), server_default=sa.text('0'), nullable=False),
    sa.Column('run_after', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('locked_until', sa.DateTime(timezone=True), nullable=True),
    sa.Column('error', sa.Text(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("status <> 'running' OR locked_until IS NOT NULL", name=op.f('ck_ingestion_jobs_running_has_lease')),
    sa.ForeignKeyConstraint(['document_id'], ['documents.id'], name=op.f('fk_ingestion_jobs_document_id_documents'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_ingestion_jobs'))
    )
    op.create_index(op.f('ix_ingestion_jobs_document_id'), 'ingestion_jobs', ['document_id'], unique=False)
    op.create_index('uq_ingestion_jobs_document_id_active', 'ingestion_jobs', ['document_id'], unique=True, postgresql_where=sa.text("status IN ('queued', 'running')"))
    # No default: nothing wrote chunks before this migration.
    op.add_column('chunks', sa.Column('position', sa.Integer(), nullable=False))
    op.drop_index(op.f('ix_chunks_document_id'), table_name='chunks')
    op.create_unique_constraint('uq_chunks_document_id_position', 'chunks', ['document_id', 'position'])


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint('uq_chunks_document_id_position', 'chunks', type_='unique')
    op.create_index(op.f('ix_chunks_document_id'), 'chunks', ['document_id'], unique=False)
    op.drop_column('chunks', 'position')
    op.drop_index('uq_ingestion_jobs_document_id_active', table_name='ingestion_jobs', postgresql_where=sa.text("status IN ('queued', 'running')"))
    op.drop_index(op.f('ix_ingestion_jobs_document_id'), table_name='ingestion_jobs')
    op.drop_table('ingestion_jobs')
