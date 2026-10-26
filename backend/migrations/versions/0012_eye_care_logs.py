"""checked eye-care tasks per profile per day

Revision ID: 0012
Revises: 0011
"""

from alembic import op
import sqlalchemy as sa


revision = "0012"
down_revision = "0011"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "eye_care_logs",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("profile_id", sa.Integer(), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("task_key", sa.String(length=30), nullable=False),
        sa.Column("completed_at", sa.DateTime(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["profile_id"], ["profiles.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("profile_id", "date", "task_key", name="uq_eye_care_log_profile_date_task"),
    )
    op.create_index("ix_eye_care_logs_profile_id", "eye_care_logs", ["profile_id"])
    op.create_index("ix_eye_care_logs_date", "eye_care_logs", ["date"])


def downgrade() -> None:
    op.drop_index("ix_eye_care_logs_date", table_name="eye_care_logs")
    op.drop_index("ix_eye_care_logs_profile_id", table_name="eye_care_logs")
    op.drop_table("eye_care_logs")
