"""add racks and patch suggestions

Revision ID: 0017
Revises: 0016

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0017'
down_revision: Union[str, Sequence[str], None] = '0016'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('racks',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('user_id', sa.Text(), nullable=False),
    sa.Column('name', sa.Text(), nullable=False),
    sa.Column('modules', postgresql.JSONB(astext_type=sa.Text()), nullable=False),
    sa.Column('row_hp', postgresql.ARRAY(sa.Integer()), nullable=True),
    sa.Column('plus_12v_ma', sa.Double(), nullable=True),
    sa.Column('minus_12v_ma', sa.Double(), nullable=True),
    sa.Column('plus_5v_ma', sa.Double(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.Column('updated_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_racks'))
    )
    op.create_index(op.f('ix_racks_user_id'), 'racks', ['user_id'], unique=False)
    op.create_table('patch_suggestions',
    sa.Column('id', sa.BigInteger(), sa.Identity(always=True), nullable=False),
    sa.Column('user_id', sa.Text(), nullable=False),
    sa.Column('rack_id', sa.BigInteger(), nullable=True),
    sa.Column('goal', sa.Text(), nullable=True),
    sa.Column('status', sa.Enum('pending', 'ready', 'not_found', 'failed', name='status', native_enum=False, create_constraint=True, length=32), server_default='pending', nullable=False),
    sa.Column('patches', postgresql.JSONB(astext_type=sa.Text()), server_default=sa.text("'[]'"), nullable=False),
    sa.Column('left_out', postgresql.ARRAY(sa.BigInteger()), server_default=sa.text("'{}'"), nullable=False),
    sa.Column('model', sa.Text(), nullable=True),
    sa.Column('prompt_version', sa.Integer(), nullable=True),
    sa.Column('cost', sa.Double(), nullable=True),
    sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.text('now()'), nullable=False),
    sa.ForeignKeyConstraint(['rack_id'], ['racks.id'], name=op.f('fk_patch_suggestions_rack_id_racks'), ondelete='SET NULL'),
    sa.PrimaryKeyConstraint('id', name=op.f('pk_patch_suggestions'))
    )
    op.create_index(op.f('ix_patch_suggestions_rack_id'), 'patch_suggestions', ['rack_id'], unique=False)
    op.create_index('ix_patch_suggestions_user_id_created_at', 'patch_suggestions', ['user_id', 'created_at'], unique=False)
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details', 'research', 'patches')")


def downgrade() -> None:
    """Downgrade schema."""
    op.execute("UPDATE expenses SET kind = 'answer' WHERE kind = 'patches'")
    op.drop_constraint(op.f('ck_expenses_kind'), 'expenses', type_='check')
    op.create_check_constraint(op.f('ck_expenses_kind'), 'expenses', "kind IN ('answer', 'visitor_answer', 'specs', 'details', 'research')")
    op.drop_table('patch_suggestions')
    op.drop_table('racks')
