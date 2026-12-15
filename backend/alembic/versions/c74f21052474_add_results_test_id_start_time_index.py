"""add results test_id start_time index

Builds a btree on results (test_id, start_time DESC) and drops the redundant
ix_results_test_id. test_id is a long string (~80 bytes avg), so this build is
slower and the index larger than the project_id one.

Revision ID: c74f21052474
Revises: 4bf861b420c5
Create Date: 2026-12-15 12:00:00.000000

"""

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "c74f21052474"
down_revision = "4bf861b420c5"
branch_labels = None
depends_on = None


def _is_postgresql() -> bool:
    """Return True when this command is aimed at PostgreSQL."""
    bind = op.get_bind()
    if bind:
        return bind.dialect.name == "postgresql"
    return op.get_context().dialect.name == "postgresql"


def _is_offline() -> bool:
    """Return True when Alembic is writing SQL instead of talking to a database."""
    return bool(getattr(op.get_context(), "as_sql", False))


_INVALID_INDEX_SQL = sa.text(
    """
    SELECT i.indisvalid, n.nspname
    FROM pg_index AS i
    JOIN pg_class AS c ON c.oid = i.indexrelid
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    WHERE c.relname = :index_name
      AND i.indrelid = to_regclass(:table_name)
    """
)


def _drop_invalid_index(index_name: str, table_name: str) -> None:
    """Drop an index left invalid by an interrupted concurrent build.

    Online, the index is dropped only when pg_index reports it invalid. Generated
    SQL cannot inspect the database and DROP INDEX CONCURRENTLY cannot run inside
    a DO block, so it drops the index if it exists. CREATE INDEX IF NOT EXISTS only
    checks the name, so an invalid leftover would otherwise be kept and the
    predecessor index dropped with no usable replacement. The index is created by
    this revision, so it is absent when the SQL runs at the expected revision.
    """
    if _is_offline():
        op.drop_index(
            index_name,
            table_name=table_name,
            postgresql_concurrently=True,
            if_exists=True,
        )
        return
    bind = op.get_bind()
    if bind is None:
        return
    row = bind.execute(
        _INVALID_INDEX_SQL,
        {"index_name": index_name, "table_name": table_name},
    ).fetchone()
    if row and not row[0]:
        op.drop_index(
            index_name,
            table_name=table_name,
            schema=row[1],
            postgresql_concurrently=True,
            if_exists=True,
        )


def upgrade() -> None:
    # This revision uses PostgreSQL concurrent builds.
    # Concurrent builds are unavailable on SQLite, so the whole revision is skipped there.
    if not _is_postgresql():
        return

    # CREATE INDEX CONCURRENTLY cannot run inside a transaction.
    # autocommit_block commits the migration transaction, runs these
    # statements one by one, and each one is saved immediately.
    with op.get_context().autocommit_block():
        _drop_invalid_index("ix_results_test_id_start_time", "results")
        op.create_index(
            "ix_results_test_id_start_time",
            "results",
            ["test_id", sa.text("start_time DESC")],
            unique=False,
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        # Baseline ix_results_test_id is (test_id), the leading column of
        # the composite created just above.
        op.drop_index(
            "ix_results_test_id",
            table_name="results",
            postgresql_concurrently=True,
            if_exists=True,
        )


def downgrade() -> None:
    if not _is_postgresql():
        return

    with op.get_context().autocommit_block():
        _drop_invalid_index("ix_results_test_id", "results")
        op.create_index(
            "ix_results_test_id",
            "results",
            ["test_id"],
            unique=False,
            postgresql_concurrently=True,
            if_not_exists=True,
        )
        op.drop_index(
            "ix_results_test_id_start_time",
            table_name="results",
            postgresql_concurrently=True,
            if_exists=True,
        )
