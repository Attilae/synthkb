"""limit assistants

Revision ID: 0020
Revises: 0018

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '0020'
down_revision: Union[str, Sequence[str], None] = '0018'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('assistant_calls',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('user_id', sa.Text(), nullable=False),
    sa.Column('tool', sa.Text(), nullable=False),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_assistant_calls'))
    )
    op.create_index('ix_assistant_calls_user_id_created_at', 'assistant_calls', ['user_id', 'created_at'], unique=False)
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details', 'research', 'patches', 'web_research', 'assistant_search')")


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("UPDATE expenses SET kind = 'answer' WHERE kind = 'assistant_search'")
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details', 'research', 'patches', 'web_research')")
    op.drop_index('ix_assistant_calls_user_id_created_at', table_name='assistant_calls')
    op.drop_table('assistant_calls')
