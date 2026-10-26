"""family bindings: parent binds a child profile via a short-lived code

Revision ID: 0010
Revises: 0009
"""

from alembic import op
import sqlalchemy as sa


revision = "0010"
down_revision = "0009"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "family_bindings",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("profile_id", sa.Integer(), nullable=False),
        sa.Column("parent_user_id", sa.Integer(), nullable=True),
        sa.Column("bind_code", sa.String(length=12), nullable=True),
        sa.Column("code_expires_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["profile_id"], ["profiles.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["parent_user_id"], ["users.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("uq_family_bindings_profile_id", "family_bindings", ["profile_id"], unique=True)
    op.create_index("ix_family_bindings_parent_user_id", "family_bindings", ["parent_user_id"])
    op.create_index("uq_family_bindings_bind_code", "family_bindings", ["bind_code"], unique=True)


def downgrade() -> None:
    op.drop_index("uq_family_bindings_bind_code", table_name="family_bindings")
    op.drop_index("ix_family_bindings_parent_user_id", table_name="family_bindings")
    op.drop_index("uq_family_bindings_profile_id", table_name="family_bindings")
    op.drop_table("family_bindings")
