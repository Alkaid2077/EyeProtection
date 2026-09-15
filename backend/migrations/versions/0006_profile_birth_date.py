"""add exact profile birth date

Revision ID: 0006
Revises: 0005
"""

import sqlalchemy as sa
from alembic import op

revision = "0006"
down_revision = "0005"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Existing profiles only contain a year. Keep birth_date null rather than
    # inventing a month/day that would produce a misleading exact age.
    op.add_column("profiles", sa.Column("birth_date", sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column("profiles", "birth_date")
