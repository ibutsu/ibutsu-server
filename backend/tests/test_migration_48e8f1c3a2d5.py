import importlib.util
import io
from contextlib import contextmanager
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

INDEX_NAMES = ("ix_runs_source_trgm",)

# Offline there is no catalog to check for an invalid index left by an interrupted
# build, so the upgrade first drops the index it is about to create.
UPGRADE_SQL = (
    "CREATE EXTENSION IF NOT EXISTS pg_trgm",
    "DROP INDEX CONCURRENTLY IF EXISTS ix_runs_source_trgm",
    "CREATE INDEX CONCURRENTLY IF NOT EXISTS ix_runs_source_trgm "
    "ON runs USING gin (source gin_trgm_ops)",
)

DOWNGRADE_SQL = ("DROP INDEX CONCURRENTLY IF EXISTS ix_runs_source_trgm",)


@pytest.fixture
def migration_module():
    """Load the 48e8f1c3a2d5 migration module dynamically."""
    migration_path = (
        Path(__file__).parent.parent
        / "alembic"
        / "versions"
        / "48e8f1c3a2d5_add_runs_source_trigram_index.py"
    )
    spec = importlib.util.spec_from_file_location("migration_48e8f1c3a2d5", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_revision_chain(migration_module):
    """The revision sits directly after its predecessor in the migration graph."""
    assert migration_module.revision == "48e8f1c3a2d5"
    assert migration_module.down_revision == "e962d74cd283"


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

    buf.seek(0)
    buf.truncate(0)

    migration_module.downgrade()
    downgrade_sql = buf.getvalue()
    _assert_ordered_in_autocommit_block(downgrade_sql, DOWNGRADE_SQL)


class _FakeResult:
    def __init__(self, row):
        self._row = row

    def fetchone(self):
        return self._row


class _FakeOp:
    """Records Alembic op calls and serves a canned pg_index catalog row."""

    def __init__(self, catalog_row, as_sql=False):
        self.calls = []
        self.queries = []
        self._catalog_row = catalog_row
        self._as_sql = as_sql
        self.bind = self
        self.dialect = type("Dialect", (), {"name": "postgresql"})()

    def get_bind(self):
        return self.bind

    def get_context(self):
        fake = self

        class _Ctx:
            as_sql = fake._as_sql
            dialect = fake.dialect

            @staticmethod
            @contextmanager
            def autocommit_block():
                fake.calls.append(("begin_autocommit",))
                yield
                fake.calls.append(("end_autocommit",))

        return _Ctx()

    def execute(self, statement, params=None):
        # Bind.execute (catalog lookup) and op.execute (DDL) share this entry point.
        if params is not None:
            self.queries.append(params)
            return _FakeResult(self._catalog_row)
        self.calls.append(("execute", statement))
        return None

    def drop_index(self, name, **kwargs):
        self.calls.append(("drop_index", name, kwargs))

    def create_index(self, name, table, columns, **kwargs):
        self.calls.append(("create_index", name, table, columns, kwargs))


@pytest.mark.parametrize(
    ("catalog_row", "as_sql", "expected_drop_schema"),
    [
        pytest.param(None, False, None, id="index-missing"),
        pytest.param((True, "public"), False, None, id="index-valid"),
        pytest.param((False, "public"), False, "public", id="index-invalid"),
        pytest.param((False, "tenant_a"), False, "tenant_a", id="index-invalid-other-schema"),
        pytest.param(None, True, None, id="offline-drops-unconditionally"),
    ],
)
def test_postgresql_upgrade_recovers_invalid_index(
    migration_module, monkeypatch, catalog_row, as_sql, expected_drop_schema
):
    """Online, only an invalid leftover index is dropped (schema-qualified); offline, always."""
    fake_op = _FakeOp(catalog_row, as_sql=as_sql)
    monkeypatch.setattr(migration_module, "op", fake_op)

    migration_module.upgrade()

    names = [call[0] for call in fake_op.calls]
    no_drop = not as_sql and expected_drop_schema is None
    if no_drop:
        assert "drop_index" not in names
    else:
        drop = next(call for call in fake_op.calls if call[0] == "drop_index")
        assert drop[1] == "ix_runs_source_trgm"
        expected_kwargs = {
            "table_name": "runs",
            "postgresql_concurrently": True,
            "if_exists": True,
        }
        if not as_sql:
            expected_kwargs["schema"] = expected_drop_schema
        assert drop[2] == expected_kwargs

    # Catalog is consulted exactly once online, never offline.
    expected_queries = (
        [] if as_sql else [{"index_name": "ix_runs_source_trgm", "table_name": "runs"}]
    )
    assert fake_op.queries == expected_queries

    # Cleanup must run inside the autocommit block, after the extension and before the create.
    expected_order = ["begin_autocommit", "execute"]
    if not no_drop:
        expected_order.append("drop_index")
    expected_order += ["create_index", "end_autocommit"]
    assert names == expected_order
    create = fake_op.calls[-2]
    assert create[4]["if_not_exists"] is True
    assert create[4]["postgresql_concurrently"] is True
