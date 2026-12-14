import importlib.util
import io
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

INDEX_NAMES = (
    "ix_runs_project_id_start_time",
    "ix_results_project_id_start_time",
    "ix_results_test_id_start_time",
    "ix_runs_source_trgm",
    "ix_runs_component_trgm",
    "ix_results_test_id_trgm",
)

UPGRADE_SQL = (
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_runs_project_id_start_time "
    "ON runs (project_id, start_time DESC)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_runs_project_id",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_project_id_start_time "
    "ON results (project_id, start_time DESC)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_project_id",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_test_id_start_time "
    "ON results (test_id, start_time DESC)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id",
    "CREATE EXTENSION IF NOT EXISTS pg_trgm",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_runs_source_trgm "
    "ON runs USING gin (source gin_trgm_ops)",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_runs_component_trgm "
    "ON runs USING gin (component gin_trgm_ops)",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_test_id_trgm "
    "ON results USING gin (test_id gin_trgm_ops)",
)

DOWNGRADE_SQL = (
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id_trgm",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_runs_component_trgm",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_runs_source_trgm",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_test_id ON results (test_id)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_test_id_start_time",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_results_project_id ON results (project_id)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_results_project_id_start_time",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_runs_project_id ON runs (project_id)",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_runs_project_id_start_time",
)


@pytest.fixture
def migration_module():
    """Load the e962d74cd283 migration module dynamically."""
    migration_path = (
        Path(__file__).parent.parent
        / "alembic"
        / "versions"
        / "e962d74cd283_add_composite_and_trigram_indexes.py"
    )
    spec = importlib.util.spec_from_file_location("migration_e962d74cd283", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _sqlite_index_names(conn):
    rows = conn.execute(sa.text("SELECT name FROM sqlite_master WHERE type = 'index'")).fetchall()
    return [row[0] for row in rows]


@pytest.mark.integration
def test_sqlite_upgrade_and_downgrade(migration_module, monkeypatch):
    """SQLite skips the PostgreSQL indexes on upgrade and downgrade."""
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
            sa.text("CREATE TABLE results (id TEXT PRIMARY KEY, test_id TEXT, start_time TEXT)")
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


@pytest.mark.parametrize("bind_returns_none", [False, True])
def test_postgresql_offline_upgrade_and_downgrade(migration_module, monkeypatch, bind_returns_none):
    """Offline PostgreSQL SQL creates and drops the indexes in migration order."""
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
    upgrade_positions = []
    for statement in UPGRADE_SQL:
        assert statement in upgrade_sql
        upgrade_positions.append(upgrade_sql.index(statement))
    assert upgrade_positions == sorted(upgrade_positions)
    assert upgrade_sql.index("COMMIT;") < upgrade_positions[0]
    assert upgrade_sql.index("BEGIN;") > upgrade_positions[-1]

    buf.seek(0)
    buf.truncate(0)

    migration_module.downgrade()
    downgrade_sql = buf.getvalue()
    downgrade_positions = []
    for statement in DOWNGRADE_SQL:
        assert statement in downgrade_sql
        downgrade_positions.append(downgrade_sql.index(statement))
    assert downgrade_positions == sorted(downgrade_positions)
    assert downgrade_sql.index("COMMIT;") < downgrade_positions[0]
    assert downgrade_sql.index("BEGIN;") > downgrade_positions[-1]
