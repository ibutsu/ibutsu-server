"""Container entrypoint for the Ibutsu backend image.

The Hummingbird runtime image is distroless (no shell), so this replaces the
former ``entrypoint.sh``.  Behaviour is unchanged: optionally apply migrations,
then dispatch on the first argument.
"""

import os
import subprocess
import sys

TRUTHY = {"true", "1", "yes"}

HELP = """\
Supported container commands:

  web|server: start the production Gunicorn/Uvicorn ASGI server
  devserver:  start the development Uvicorn server with hot reload
  migrate:    run database migrations (scripts/init_db.py)
  help:       print this help message

Environment variables for deployment control:
  RUN_MIGRATIONS: set to "true" to automatically apply migrations on startup
  INIT_DB:        alias for RUN_MIGRATIONS
"""

GUNICORN = [
    "gunicorn",
    "-k",
    "uvicorn_worker.UvicornWorker",
    "-c",
    "config.py",
    "--bind",
    "0.0.0.0:8080",
    "--access-logfile",
    "-",
    "--error-logfile",
    "-",
    "ibutsu_server:connexion_app",
]


def run_migrations() -> None:
    print("Initializing database schema...", flush=True)
    returncode = subprocess.run([sys.executable, "scripts/init_db.py"], check=False).returncode
    if returncode:
        sys.exit(returncode)


def execute(argv: list[str]) -> None:
    try:
        os.execvp(argv[0], argv)  # noqa: S606 - replaces this process with the requested command
    except FileNotFoundError:
        print(f"entrypoint: {argv[0]}: command not found", file=sys.stderr)
        sys.exit(127)


def main(args: list[str]) -> None:
    if os.environ.get("RUN_MIGRATIONS") in TRUTHY or os.environ.get("INIT_DB") in TRUTHY:
        run_migrations()

    # No arguments, or leading flag: default to gunicorn with the flags appended
    if not args or args[0].startswith("-"):
        execute([*GUNICORN, *args])

    command, rest = args[0], args[1:]
    if command == "help":
        print(HELP, end="")
    elif command in ("web", "server"):
        execute([*GUNICORN, *rest])
    elif command in ("devserver", "dev"):
        host = "0.0.0.0"  # noqa: S104 - container listens on all interfaces
        uvicorn = ["uvicorn", "ibutsu_server:connexion_app", "--host", host, "--port", "8080"]
        execute([*uvicorn, "--reload", *rest])
    elif command in ("migrate", "init-db"):
        execute([sys.executable, "scripts/init_db.py"])
    elif command == "legacy-ssl":
        execute([sys.executable, "-m", "ibutsu_server", "--ssl"])
    else:
        execute(args)


if __name__ == "__main__":
    main(sys.argv[1:])
