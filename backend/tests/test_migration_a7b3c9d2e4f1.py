import importlib.util
import io
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

INDEX_NAMES = ("ix_run_bookmarks_project_id", "ix_run_bookmarks_view_id")
NAME_INDEX = "uq_run_bookmarks_view_project_name"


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
        rows = conn.execute(
            sa.text("SELECT name FROM sqlite_master WHERE type = 'index'")
        ).fetchall()
        assert {*INDEX_NAMES, NAME_INDEX} <= {row[0] for row in rows}

        # Names are unique per view and project regardless of case
        insert = sa.text(
            "INSERT INTO run_bookmarks (id, name, project_id, view_id) "
            "VALUES (:id, :name, :project_id, :view_id)"
        )
        scope = {
            "project_id": "11111111-1111-4111-8111-111111111111",
            "view_id": "22222222-2222-4222-8222-222222222222",
        }
        conn.execute(insert, {"id": "33333333-3333-4333-8333-333333333333", "name": "UI", **scope})
        with pytest.raises(sa.exc.IntegrityError, match=NAME_INDEX):
            conn.execute(
                insert, {"id": "44444444-4444-4444-8444-444444444444", "name": "ui", **scope}
            )

        migration_module.downgrade()
        assert "run_bookmarks" not in sa.inspect(conn).get_table_names()
        rows = conn.execute(
            sa.text("SELECT name FROM sqlite_master WHERE type = 'index'")
        ).fetchall()
        assert not {*INDEX_NAMES, NAME_INDEX} & {row[0] for row in rows}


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
    assert (
        f"CREATE UNIQUE INDEX {NAME_INDEX} ON run_bookmarks (view_id, project_id, lower(name))"
        in sql
    )
    for index_name in INDEX_NAMES:
        assert f"CREATE INDEX {index_name}" in sql
