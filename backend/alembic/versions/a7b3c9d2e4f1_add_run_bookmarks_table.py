"""add run_bookmarks table

Revision ID: a7b3c9d2e4f1
Revises: e962d74cd283
Create Date: 2026-12-14 12:00:00.000000

"""

import sqlalchemy as sa

from alembic import op
from ibutsu_server.db.types import PortableJSON, PortableUUID

# revision identifiers, used by Alembic.
revision = "a7b3c9d2e4f1"
down_revision = "e962d74cd283"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "run_bookmarks",
        sa.Column("id", PortableUUID(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("filters", PortableJSON(), nullable=True),
        sa.Column("show_on_home", sa.Boolean(), server_default=sa.true(), nullable=False),
        sa.Column("project_id", PortableUUID(), nullable=False),
        sa.Column("view_id", PortableUUID(), nullable=False),
        sa.ForeignKeyConstraint(["view_id"], ["widget_configs.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["project_id"], ["projects.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("id"),
    )
    op.create_index(
        op.f("ix_run_bookmarks_project_id"), "run_bookmarks", ["project_id"], unique=False
    )
    op.create_index(op.f("ix_run_bookmarks_view_id"), "run_bookmarks", ["view_id"], unique=False)
    # Bookmark names are unique case-insensitively per view and project. lower() expression
    # indexes are supported by both PostgreSQL and SQLite (3.9+).
    op.create_index(
        "uq_run_bookmarks_view_project_name",
        "run_bookmarks",
        ["view_id", "project_id", sa.text("lower(name)")],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index("uq_run_bookmarks_view_project_name", table_name="run_bookmarks")
    op.drop_index(op.f("ix_run_bookmarks_view_id"), table_name="run_bookmarks")
    op.drop_index(op.f("ix_run_bookmarks_project_id"), table_name="run_bookmarks")
    op.drop_table("run_bookmarks")
