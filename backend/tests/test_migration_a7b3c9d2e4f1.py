import importlib.util
import io
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

INDEX_NAMES = ("ix_run_bookmarks_project_id", "ix_run_bookmarks_view_id")


@pytest.fixture
def migration_module():
    """Load the a7b3c9d2e4f1 migration module dynamically."""
    migration_path = (
        Path(__file__).parent.parent
        / "alembic"
        / "versions"
        / "a7b3c9d2e4f1_add_run_bookmarks_table.py"
    )
    spec = importlib.util.spec_from_file_location("migration_a7b3c9d2e4f1", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.mark.integration
def test_sqlite_upgrade_and_downgrade(migration_module, monkeypatch):
    """Upgrade creates run_bookmarks with its indexes; downgrade removes them."""
    engine = sa.create_engine("sqlite:///:memory:")
    with engine.begin() as conn:
        conn.execute(sa.text("CREATE TABLE projects (id TEXT PRIMARY KEY)"))
        conn.execute(sa.text("CREATE TABLE widget_configs (id TEXT PRIMARY KEY)"))

    with engine.connect() as conn:
        ctx = MigrationContext.configure(conn)
        monkeypatch.setattr(migration_module.op, "_proxy", Operations(ctx), raising=False)

        migration_module.upgrade()
        inspector = sa.inspect(conn)
        assert "run_bookmarks" in inspector.get_table_names()
        index_names = {index["name"] for index in inspector.get_indexes("run_bookmarks")}
        assert set(INDEX_NAMES) <= index_names

        migration_module.downgrade()
        assert "run_bookmarks" not in sa.inspect(conn).get_table_names()
        rows = conn.execute(
            sa.text("SELECT name FROM sqlite_master WHERE type = 'index'")
        ).fetchall()
        assert not set(INDEX_NAMES) & {row[0] for row in rows}


def test_postgresql_offline_upgrade(migration_module, monkeypatch):
    """Offline PostgreSQL SQL creates the table with a cascading view FK."""
    buf = io.StringIO()
    ctx = MigrationContext.configure(
        url="postgresql://user:pass@localhost/db",
        opts={"as_sql": True, "output_buffer": buf},
    )
    monkeypatch.setattr(migration_module.op, "_proxy", Operations(ctx), raising=False)

    migration_module.upgrade()
    sql = buf.getvalue()
    assert "CREATE TABLE run_bookmarks" in sql
    assert "ON DELETE CASCADE" in sql
    assert "uq_run_bookmarks_view_project_name" in sql
    for index_name in INDEX_NAMES:
        assert f"CREATE INDEX {index_name}" in sql
