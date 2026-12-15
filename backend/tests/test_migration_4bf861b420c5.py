import importlib.util
import io
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

INDEX_NAMES = ("ix_results_project_id_start_time",)

# Offline there is no catalog to check for an invalid index left by an interrupted
# build, so each upgrade/downgrade first drops the index it is about to create.
UPGRADE_SQL = (
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_project_id_start_time",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_project_id_start_time "
    "ON results (project_id, start_time DESC)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_project_id",
)

DOWNGRADE_SQL = (
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_project_id",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_project_id ON results (project_id)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_project_id_start_time",
)


@pytest.fixture
def migration_module():
    """Load the 4bf861b420c5 migration module dynamically."""
    migration_path = (
        Path(__file__).parent.parent
        / "alembic"
        / "versions"
        / "4bf861b420c5_add_results_project_id_start_time_index.py"
    )
    spec = importlib.util.spec_from_file_location("migration_4bf861b420c5", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_revision_chain(migration_module):
    """The revision sits directly after its predecessor in the migration graph."""
    assert migration_module.revision == "4bf861b420c5"
    assert migration_module.down_revision == "efcab2b3d1f3"


def _sqlite_index_names(conn):
    rows = conn.execute(sa.text("SELECT name FROM sqlite_master WHERE type = 'index'")).fetchall()
    return [row[0] for row in rows]


@pytest.mark.integration
def test_sqlite_upgrade_and_downgrade(migration_module, monkeypatch):
    """SQLite skips the PostgreSQL index on upgrade and downgrade."""
    engine = sa.create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE runs ("
                "id TEXT PRIMARY KEY, project_id TEXT, start_time TEXT, "
                "source TEXT, component TEXT"
                ")"
            )
        )
        conn.execute(
            sa.text(
                "CREATE TABLE results ("
                "id TEXT PRIMARY KEY, project_id TEXT, test_id TEXT, start_time TEXT"
                ")"
            )
        )

    with engine.connect() as conn:
        ctx = MigrationContext.configure(conn)
        monkeypatch.setattr(migration_module.op, "_proxy", Operations(ctx), raising=False)

        migration_module.upgrade()
        index_names = _sqlite_index_names(conn)
        for index_name in INDEX_NAMES:
            assert index_name not in index_names

        migration_module.upgrade()

        migration_module.downgrade()
        index_names = _sqlite_index_names(conn)
        for index_name in INDEX_NAMES:
            assert index_name not in index_names
    engine.dispose()


def _assert_ordered_in_autocommit_block(sql, statements):
    """The block between COMMIT and BEGIN holds exactly these statements, in order."""
    start = sql.index("COMMIT;") + len("COMMIT;")
    end = sql.rindex("BEGIN;")
    assert start < end
    emitted = [" ".join(part.split()) for part in sql[start:end].split(";") if part.strip()]
    assert emitted == list(statements)


@pytest.mark.parametrize("bind_returns_none", [False, True])
def test_postgresql_offline_upgrade_and_downgrade(migration_module, monkeypatch, bind_returns_none):
    """Offline PostgreSQL SQL creates and drops only this revision's index, in order."""
    buf = io.StringIO()
    ctx = MigrationContext.configure(
        url="postgresql://user:pass@localhost/db",
        opts={"as_sql": True, "output_buffer": buf},
    )
    monkeypatch.setattr(migration_module.op, "_proxy", Operations(ctx), raising=False)
    if bind_returns_none:
        monkeypatch.setattr(migration_module.op, "get_bind", lambda: None)

    migration_module.upgrade()
    upgrade_sql = buf.getvalue()
    _assert_ordered_in_autocommit_block(upgrade_sql, UPGRADE_SQL)
    assert upgrade_sql.count("CREATE INDEX") == 1
    assert "pg_index" not in upgrade_sql

    buf.seek(0)
    buf.truncate(0)

    migration_module.downgrade()
    downgrade_sql = buf.getvalue()
    _assert_ordered_in_autocommit_block(downgrade_sql, DOWNGRADE_SQL)
