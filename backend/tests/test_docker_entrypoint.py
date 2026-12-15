import importlib.util
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pytest

ENTRYPOINT_PATH = Path(__file__).parent.parent / "docker" / "entrypoint.py"
spec = importlib.util.spec_from_file_location("docker_entrypoint", str(ENTRYPOINT_PATH))
entrypoint = importlib.util.module_from_spec(spec)
spec.loader.exec_module(entrypoint)

INIT_DB = [sys.executable, "scripts/init_db.py"]


class Exec(Exception):  # noqa: N818 - control flow stand-in for os.execvp, which never returns
    def __init__(self, argv):
        super().__init__(argv)
        self.argv = argv


@pytest.fixture
def run_entrypoint(monkeypatch):
    """Run ``main`` with RUN_MIGRATIONS/INIT_DB cleared.

    Returns ``(exec_argv, subprocess_calls, stdout)``; ``exec_argv`` is None if nothing was exec'd.
    """
    monkeypatch.delenv("RUN_MIGRATIONS", raising=False)
    monkeypatch.delenv("INIT_DB", raising=False)

    def _run(args, env=None, migration_returncode=0):
        for key, value in (env or {}).items():
            monkeypatch.setenv(key, value)
        calls = []

        def fake_run(argv, **_kwargs):
            calls.append(argv)
            return SimpleNamespace(returncode=migration_returncode)

        def fake_execvp(_file, argv):
            raise Exec(argv)

        exec_argv = None
        with (
            patch.object(entrypoint.subprocess, "run", fake_run),
            patch.object(entrypoint.os, "execvp", fake_execvp),
        ):
            try:
                entrypoint.main(args)
            except Exec as exc:
                exec_argv = exc.argv
        return exec_argv, calls

    return _run


GUNICORN_BASE = entrypoint.GUNICORN


@pytest.mark.parametrize(
    ("args", "expected"),
    [
        ([], GUNICORN_BASE),
        (["--workers", "2"], [*GUNICORN_BASE, "--workers", "2"]),
        (["web"], GUNICORN_BASE),
        (["server", "--workers", "2"], [*GUNICORN_BASE, "--workers", "2"]),
        (
            ["devserver"],
            [
                "uvicorn",
                "ibutsu_server:connexion_app",
                "--host",
                "0.0.0.0",  # noqa: S104
                "--port",
                "8080",
                "--reload",
            ],
        ),
        (["dev", "--log-level", "debug"], None),
        (["migrate"], INIT_DB),
        (["init-db"], INIT_DB),
        (["legacy-ssl"], [sys.executable, "-m", "ibutsu_server", "--ssl"]),
        (
            ["celery", "--app", "x", "worker"],
            ["celery", "--app", "x", "worker"],
        ),
    ],
)
def test_command_dispatch(run_entrypoint, args, expected):
    exec_argv, calls = run_entrypoint(args)
    if expected is None:  # extra args are appended after --reload
        assert exec_argv[0] == "uvicorn"
        assert exec_argv[-3:] == ["--reload", "--log-level", "debug"]
    else:
        assert exec_argv == expected
    assert calls == []


def test_help_prints_and_does_not_exec(run_entrypoint, capsys):
    exec_argv, calls = run_entrypoint(["help"])
    assert exec_argv is None
    assert calls == []
    assert "Supported container commands" in capsys.readouterr().out


@pytest.mark.parametrize("variable", ["RUN_MIGRATIONS", "INIT_DB"])
@pytest.mark.parametrize("value", ["true", "1", "yes"])
def test_migrations_run_before_command(run_entrypoint, variable, value):
    exec_argv, calls = run_entrypoint(["web"], env={variable: value})
    assert calls == [INIT_DB]
    assert exec_argv == GUNICORN_BASE


@pytest.mark.parametrize("value", ["false", "0", "no", "", "TRUE", "truee"])
def test_migrations_skipped_for_other_values(run_entrypoint, value):
    exec_argv, calls = run_entrypoint(["web"], env={"RUN_MIGRATIONS": value})
    assert calls == []
    assert exec_argv == GUNICORN_BASE


def test_migration_failure_aborts_startup_with_its_exit_code(run_entrypoint):
    with pytest.raises(SystemExit) as excinfo:
        run_entrypoint(["web"], env={"RUN_MIGRATIONS": "true"}, migration_returncode=3)
    assert excinfo.value.code == 3


def test_missing_command_exits_127(capsys):
    with (
        patch.object(entrypoint.os, "execvp", side_effect=FileNotFoundError),
        pytest.raises(SystemExit) as excinfo,
    ):
        entrypoint.execute(["no-such-binary"])
    assert excinfo.value.code == 127
    assert "no-such-binary: command not found" in capsys.readouterr().err
