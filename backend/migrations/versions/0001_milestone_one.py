"""Milestone 1 schema."""
from alembic import op
import sqlalchemy as sa

revision = "0001"
down_revision = None
branch_labels = None
depends_on = None


def upgrade():
    op.create_table("users", sa.Column("id", sa.Integer(), primary_key=True), sa.Column("dev_subject", sa.String(100), unique=True), sa.Column("wechat_openid", sa.String(128), unique=True), sa.Column("nickname", sa.String(50), nullable=False), sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False), sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False))
    op.create_table("profiles", sa.Column("id", sa.Integer(), primary_key=True), sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False), sa.Column("profile_type", sa.String(20), nullable=False), sa.Column("nickname", sa.String(30), nullable=False), sa.Column("birth_year", sa.Integer(), nullable=False), sa.Column("daily_outdoor_goal_minutes", sa.Integer(), nullable=False), sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False), sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_profiles_user_id", "profiles", ["user_id"])
    op.create_table("outdoor_logs", sa.Column("id", sa.Integer(), primary_key=True), sa.Column("profile_id", sa.Integer(), sa.ForeignKey("profiles.id", ondelete="CASCADE"), nullable=False), sa.Column("date", sa.Date(), nullable=False), sa.Column("start_time", sa.Time()), sa.Column("end_time", sa.Time()), sa.Column("duration_minutes", sa.Integer(), nullable=False), sa.Column("location_text", sa.String(100)), sa.Column("source", sa.String(20), nullable=False), sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False), sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False))
    op.create_index("ix_outdoor_logs_profile_id", "outdoor_logs", ["profile_id"])
    op.create_index("ix_outdoor_logs_date", "outdoor_logs", ["date"])


def downgrade():
    op.drop_table("outdoor_logs")
    op.drop_table("profiles")
    op.drop_table("users")

