"""create core tables

Revision ID: 0001
Revises: 
Create Date: 2026-12-21 22:36:42.227996

"""
from typing import Sequence, Union

from alembic import op
import pgvector.sqlalchemy
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0001'
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # docker/postgres/init.sql only covers the local database.
    op.execute("CREATE EXTENSION IF NOT EXISTS vector")
    op.create_table('items',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('maker', sa.Text(), nullable=False),
    sa.Column('name', sa.Text(), nullable=False),
    sa.Column('kind', sa.Enum('synth', 'module', 'other', name='kind', native_enum=False, create_constraint=True, length=32), nullable=False),
    sa.Column('aliases', postgresql.ARRAY(sa.Text()), server_default=sa.text("'{}'"), nullable=False),
    sa.Column('specs', postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=True),
    sa.Column('specs_verified_by', sa.Text(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('specs_verified_by IS NULL OR specs IS NOT NULL', name=op.f('ck_items_verified_specs_exist')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_items'))
    )
    op.create_index('ix_items_aliases', 'items', ['aliases'], unique=False, postgresql_using='gin')
    op.create_index('uq_items_maker_name', 'items', [sa.literal_column('lower(maker)'), sa.literal_column('lower(name)')], unique=True)
    op.create_table('requests',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('maker', sa.Text(), nullable=False),
    sa.Column('name', sa.Text(), nullable=False),
    sa.Column('status', sa.Enum('open', 'accepted', 'fulfilled', 'declined', 'duplicate', name='status', native_enum=False, create_constraint=True, length=32), server_default='open', nullable=False),
    sa.Column('merged_into', sa.BigInteger(), nullable=True),
    sa.Column('requested_by', sa.Text(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("(status = 'duplicate') = (merged_into IS NOT NULL)", name=op.f('ck_requests_duplicate_is_merged')),
    sa.CheckConstraint('merged_into <> id', name=op.f('ck_requests_not_merged_into_itself')),
    sa.ForeignKeyConstraint(['merged_into'], ['requests.id'], name=op.f('fk_requests_merged_into_requests')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_requests'))
    )
    op.create_index(op.f('ix_requests_merged_into'), 'requests', ['merged_into'], unique=False)
    op.create_index(op.f('ix_requests_requested_by'), 'requests', ['requested_by'], unique=False)
    op.create_index(op.f('ix_requests_status'), 'requests', ['status'], unique=False)
    op.create_table('request_votes',
    sa.Column('request_id', sa.BigInteger(), nullable=False),
    sa.Column('user_id', sa.Text(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['request_id'], ['requests.id'], name=op.f('fk_request_votes_request_id_requests'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('request_id', 'user_id', name=op.f('pk_request_votes'))
    )
    op.create_table('documents',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('item_id', sa.BigInteger(), nullable=True),
    sa.Column('type', sa.Text(), server_default='manual', nullable=False),
    sa.Column('revision', sa.Text(), nullable=True),
    sa.Column('language', sa.Text(), server_default='en', nullable=False),
    sa.Column('sha256', sa.Text(), nullable=False),
    sa.Column('status', sa.Enum('pending_review', 'approved', 'processing', 'published', 'rejected', 'failed', 'withdrawn', name='status', native_enum=False, create_constraint=True, length=32), server_default='pending_review', nullable=False),
    sa.Column('source_url', sa.Text(), nullable=True),
    sa.Column('rights_note', sa.Text(), nullable=True),
    sa.Column('uploaded_by', sa.Text(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("sha256 ~ '^[0-9a-f]{64}$'", name=op.f('ck_documents_sha256_hex')),
    sa.CheckConstraint("status <> 'published' OR item_id IS NOT NULL", name=op.f('ck_documents_published_has_item')),
    sa.ForeignKeyConstraint(['item_id'], ['items.id'], name=op.f('fk_documents_item_id_items')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_documents'))
    )
    op.create_index(op.f('ix_documents_item_id'), 'documents', ['item_id'], unique=False)
    op.create_index(op.f('ix_documents_status'), 'documents', ['status'], unique=False)
    op.create_index('uq_documents_sha256_active', 'documents', ['sha256'], unique=True, postgresql_where=sa.text("status NOT IN ('rejected', 'withdrawn')"))
    op.create_table('chunks',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('document_id', sa.BigInteger(), nullable=False),
    sa.Column('page', sa.Integer(), nullable=False),
    sa.Column('section', sa.Text(), nullable=True),
    sa.Column('text', sa.Text(), nullable=False),
    sa.Column('embedding', pgvector.sqlalchemy.vector.VECTOR(dim=1024), nullable=True),
    sa.Column('search_vector', postgresql.TSVECTOR(), sa.Computed("to_tsvector('english'::regconfig, coalesce(section, '') || ' ' || text)", persisted=True), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint('page >= 1', name=op.f('ck_chunks_page_positive')),
    sa.ForeignKeyConstraint(['document_id'], ['documents.id'], name=op.f('fk_chunks_document_id_documents'), ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_chunks'))
    )
    op.create_index(op.f('ix_chunks_document_id'), 'chunks', ['document_id'], unique=False)
    op.create_index('ix_chunks_embedding', 'chunks', ['embedding'], unique=False, postgresql_using='hnsw', postgresql_ops={'embedding': 'vector_cosine_ops'})
    op.create_index('ix_chunks_search_vector', 'chunks', ['search_vector'], unique=False, postgresql_using='gin')
    op.create_table('submissions',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('document_id', sa.BigInteger(), nullable=False),
    sa.Column('submitted_by', sa.Text(), nullable=False),
    sa.Column('status', sa.Enum('pending_review', 'approved', 'rejected', name='status', native_enum=False, create_constraint=True, length=32), server_default='pending_review', nullable=False),
    sa.Column('reviewed_by', sa.Text(), nullable=True),
    sa.Column('reason', sa.Text(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("(status = 'pending_review') = (reviewed_by IS NULL)", name=op.f('ck_submissions_decision_has_reviewer')),
    sa.CheckConstraint("status <> 'rejected' OR reason IS NOT NULL", name=op.f('ck_submissions_rejection_has_reason')),
    sa.ForeignKeyConstraint(['document_id'], ['documents.id'], name=op.f('fk_submissions_document_id_documents')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_submissions'))
    )
    op.create_index(op.f('ix_submissions_document_id'), 'submissions', ['document_id'], unique=False)
    op.create_index(op.f('ix_submissions_status'), 'submissions', ['status'], unique=False)
    op.create_index(op.f('ix_submissions_submitted_by'), 'submissions', ['submitted_by'], unique=False)


def downgrade() -> None:
    """Downgrade schema. The vector extension stays; init.sql may own it."""
    op.drop_index(op.f('ix_submissions_submitted_by'), table_name='submissions')
    op.drop_index(op.f('ix_submissions_status'), table_name='submissions')
    op.drop_index(op.f('ix_submissions_document_id'), table_name='submissions')
    op.drop_table('submissions')
    op.drop_index('ix_chunks_search_vector', table_name='chunks', postgresql_using='gin')
    op.drop_index('ix_chunks_embedding', table_name='chunks', postgresql_using='hnsw', postgresql_ops={'embedding': 'vector_cosine_ops'})
    op.drop_index(op.f('ix_chunks_document_id'), table_name='chunks')
    op.drop_table('chunks')
    op.drop_index('uq_documents_sha256_active', table_name='documents', postgresql_where=sa.text("status NOT IN ('rejected', 'withdrawn')"))
    op.drop_index(op.f('ix_documents_status'), table_name='documents')
    op.drop_index(op.f('ix_documents_item_id'), table_name='documents')
    op.drop_table('documents')
    op.drop_table('request_votes')
    op.drop_index(op.f('ix_requests_status'), table_name='requests')
    op.drop_index(op.f('ix_requests_requested_by'), table_name='requests')
    op.drop_index(op.f('ix_requests_merged_into'), table_name='requests')
    op.drop_table('requests')
    op.drop_index('uq_items_maker_name', table_name='items')
    op.drop_index('ix_items_aliases', table_name='items', postgresql_using='gin')
    op.drop_table('items')
