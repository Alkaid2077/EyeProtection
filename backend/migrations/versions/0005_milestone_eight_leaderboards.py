"""Add explicit opt-in for the anonymous nationwide leaderboard.

Revision ID: 0005
Revises: 0004
"""

from alembic import op
import sqlalchemy as sa


revision = "0005"
down_revision = "0004"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "profiles",
        sa.Column("leaderboard_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column("profiles", sa.Column("leaderboard_display_nickname", sa.String(length=30), nullable=True))


def downgrade() -> None:
    op.drop_column("profiles", "leaderboard_display_nickname")
    op.drop_column("profiles", "leaderboard_enabled")
