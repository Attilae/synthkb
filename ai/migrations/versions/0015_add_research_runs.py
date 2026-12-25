"""add research runs

Revision ID: 0015
Revises: 0014

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0015'
down_revision: Union[str, Sequence[str], None] = '0014'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('research_runs',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('user_id', sa.Text(), nullable=False),
    sa.Column('question', sa.Text(), nullable=False),
    sa.Column('status', sa.Enum('running', 'waiting', 'paused', 'answered', 'not_found', 'failed', 'expired', name='status', native_enum=False, create_constraint=True, length=32), server_default='running', nullable=False),
    sa.Column('attempt', sa.Integer(), server_default=sa.text('1'), nullable=False),
    sa.Column('continued', sa.Integer(), server_default=sa.text('0'), nullable=False),
    sa.Column('touched_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('log', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('pending', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('decided', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('title', sa.Text(), nullable=True),
    sa.Column('points', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('report', postgresql.JSONB(none_as_null=True, astext_type=sa.Text()), nullable=True),
    sa.Column('cost', sa.Double(), server_default=sa.text('0'), nullable=False),
    sa.Column('model', sa.Text(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.CheckConstraint("(status = 'answered') = (title IS NOT NULL)", name=op.f('ck_research_runs_answered_has_title')),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_research_runs'))
    )
    op.create_index('ix_research_runs_user_id_created_at', 'research_runs', ['user_id', 'created_at'], unique=False)
    op.create_index('uq_research_runs_running', 'research_runs', ['user_id'], unique=True, postgresql_where=sa.text("status = 'running'"))


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('uq_research_runs_running', table_name='research_runs', postgresql_where=sa.text("status = 'running'"))
    op.drop_index('ix_research_runs_user_id_created_at', table_name='research_runs')
    op.drop_table('research_runs')
