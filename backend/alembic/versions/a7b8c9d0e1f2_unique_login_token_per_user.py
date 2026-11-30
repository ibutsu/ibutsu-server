"""unique_login_token_per_user

Add a ``type`` column to tokens ('api' or 'login') and enforce at most one login
token per user with a partial unique index, so concurrent logins cannot leave
several valid login credentials behind.

Existing rows are classified by what the application did until now: login rows
were named 'login-token' and never carried an expiry, while API tokens created
through POST /user/token always carry an expiry. Rows named 'login-token' without
an expiry become type 'login'; every other row, including API tokens that happen
to be named 'login-token', becomes type 'api' and keeps its name. Remaining
duplicate login rows are removed, keeping the row with the highest id.

The partial index is supported by both PostgreSQL and SQLite.

Revision ID: a7b8c9d0e1f2
Revises: c4d5e6f7a8b9
Create Date: 2026-11-30 00:00:00.000000

"""

import logging

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision = "a7b8c9d0e1f2"
down_revision = "c4d5e6f7a8b9"
branch_labels = None
depends_on = None

logger = logging.getLogger("alembic.versions.a7b8c9d0e1f2")

INDEX_NAME = "uq_tokens_user_id_login_token"
TABLE_NAME = "tokens"
COLUMN_NAME = "type"
TYPE_API = "api"
TYPE_LOGIN = "login"
LOGIN_TOKEN_PREDICATE = sa.text(f"{COLUMN_NAME} = '{TYPE_LOGIN}'")

# Login tokens never have an expiry; API tokens always do.
_CLASSIFY_LOGIN_TOKENS_SQL = sa.text(
    """
    UPDATE tokens
    SET type = 'login'
    WHERE name = 'login-token'
      AND expires IS NULL
    """
)

# Cast ids to text so the comparison works for native UUID (PostgreSQL) and
# string-backed (SQLite) columns alike.
_DEDUPE_SQL = sa.text(
    """
    DELETE FROM tokens
    WHERE type = 'login'
      AND user_id IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM tokens newer
        WHERE newer.type = 'login'
          AND newer.user_id = tokens.user_id
          AND CAST(newer.id AS TEXT) > CAST(tokens.id AS TEXT)
      )
    """
)


def upgrade() -> None:
    """Add the type column, classify login rows, dedupe them, create the partial index."""
    logger.info("Starting migration %s", revision)
    op.add_column(
        TABLE_NAME,
        sa.Column(COLUMN_NAME, sa.Text(), nullable=False, server_default=TYPE_API),
    )
    op.execute(_CLASSIFY_LOGIN_TOKENS_SQL)
    op.execute(_DEDUPE_SQL)
    op.create_index(
        INDEX_NAME,
        TABLE_NAME,
        ["user_id"],
        unique=True,
        postgresql_where=LOGIN_TOKEN_PREDICATE,
        sqlite_where=LOGIN_TOKEN_PREDICATE,
    )


def downgrade() -> None:
    """Drop the partial unique index and the type column.

    Login rows keep their 'login-token' name, so the previous name-based logic
    still recognises them.
    """
    logger.info("Starting downgrade %s", revision)
    op.drop_index(INDEX_NAME, table_name=TABLE_NAME)
    with op.batch_alter_table(TABLE_NAME) as batch_op:
        batch_op.drop_column(COLUMN_NAME)
