"""let visitors ask

Revision ID: 0011
Revises: 0010

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '0011'
down_revision: Union[str, Sequence[str], None] = '0010'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('answers', sa.Column('visitor_address', sa.Text(), nullable=True))
    op.create_index('ix_answers_visitor_address_created_at', 'answers', ['visitor_address', 'created_at'], unique=False, postgresql_where=sa.text('visitor_address IS NOT NULL'))
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details')")


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("UPDATE expenses SET kind = 'answer' WHERE kind = 'visitor_answer'")
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'specs', 'details')")
    op.drop_index('ix_answers_visitor_address_created_at', table_name='answers')
    op.drop_column('answers', 'visitor_address')
