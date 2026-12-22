"""notify voters

Revision ID: 0008
Revises: 0007

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

# revision identifiers, used by Alembic.
revision: str = '0008'
down_revision: Union[str, Sequence[str], None] = '0007'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('request_votes', sa.Column('notified_at', sa.DateTime(timezone=True), nullable=True))
    op.add_column('request_votes', sa.Column('notify_attempts', sa.Integer(), server_default='0', nullable=False))
    op.add_column('request_votes', sa.Column('notify_after', sa.DateTime(timezone=True), nullable=True))
    # Nobody expects an email about a request that closed before this existed.
    op.execute("UPDATE request_votes SET notified_at = now() FROM requests WHERE requests.id = request_id AND requests.status = 'fulfilled'")


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('request_votes', 'notify_after')
    op.drop_column('request_votes', 'notify_attempts')
    op.drop_column('request_votes', 'notified_at')
