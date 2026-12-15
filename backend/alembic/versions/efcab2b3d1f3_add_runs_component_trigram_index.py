"""add runs component trigram index

Builds a GIN trigram index on runs.component (pg_trgm).

Revision ID: efcab2b3d1f3
Revises: 48e8f1c3a2d5
Create Date: 2026-12-15 12:00:00.000000

"""

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "efcab2b3d1f3"
down_revision = "48e8f1c3a2d5"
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

    Offline there is no catalog to inspect, and CREATE INDEX ... IF NOT EXISTS
    would silently keep an invalid index. The emitted SQL therefore drops the
    index unconditionally; it is recreated right after.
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
    # This revision uses PostgreSQL concurrent builds and pg_trgm.
    # Both are unavailable on SQLite, so the whole revision is skipped there.
    if not _is_postgresql():
        return

    # CREATE INDEX CONCURRENTLY cannot run inside a transaction.
    # autocommit_block commits the migration transaction, runs these
    # statements one by one, and each one is saved immediately.
    with op.get_context().autocommit_block():
        # pg_trgm splits text into three-letter pieces. gin_trgm_ops stores
        # those pieces so a middle-of-string search on component
        # does not have to read the whole table.
        op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
        _drop_invalid_index("ix_runs_component_trgm", "runs")
        op.create_index(
            "ix_runs_component_trgm",
            "runs",
            ["component"],
            unique=False,
            postgresql_using="gin",
            postgresql_ops={"component": "gin_trgm_ops"},
            postgresql_concurrently=True,
            if_not_exists=True,
        )


def downgrade() -> None:
    if not _is_postgresql():
        return

    with op.get_context().autocommit_block():
        op.drop_index(
            "ix_runs_component_trgm",
            table_name="runs",
            postgresql_concurrently=True,
            if_exists=True,
        )
