"""read manual details

Revision ID: 0010
Revises: 0009

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0010'
down_revision: Union[str, Sequence[str], None] = '0009'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('manual_readings',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('sha256', sa.Text(), nullable=False),
    sa.Column('read_by', sa.Text(), nullable=False),
    sa.Column('details', postgresql.JSONB(none_as_null=True), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_manual_readings'))
    )
    op.create_index(op.f('ix_manual_readings_sha256'), 'manual_readings', ['sha256'], unique=False)
    op.create_index('ix_manual_readings_read_by_created_at', 'manual_readings', ['read_by', 'created_at'], unique=False)
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'specs', 'details')")


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("DELETE FROM expenses WHERE kind = 'details'")
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'specs')")
    op.drop_table('manual_readings')
