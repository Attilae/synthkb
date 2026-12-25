"""add research expenses

Revision ID: 0014
Revises: 0013

"""
from typing import Sequence, Union

from alembic import op

# revision identifiers, used by Alembic.
revision: str = '0014'
down_revision: Union[str, Sequence[str], None] = '0013'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details', 'research')")


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("UPDATE expenses SET kind = 'answer' WHERE kind = 'research'")
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details')")
