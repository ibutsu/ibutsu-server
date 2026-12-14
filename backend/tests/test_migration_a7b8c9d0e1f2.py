import importlib.util
from pathlib import Path

import pytest
import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations


@pytest.fixture
def migration_module():
    """Load the a7b8c9d0e1f2 migration module dynamically."""
    migration_path = (
        Path(__file__).parent.parent
        / "alembic"
        / "versions"
        / "a7b8c9d0e1f2_unique_login_token_per_user.py"
    )
    spec = importlib.util.spec_from_file_location("migration_a7b8c9d0e1f2", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _create_tokens(engine, rows):
    """Create the pre-migration tokens table (no type column)."""
    with engine.begin() as conn:
        conn.execute(
            sa.text(
                "CREATE TABLE tokens "
                "(id TEXT PRIMARY KEY, name TEXT, user_id TEXT, token TEXT, expires TEXT)"
            )
        )
        for row_id, name, user_id, expires in rows:
            conn.execute(
                sa.text("INSERT INTO tokens VALUES (:id, :name, :user_id, 'jwt', :expires)"),
                {"id": row_id, "name": name, "user_id": user_id, "expires": expires},
            )


def _index_names(conn):
    return {idx["name"] for idx in sa.inspect(conn).get_indexes("tokens")}


def test_sqlite_upgrade_classifies_rows_dedupes_logins_and_enforces_uniqueness(
    migration_module, monkeypatch
):
    """Expiry-less 'login-token' rows become login type; API tokens keep their name and type."""
    engine = sa.create_engine("sqlite:///:memory:")
    expires = "2038-12-31 23:59:59"
    rows = [
        ("1", "login-token", "u1", None),
        ("2", "login-token", "u1", None),
        ("3", "login-token", "u2", None),
        ("4", "api", "u1", expires),
        ("5", "api", "u1", expires),
        # API tokens that were created under the login row's name
        ("6", "login-token", "u1", expires),
        ("7", "login-token", "u1", expires),
    ]
    try:
        _create_tokens(engine, rows)

        with engine.connect() as conn:
            ctx = MigrationContext.configure(conn)
            monkeypatch.setattr(migration_module.op, "_proxy", Operations(ctx), raising=False)

            migration_module.upgrade()
            conn.commit()

            remaining = {
                row_id: (name, token_type)
                for row_id, name, token_type in conn.execute(
                    sa.text("SELECT id, name, type FROM tokens ORDER BY id")
                )
            }
            assert remaining == {
                "2": ("login-token", "login"),
                "3": ("login-token", "login"),
                "4": ("api", "api"),
                "5": ("api", "api"),
                "6": ("login-token", "api"),
                "7": ("login-token", "api"),
            }

            # A second login row for the same user is rejected, regardless of its name
            with pytest.raises(sa.exc.IntegrityError):
                conn.execute(
                    sa.text(
                        "INSERT INTO tokens (id, name, user_id, token, type) "
                        "VALUES ('8', 'session', 'u1', 'x', 'login')"
                    )
                )
            conn.rollback()

            # New rows default to the api type and are exempt from the index
            conn.execute(
                sa.text(
                    "INSERT INTO tokens (id, name, user_id, token) "
                    "VALUES ('9', 'login-token', 'u1', 'x')"
                )
            )
            assert (
                conn.execute(sa.text("SELECT type FROM tokens WHERE id = '9'")).scalar_one()
                == "api"
            )
    finally:
        engine.dispose()


def test_sqlite_downgrade_drops_index_and_column(migration_module, monkeypatch):
    """Downgrade removes the index and column and keeps the name 'login-token' unique."""
    engine = sa.create_engine("sqlite:///:memory:")
    expires = "2038-12-31 23:59:59"
    try:
        _create_tokens(
            engine,
            [
                ("1", "login-token", "u1", None),
                # API token created under the login row's name
                ("2", "login-token", "u1", expires),
                ("3", "ci", "u1", expires),
            ],
        )

        with engine.connect() as conn:
            ctx = MigrationContext.configure(conn)
            monkeypatch.setattr(migration_module.op, "_proxy", Operations(ctx), raising=False)

            migration_module.upgrade()
            conn.commit()
            assert migration_module.INDEX_NAME in _index_names(conn)

            migration_module.downgrade()
            conn.commit()
            assert migration_module.INDEX_NAME not in _index_names(conn)

            names = dict(conn.execute(sa.text("SELECT id, name FROM tokens ORDER BY id")).all())
            assert names == {"1": "login-token", "2": "login-token-api", "3": "ci"}

            conn.execute(sa.text("INSERT INTO tokens VALUES ('4', 'x', 'u1', 'x', NULL)"))
            count = conn.execute(sa.text("SELECT COUNT(*) FROM tokens")).scalar_one()
            assert count == 4
    finally:
        engine.dispose()
