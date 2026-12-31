"""add web research

Revision ID: 0018
Revises: 0017

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0018'
down_revision: Union[str, Sequence[str], None] = '0017'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('research_runs', sa.Column('web_points', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False))
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details', 'research', 'patches', 'web_research')")


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("UPDATE expenses SET kind = 'research' WHERE kind = 'web_research'")
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details', 'research', 'patches')")
    op.drop_column('research_runs', 'web_points')
