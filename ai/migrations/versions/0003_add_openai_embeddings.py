"""add openai embeddings

Revision ID: 0003
Revises: 0002
Create Date: 2026-12-22 09:49:41.941119

"""
from typing import Sequence, Union

from alembic import op
import pgvector.sqlalchemy
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0003'
down_revision: Union[str, Sequence[str], None] = '0002'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('chunks', sa.Column('openai_embedding', pgvector.sqlalchemy.vector.VECTOR(dim=1024), nullable=True))
    op.create_index('ix_chunks_openai_embedding', 'chunks', ['openai_embedding'], unique=False, postgresql_using='hnsw', postgresql_ops={'openai_embedding': 'vector_cosine_ops'})


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_chunks_openai_embedding', table_name='chunks', postgresql_using='hnsw', postgresql_ops={'openai_embedding': 'vector_cosine_ops'})
    op.drop_column('chunks', 'openai_embedding')
