import importlib.util
import io
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

INDEX_NAMES = ("ix_results_test_id_start_time",)

# Offline SQL cannot inspect pg_index, so each build is preceded by an unconditional
# drop of its own index; otherwise an invalid leftover would be kept by IF NOT EXISTS
# and the predecessor index dropped with no usable replacement. Statements end in ";"
# because ix_results_test_id is a prefix of ix_results_test_id_start_time.
UPGRADE_SQL = (
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id_start_time;",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_test_id_start_time "
    "ON results (test_id, start_time DESC);",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id;",
)

DOWNGRADE_SQL = (
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id;",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_test_id ON results (test_id);",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id_start_time;",
)


@pytest.fixture
def migration_module():
    """Load the c74f21052474 migration module dynamically."""
    migration_path = (
        Path(__file__).parent.parent
        / "alembic"
        / "versions"
        / "c74f21052474_add_results_test_id_start_time_index.py"
    )
    spec = importlib.util.spec_from_file_location("migration_c74f21052474", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_revision_chain(migration_module):
    """The revision sits directly after its predecessor in the migration graph."""
    assert migration_module.revision == "c74f21052474"
    assert migration_module.down_revision == "4bf861b420c5"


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
    positions = []
    for statement in statements:
        assert statement in sql
        positions.append(sql.index(statement))
    assert positions == sorted(positions)
    assert sql.index("COMMIT;") < positions[0]
    assert sql.index("BEGIN;") > positions[-1]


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
    # The invalid-index drop for the new index runs before its build, never after.
    assert (
        upgrade_sql.count("DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id_start_time;") == 1
    )

    buf.seek(0)
    buf.truncate(0)

    migration_module.downgrade()
    downgrade_sql = buf.getvalue()
    _assert_ordered_in_autocommit_block(downgrade_sql, DOWNGRADE_SQL)
