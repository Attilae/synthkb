"""review requests

Revision ID: 0007
Revises: 0006

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '0007'
down_revision: Union[str, Sequence[str], None] = '0006'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('requests', sa.Column('item_id', sa.BigInteger(), nullable=True))
    op.add_column('requests', sa.Column('reason', sa.Text(), nullable=True))
    op.add_column('requests', sa.Column('reviewed_by', sa.Text(), nullable=True))
    op.add_column('requests', sa.Column('match_key', sa.Text(), sa.Computed(r"regexp_replace(lower(maker || ' ' || name), '[^\w+]|_', '', 'g')", persisted=True), nullable=False))
    op.create_foreign_key(op.f('fk_requests_item_id_items'), 'requests', 'items', ['item_id'], ['id'])
    op.create_index(op.f('ix_requests_item_id'), 'requests', ['item_id'], unique=False)
    op.create_index('uq_requests_match_key_active', 'requests', ['match_key'], unique=True, postgresql_where=sa.text("status IN ('open', 'accepted')"))
    op.create_check_constraint(op.f('ck_requests_fulfilled_by_item'), 'requests', "(status = 'fulfilled') = (item_id IS NOT NULL)")
    op.create_check_constraint(op.f('ck_requests_declined_has_reason'), 'requests', "(status = 'declined') = (reason IS NOT NULL)")


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f('ck_requests_declined_has_reason'), 'requests', type_='check')
    op.drop_constraint(op.f('ck_requests_fulfilled_by_item'), 'requests', type_='check')
    op.drop_index('uq_requests_match_key_active', table_name='requests', postgresql_where=sa.text("status IN ('open', 'accepted')"))
    op.drop_index(op.f('ix_requests_item_id'), table_name='requests')
    op.drop_constraint(op.f('fk_requests_item_id_items'), 'requests', type_='foreignkey')
    op.drop_column('requests', 'match_key')
    op.drop_column('requests', 'reviewed_by')
    op.drop_column('requests', 'reason')
    op.drop_column('requests', 'item_id')
