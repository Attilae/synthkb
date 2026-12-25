"""add module functions

Revision ID: 0012
Revises: 0011

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers, used by Alembic.
revision: str = '0012'
down_revision: Union[str, Sequence[str], None] = '0011'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FUNCTIONS = (
    'attenuator', 'clock', 'controller', 'delay', 'distortion', 'drum', 'effect',
    'envelope', 'filter', 'io', 'lfo', 'logic', 'midi', 'mixer', 'multi', 'multiple',
    'oscillator', 'quantizer', 'random', 'resonator', 'reverb', 'sampler', 'scope',
    'sequencer', 'switch', 'utility', 'vca', 'voice',
)


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('items', sa.Column('functions', postgresql.ARRAY(sa.Text()), server_default=sa.text("'{}'"), nullable=False))
    allowed = ', '.join(f"'{name}'" for name in FUNCTIONS)
    op.create_check_constraint(op.f('ck_items_functions'), 'items', f'functions <@ ARRAY[{allowed}]')
    op.create_check_constraint(op.f('ck_items_two_functions'), 'items', 'cardinality(functions) < 2 OR (cardinality(functions) = 2 AND functions[1] <> functions[2])')
    op.create_check_constraint(op.f('ck_items_only_modules_have_functions'), 'items', "kind = 'module' OR functions = '{}'")


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_constraint(op.f('ck_items_only_modules_have_functions'), 'items', type_='check')
    op.drop_constraint(op.f('ck_items_two_functions'), 'items', type_='check')
    op.drop_constraint(op.f('ck_items_functions'), 'items', type_='check')
    op.drop_column('items', 'functions')
