"""add item pictures

Revision ID: 0013
Revises: 0012

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '0013'
down_revision: Union[str, Sequence[str], None] = '0012'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('items', sa.Column('picture_sha256', sa.Text(), nullable=True))
    op.add_column('items', sa.Column('picture_document_id', sa.BigInteger(), nullable=True))
    op.create_foreign_key('fk_items_picture_document_id_documents', 'items', 'documents', ['picture_document_id'], ['id'])
    op.create_check_constraint(op.f('ck_items_picture_has_document'), 'items', 'num_nulls(picture_sha256, picture_document_id) IN (0, 2)')


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f('ck_items_picture_has_document'), 'items', type_='check')
    op.drop_constraint('fk_items_picture_document_id_documents', 'items', type_='foreignkey')
    op.drop_column('items', 'picture_document_id')
    op.drop_column('items', 'picture_sha256')
