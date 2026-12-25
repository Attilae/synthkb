"""choose chunk sizes

Revision ID: 0016
Revises: 0015

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '0016'
down_revision: Union[str, Sequence[str], None] = '0015'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('documents', sa.Column('chunk_characters', sa.Integer(), nullable=True))
    op.add_column('documents', sa.Column('chunk_overlap', sa.Integer(), nullable=True))
    op.create_check_constraint(op.f('ck_documents_chunking'), 'documents', 'num_nulls(chunk_characters, chunk_overlap) IN (0, 2) AND chunk_overlap >= 0 AND chunk_overlap * 4 <= chunk_characters')


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f('ck_documents_chunking'), 'documents', type_='check')
    op.drop_column('documents', 'chunk_overlap')
    op.drop_column('documents', 'chunk_characters')
