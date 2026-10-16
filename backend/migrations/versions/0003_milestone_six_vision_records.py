"""Add vision records for milestone six.

Revision ID: 0003
Revises: 0002
"""

from alembic import op
import sqlalchemy as sa


revision = "0003"
down_revision = "0002"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "vision_records",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("profile_id", sa.Integer(), nullable=False),
        sa.Column("exam_date", sa.Date(), nullable=False),
        sa.Column("left_visual_acuity", sa.Float(), nullable=False),
        sa.Column("right_visual_acuity", sa.Float(), nullable=False),
        sa.Column("left_sphere", sa.Float(), nullable=True),
        sa.Column("right_sphere", sa.Float(), nullable=True),
        sa.Column("left_cylinder", sa.Float(), nullable=True),
        sa.Column("right_cylinder", sa.Float(), nullable=True),
        sa.Column("left_axis", sa.Integer(), nullable=True),
        sa.Column("right_axis", sa.Integer(), nullable=True),
        sa.Column("left_axial_length", sa.Float(), nullable=True),
        sa.Column("right_axial_length", sa.Float(), nullable=True),
        sa.Column("notes", sa.String(length=500), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["profile_id"], ["profiles.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_vision_records_profile_id", "vision_records", ["profile_id"])
    op.create_index("ix_vision_records_exam_date", "vision_records", ["exam_date"])


def downgrade() -> None:
    op.drop_index("ix_vision_records_exam_date", table_name="vision_records")
    op.drop_index("ix_vision_records_profile_id", table_name="vision_records")
    op.drop_table("vision_records")
