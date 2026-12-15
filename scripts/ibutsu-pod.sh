#!/bin/bash

# Some variables
POD_NAME="ibutsu"
LOCAL_HOST="127.0.0.1"
LOCAL_PORT_BACKEND="8080"
LOCAL_PORT_FRONTEND="3000"
LOCAL_PORT_FLOWER="5555"
LOCAL_PORT_POSTGRES="5432"
LOCAL_PORT_REDIS="6379"
JWT_SECRET=$(LC_CTYPE=C tr -dc 'a-zA-Z0-9' < /dev/urandom | head -c 32)
DATA_PERSISTENT=false
DATA_VOLUMES=false
CREATE_ADMIN=false
CREATE_PROJECT=false
IMPORT_FOLDER="./.archives"
IMPORT_FILES=true
USE_IMAGES=false
DEBUG=false
DEBUG_LOG_PID=""
# Array initialization for bash arrays (needed for += operations)
POSTGRES_EXTRA_ARGS=()
REDIS_EXTRA_ARGS=()
BACKEND_EXTRA_ARGS=()
PYTHON_IMAGE=registry.access.redhat.com/ubi9/python-314:latest
# Override with REDIS_IMAGE to use a different Redis image or mirror
REDIS_IMAGE="${REDIS_IMAGE:-docker.io/library/redis:8-alpine}"

# Dev-mount containers build their environment from backend/uv.lock. UV_PROJECT_ENVIRONMENT keeps the
# venv out of the mounted ./backend so it cannot clash with a host .venv.
function dev_uv_sync() {
    echo "python -m pip install --quiet --no-cache-dir uv &&
        export UV_PROJECT_ENVIRONMENT=/tmp/venv UV_LINK_MODE=copy PATH=/tmp/venv/bin:\$PATH &&
        uv sync --locked --no-dev --no-default-groups $*"
}

# Shared environment variable arrays to reduce duplication in podman run commands
# These are populated after LOCAL_* variables are set
function init_shared_env_arrays() {
    # PostgreSQL connection environment variables
    POSTGRES_ENV_ARGS=(
        -e "POSTGRESQL_HOST=$LOCAL_HOST"
        -e "POSTGRESQL_PORT=$LOCAL_PORT_POSTGRES"
        -e POSTGRESQL_DATABASE=ibutsu
        -e POSTGRESQL_USER=ibutsu
        -e POSTGRESQL_PASSWORD=ibutsu
    )

    # Celery broker/result backend environment variables
    CELERY_ENV_ARGS=(
        -e "CELERY_BROKER_URL=redis://$LOCAL_HOST:$LOCAL_PORT_REDIS"
        -e "CELERY_RESULT_BACKEND=redis://$LOCAL_HOST:$LOCAL_PORT_REDIS"
    )

    # Common arguments for dev mode (volume mount + workdir)
    DEV_MOUNT_BACKEND_ARGS=(
        -w /mnt
        -v ./backend:/mnt/:z
    )
}

ADMIN_EMAIL="${ADMIN_EMAIL:-"admin@example.com"}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-"admin12345"}"
FLOWER_BASIC_AUTH="${ADMIN_EMAIL}:${ADMIN_PASSWORD}"

function print_usage() {
    echo "Usage: ibutsu-pod.sh [-h|--help] [-d|--data-persistent] [-v|--data-volumes] [-a|--create-admin] [-p|--create-project] [-s|--skip-import] [-f|--import-folder FOLDER] [-i|--images] [--debug] [POD_NAME]"
    echo ""
    echo "optional arguments:"
    echo "  -h, --help                 show this help message"
    echo "  -d, --data-persistent      persist the data in the containers (use this for keeping data between pod restarts)"
    echo "  -v, --data-volumes         use podman volumes to store data"
    echo "  -a, --create-admin         create an administrator (${ADMIN_EMAIL} / ${ADMIN_PASSWORD})"
    echo "  -p, --create-project       create a default project ('my-project')"
    echo "  -s, --skip-import          skip importing files from the import folder"
    echo "  -f, --import-folder        folder containing files to import (./.archives/ by default)"
    echo "  -i, --images               build and use local container images instead of runtime dev mounts"
    echo "  --debug                   show container logs while waiting for containers to start"
    echo "  POD_NAME                   the name of the pod, 'ibutsu' if omitted"
    echo ""
    echo "environment variables:"
    echo "  ADMIN_EMAIL              Administrator email (optional)"
    echo "  ADMIN_PASSWORD           Administrator password (optional)"
    echo ""
}

# Stream container logs while its startup status is being checked.
function start_debug_logs() {
    local name="$1"

    if [[ $DEBUG = true ]]; then
        echo "----- ${name} startup logs -----"
        podman logs --follow "$name" &
        DEBUG_LOG_PID=$!
    fi
}

function stop_debug_logs() {
    if [[ -n "$DEBUG_LOG_PID" ]]; then
        kill "$DEBUG_LOG_PID" 2>/dev/null || true
        wait "$DEBUG_LOG_PID" 2>/dev/null || true
        DEBUG_LOG_PID=""
    fi
}

trap stop_debug_logs EXIT

# Fail immediately if a container has exited (or been removed via --rm).
# Call from wait loops so we do not spin until timeout after a crash.
function ensure_container_running() {
    local name="$1"
    local label="${2:-$1}"

    if ! podman container exists "$name" 2>/dev/null; then
        echo ""
        echo "ERROR: ${label} container (${name}) is gone — it likely exited and was removed (--rm)."
        echo "Start the pod again and follow logs in another terminal, e.g.:"
        echo "  podman logs -f ${name}"
        exit 1
    fi

    local state
    state=$(podman inspect -f '{{.State.Status}}' "$name" 2>/dev/null || echo "unknown")
    if [[ "$state" != "running" ]]; then
        local exit_code
        exit_code=$(podman inspect -f '{{.State.ExitCode}}' "$name" 2>/dev/null || echo "?")
        echo ""
        echo "ERROR: ${label} container (${name}) is not running (state: ${state}, exit code: ${exit_code})."
        echo "----- ${name} logs -----"
        podman logs "$name" 2>/dev/null || echo "(unable to read logs)"
        echo "----- end logs -----"
        exit 1
    fi
}

# Resolve IMAGE_TAG once so it can be reused across the script
function resolve_image_tag() {
    if [[ -n "${IMAGE_TAG:-}" ]]; then
        # Respect pre-set IMAGE_TAG (from environment or caller)
        return
    fi

    local git_branch
    git_branch=$(git rev-parse --abbrev-ref HEAD 2>/dev/null | tr '/' '-') || git_branch=""

    if [[ -n "$git_branch" ]]; then
        IMAGE_TAG="$git_branch"
    else
        IMAGE_TAG="local"
    fi
}

# Function to build container images locally
function build_images() {
    echo "================================="
    echo "Building container images..."

    # Ensure IMAGE_TAG is resolved once and reused
    resolve_image_tag
    echo "Using image tag: ${IMAGE_TAG}"

    # Build backend images from the backend directory
    echo ""
    echo "Building backend images..."
    pushd backend > /dev/null || { echo "Error: Cannot change to backend directory"; exit 1; }

    echo "  Building ibutsu-backend:${IMAGE_TAG}..."
    if ! podman build -t "ibutsu-backend:${IMAGE_TAG}" -f docker/Dockerfile.backend .; then
        echo "Error: Failed to build ibutsu-backend image"
        popd > /dev/null || exit
        exit 1
    fi

    echo "  Building ibutsu-worker:${IMAGE_TAG}..."
    if ! podman build -t "ibutsu-worker:${IMAGE_TAG}" -f docker/Dockerfile.worker .; then
        echo "Error: Failed to build ibutsu-worker image"
        popd > /dev/null || exit
        exit 1
    fi

    echo "  Building ibutsu-scheduler:${IMAGE_TAG}..."
    if ! podman build -t "ibutsu-scheduler:${IMAGE_TAG}" -f docker/Dockerfile.scheduler .; then
        echo "Error: Failed to build ibutsu-scheduler image"
        popd > /dev/null || exit
        exit 1
    fi

    echo "  Building ibutsu-flower:${IMAGE_TAG}..."
    if ! podman build -t "ibutsu-flower:${IMAGE_TAG}" -f docker/Dockerfile.flower .; then
        echo "Error: Failed to build ibutsu-flower image"
        popd > /dev/null || exit
        exit 1
    fi

    popd > /dev/null || exit

    # Build frontend image from the frontend directory
    echo ""
    echo "Building frontend image..."
    pushd frontend > /dev/null || { echo "Error: Cannot change to frontend directory"; exit 1; }

    echo "  Building ibutsu-frontend:${IMAGE_TAG}..."
    if ! podman build -t "ibutsu-frontend:${IMAGE_TAG}" -f docker/Dockerfile.frontend .; then
        echo "Error: Failed to build ibutsu-frontend image"
        popd > /dev/null || exit
        exit 1
    fi

    popd > /dev/null || exit

    echo ""
    echo "All images built successfully!"
    echo "================================="
}

# Parse the arguments
i=1
while [[ $i -le $# ]]; do
    case "${!i}" in
        -d|--data-persistent)
            DATA_PERSISTENT=true
            ;;
        -v|--data-volumes)
            DATA_VOLUMES=true
            ;;
        -a|--create-admin)
            CREATE_ADMIN=true
            ;;
        -p|--create-project)
            CREATE_PROJECT=true
            ;;
        -s|--skip-import)
            IMPORT_FILES=false
            ;;
        -i|--images)
            USE_IMAGES=true
            ;;
        --debug)
            DEBUG=true
            ;;
        -f|--import-folder)
            ((i++))
            if [[ $i -le $# ]]; then
                IMPORT_FOLDER="${!i}"
            else
                echo "Error: Missing argument for --import-folder"
                print_usage
                exit 1
            fi
            ;;
        -h|--help)
            print_usage
            exit 0
            ;;
        -*)
            echo "Unknown option: ${!i}"
            print_usage
            exit 1
            ;;
        *)
            POD_NAME="${!i}"
            ;;
    esac
    ((i++))
done

for TOOL in jq curl podman tr fold head cut; do
    if ! command -v "$TOOL" &> /dev/null; then
        echo "Error: $TOOL is required but not installed."
        exit 1
    fi
done

# Check this is being run in the correct directory
# Check this is being run in the correct directory
if [[ ! -d "backend" ]] || [[ ! -d "frontend" ]]; then
    echo "This script needs to be run from the root of the project"
    exit 1
fi

# Initialize shared environment variable arrays
init_shared_env_arrays

# Build images if --images flag is set
if [[ $USE_IMAGES = true ]]; then
    resolve_image_tag
    build_images
fi

# If the data is persistent, check if there's a JWT secret in a file, or save it
if [[ $DATA_PERSISTENT = true ]]; then
    if [[ ! -f ".jwtsecret" ]]; then
        echo "$JWT_SECRET" > .jwtsecret
    else
        JWT_SECRET=$(<.jwtsecret)
    fi
fi

# Persist the data
if [[ $DATA_PERSISTENT = true ]]; then
    POSTGRES_EXTRA_ARGS+=(-e PGDATA=/var/lib/postgres/data/pgdata)
    if [[ $DATA_VOLUMES = true ]]; then
        podman volume exists postgres-data > /dev/null
        PG_VOLUME_EXISTS=$?
        podman volume exists redis-data > /dev/null
        RD_VOLUME_EXISTS=$?
        if [[ $PG_VOLUME_EXISTS -eq 1 ]]; then
            podman volume create postgres-data > /dev/null
        fi
        if [[ $RD_VOLUME_EXISTS -eq 1 ]]; then
            podman volume create redis-data > /dev/null
        fi
        POSTGRES_EXTRA_ARGS+=(-v postgres-data:/var/lib/postgres/data:Z)
        REDIS_EXTRA_ARGS+=(-v redis-data:/data:Z)
    else
        POSTGRES_EXTRA_ARGS+=(-v ./.postgres-data:/var/lib/postgres/data:Z)
        REDIS_EXTRA_ARGS+=(-v ./.redis-data:/data:Z)
    fi
    if [[ ! -d ".postgres-data" ]]; then
        mkdir .postgres-data
    fi
    if [[ ! -d ".redis-data" ]]; then
        mkdir .redis-data
    fi
fi

# Mount custom PostgreSQL logging configuration (logs to stderr instead of collector files)
POSTGRES_CFG_PATH="${PWD}/scripts/configs/postgres-cfg"
if [[ -d "$POSTGRES_CFG_PATH" ]]; then
    POSTGRES_EXTRA_ARGS+=(-v "${POSTGRES_CFG_PATH}:/opt/app-root/src/postgresql-cfg:Z")
fi

# Create the administrator
if [[ $CREATE_ADMIN = true ]]; then
    BACKEND_EXTRA_ARGS+=(-e "IBUTSU_SUPERADMIN_EMAIL=${ADMIN_EMAIL}" -e "IBUTSU_SUPERADMIN_PASSWORD=${ADMIN_PASSWORD}" -e IBUTSU_SUPERADMIN_NAME=Administrator)
fi

# Print out a quick summary of actions
echo "Summary of actions:"
if [[ $USE_IMAGES = true ]]; then
    echo "  Building and using local container images"
else
    echo "  Using runtime dev mounts (no image builds)"
fi
if [[ $DATA_PERSISTENT = true ]]; then
    if [[ $DATA_VOLUMES = true ]]; then
        echo "  Using volumes for persistent storage"
    else
        echo "  Using directories for persistent storage"
    fi
fi
if [[ $CREATE_ADMIN = true ]]; then
    echo "  Administrator will be created"
fi
if [[ $CREATE_PROJECT = true ]]; then
    echo "  Project will be created"
fi
if [[ $IMPORT_FILES = true ]]; then
    echo "  Files will be imported from ${IMPORT_FOLDER}"
fi
if [[ -d "$POSTGRES_CFG_PATH" ]]; then
    echo "  Custom PostgreSQL logging configuration enabled (stderr logging)"
fi
echo "Stop the pod by running: 'podman pod rm -f ${POD_NAME}'"
echo ""

# Get the pods up and running
echo -n "Creating ibutsu pod:    "
podman pod create -p $LOCAL_PORT_BACKEND:$LOCAL_PORT_BACKEND -p $LOCAL_PORT_FRONTEND:$LOCAL_PORT_FRONTEND -p $LOCAL_PORT_FLOWER:$LOCAL_PORT_FLOWER --name "$POD_NAME"

echo "================================="
echo -n "Adding postgres to the pod:    "
podman run -dt \
    --rm \
    --replace \
    --pod "$POD_NAME" \
    -e POSTGRESQL_USER=ibutsu \
    -e POSTGRESQL_DATABASE=ibutsu \
    -e POSTGRESQL_PASSWORD=ibutsu \
    "${POSTGRES_EXTRA_ARGS[@]}" \
    --name ibutsu-postgres \
    registry.redhat.io/rhel8/postgresql-15

start_debug_logs ibutsu-postgres
echo -n "Waiting for postgres to respond: "
POSTGRES_WAIT=0
POSTGRES_TIMEOUT=120
until podman exec ibutsu-postgres pg_isready -h "$LOCAL_HOST" -p "$LOCAL_PORT_POSTGRES" -U ibutsu &>/dev/null; do
    ensure_container_running ibutsu-postgres "PostgreSQL"
    echo -n ' .'
    sleep 1
    POSTGRES_WAIT=$((POSTGRES_WAIT + 1))
    if [ $POSTGRES_WAIT -ge $POSTGRES_TIMEOUT ]; then
        echo ""
        echo "ERROR: PostgreSQL failed to start within ${POSTGRES_TIMEOUT}s. Container logs:"
        echo "----- ibutsu-postgres logs -----"
        podman logs ibutsu-postgres 2>/dev/null || echo "(unable to read logs)"
        echo "----- end logs -----"
        exit 1
    fi
done
stop_debug_logs
echo " postgres up."

echo "================================="
echo -n "Adding redis to the pod:    "
podman run -dt \
    --rm \
    --replace \
    --pod "$POD_NAME" \
    "${REDIS_EXTRA_ARGS[@]}" \
    --name ibutsu-redis \
    "$REDIS_IMAGE"

start_debug_logs ibutsu-redis
echo -n "Waiting for redis to respond: "
REDIS_WAIT=0
REDIS_TIMEOUT=60
until podman exec ibutsu-redis redis-cli ping 2>/dev/null | grep -q PONG; do
    ensure_container_running ibutsu-redis "Redis"
    echo -n ' .'
    sleep 1
    REDIS_WAIT=$((REDIS_WAIT + 1))
    if [ $REDIS_WAIT -ge $REDIS_TIMEOUT ]; then
        echo ""
        echo "ERROR: Redis failed to start within ${REDIS_TIMEOUT}s. Container logs:"
        echo "----- ibutsu-redis logs -----"
        podman logs ibutsu-redis 2>/dev/null || echo "(unable to read logs)"
        echo "----- end logs -----"
        exit 1
    fi
done
stop_debug_logs
echo " redis up."

echo "================================="
echo -n "Adding backend to the pod:    "
# https://docs.sqlalchemy.org/en/20/changelog/migration_20.html#migration-to-2-0-step-two-turn-on-removedin20warnings
if [[ $USE_IMAGES = true ]]; then
    # Use pre-built image with entrypoint handling migrations when RUN_MIGRATIONS=true
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-backend \
        -e JWT_SECRET="$JWT_SECRET" \
        -e PYTHONUNBUFFERED=1 \
        "${POSTGRES_ENV_ARGS[@]}" \
        "${CELERY_ENV_ARGS[@]}" \
        -e SQLALCHEMY_WARN_20=1 \
        -e RUN_MIGRATIONS=true \
        "${BACKEND_EXTRA_ARGS[@]}" \
        "ibutsu-backend:${IMAGE_TAG}"
else
    # Use runtime dev mount with pip install
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-backend \
        -e JWT_SECRET="$JWT_SECRET" \
        -e PYTHONUNBUFFERED=1 \
        "${POSTGRES_ENV_ARGS[@]}" \
        "${CELERY_ENV_ARGS[@]}" \
        -e SQLALCHEMY_WARN_20=1 \
        "${BACKEND_EXTRA_ARGS[@]}" \
        "${DEV_MOUNT_BACKEND_ARGS[@]}" \
        $PYTHON_IMAGE \
        /bin/bash -c "$(dev_uv_sync --group server --group migrations) &&
                      ls -lh /mnt &&
                      echo 'Initializing database schema...' &&
                      python scripts/init_db.py &&
                      echo 'Starting backend server...' &&
                      uvicorn ibutsu_server:connexion_app --host 0.0.0.0 --port 8080 --reload --workers 1"
fi

start_debug_logs ibutsu-backend
echo -n "Waiting for backend to respond: "
sleep 5
BACKEND_WAIT=0
BACKEND_TIMEOUT=600
until curl --output /dev/null --silent --head --fail http://$LOCAL_HOST:$LOCAL_PORT_BACKEND; do
  ensure_container_running ibutsu-backend "Backend"
  echo -n ' .'
  sleep 2
  BACKEND_WAIT=$((BACKEND_WAIT + 2))
  if [ $BACKEND_WAIT -ge $BACKEND_TIMEOUT ]; then
    echo ""
    echo "ERROR: Backend failed to start within ${BACKEND_TIMEOUT}s. Container logs:"
    echo "----- ibutsu-backend logs -----"
    podman logs ibutsu-backend 2>/dev/null || echo "(unable to read logs — container may have been removed)"
    echo "----- end logs -----"
    exit 1
  fi
done
stop_debug_logs
echo " backend up."


# Note the COLUMNS=80 env var is for https://github.com/celery/celery/issues/5761
echo "================================="
echo -n "Adding celery worker to the pod:    "
if [[ $USE_IMAGES = true ]]; then
    # Use pre-built image
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-worker \
        -e COLUMNS=80 \
        "${POSTGRES_ENV_ARGS[@]}" \
        "${CELERY_ENV_ARGS[@]}" \
        "ibutsu-worker:${IMAGE_TAG}"
else
    # Use runtime dev mount with pip install
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-worker \
        -e COLUMNS=80 \
        "${POSTGRES_ENV_ARGS[@]}" \
        "${CELERY_ENV_ARGS[@]}" \
        "${DEV_MOUNT_BACKEND_ARGS[@]}" \
        $PYTHON_IMAGE \
        /bin/bash -c "$(dev_uv_sync --group server --group worker) &&
                        celery --app ibutsu_server:worker_app --no-color worker --events"
fi

start_debug_logs ibutsu-worker
echo -n "Waiting for celery to respond: "
sleep 5
CELERY_WAIT=0
CELERY_TIMEOUT=600
until podman exec ibutsu-worker celery inspect ping 2>/dev/null | grep -q pong; do
    ensure_container_running ibutsu-worker "Celery worker"
    echo -n ' .'
    sleep 2
    CELERY_WAIT=$((CELERY_WAIT + 2))
    if [ $CELERY_WAIT -ge $CELERY_TIMEOUT ]; then
        echo ""
        echo "ERROR: Celery worker failed to respond within ${CELERY_TIMEOUT}s. Container logs:"
        echo "----- ibutsu-worker logs -----"
        podman logs ibutsu-worker 2>/dev/null || echo "(unable to read logs — container may have been removed)"
        echo "----- end logs -----"
        exit 1
    fi
done
stop_debug_logs
echo " celery worker up."


echo "================================="
echo -n "Adding celery scheduler to the pod:    "
if [[ $USE_IMAGES = true ]]; then
    # Use pre-built image
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-scheduler \
        -e COLUMNS=80 \
        "${POSTGRES_ENV_ARGS[@]}" \
        "${CELERY_ENV_ARGS[@]}" \
        "ibutsu-scheduler:${IMAGE_TAG}"
else
    # Use runtime dev mount with pip install
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-scheduler \
        -e COLUMNS=80 \
        "${POSTGRES_ENV_ARGS[@]}" \
        "${CELERY_ENV_ARGS[@]}" \
        "${DEV_MOUNT_BACKEND_ARGS[@]}" \
        $PYTHON_IMAGE \
        /bin/bash -c "$(dev_uv_sync --group server) &&
                        celery --app ibutsu_server:scheduler_app beat --loglevel=info"
fi

start_debug_logs ibutsu-scheduler
if [[ $DEBUG = true ]]; then
    sleep 5
    ensure_container_running ibutsu-scheduler "Celery scheduler"
    stop_debug_logs
fi
echo "done."


echo "================================="
echo -n "Adding flower to the pod:    "
if [[ $USE_IMAGES = true ]]; then
    # Use pre-built image
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-flower \
        -e CELERY_BROKER_URL=redis://$LOCAL_HOST:$LOCAL_PORT_REDIS \
        -e FLOWER_BASIC_AUTH="${FLOWER_BASIC_AUTH}" \
        "ibutsu-flower:${IMAGE_TAG}"
else
    # Use runtime dev mount with pip install
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-flower \
        -e CELERY_BROKER_URL=redis://$LOCAL_HOST:$LOCAL_PORT_REDIS \
        -e FLOWER_BASIC_AUTH="${FLOWER_BASIC_AUTH}" \
        "${DEV_MOUNT_BACKEND_ARGS[@]}" \
        $PYTHON_IMAGE \
        /bin/bash -c "$(dev_uv_sync --group flower) &&
                        celery --app=ibutsu_server.celery_utils:flower_app flower --port=5555 --enable_events=True"
fi

start_debug_logs ibutsu-flower
if [[ $DEBUG = true ]]; then
    echo -n "Waiting for flower to respond: "
    FLOWER_WAIT=0
    FLOWER_TIMEOUT=120
    until curl --connect-timeout 2 --max-time 5 --output /dev/null --silent --fail \
        --user "$FLOWER_BASIC_AUTH" "http://$LOCAL_HOST:$LOCAL_PORT_FLOWER"; do
        ensure_container_running ibutsu-flower "Flower"
        echo -n ' .'
        sleep 1
        FLOWER_WAIT=$((FLOWER_WAIT + 1))
        if [ $FLOWER_WAIT -ge $FLOWER_TIMEOUT ]; then
            echo ""
            echo "ERROR: Flower failed to start within ${FLOWER_TIMEOUT}s. Container logs:"
            echo "----- ibutsu-flower logs -----"
            podman logs ibutsu-flower 2>/dev/null || echo "(unable to read logs — container may have been removed)"
            echo "----- end logs -----"
            exit 1
        fi
    done
    stop_debug_logs
    echo " flower up."
else
    echo "done."
fi


if [[ $CREATE_PROJECT = true ]]; then
    echo "Creating default projects... "
    LOGIN_TOKEN=$(curl --no-progress-meter --header "Content-Type: application/json" \
        --request POST \
        --data "{\"email\": \"${ADMIN_EMAIL}\", \"password\": \"${ADMIN_PASSWORD}\"}" \
        http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/login | jq -r '.token')

    # Create first project
    echo -n "  Creating my-project-1... "
    PROJECT_ID_1=$(curl --no-progress-meter --header "Content-Type: application/json" \
    --header "Authorization: Bearer ${LOGIN_TOKEN}" \
    --request POST \
    --data '{"name": "my-project-1", "title": "My Project 1"}' \
    http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/project | jq -r '.id')
    echo "done (ID: ${PROJECT_ID_1})"

    # Create second project
    echo -n "  Creating my-project-2... "
    PROJECT_ID_2=$(curl --no-progress-meter --header "Content-Type: application/json" \
    --header "Authorization: Bearer ${LOGIN_TOKEN}" \
    --request POST \
    --data '{"name": "my-project-2", "title": "My Project 2"}' \
    http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/project | jq -r '.id')
    echo "done (ID: ${PROJECT_ID_2})"

    echo "Projects created"


    # Import files if requested and projects were created
    if [[ $IMPORT_FILES = true ]] &&
        [[ -n "$PROJECT_ID_1" ]] &&
        [[ -n "$PROJECT_ID_2" ]] &&
        [[ -n "$LOGIN_TOKEN" ]]; then
        echo "Importing files from: ${IMPORT_FOLDER}"

        # Initialize counters for successful and failed imports
        SUCCESSFUL_IMPORTS_1=0
        FAILED_IMPORTS_1=0
        SUCCESSFUL_IMPORTS_2=0
        FAILED_IMPORTS_2=0

        # Track first imported file per project for component extraction
        FIRST_IMPORT_ID_1=""
        FIRST_IMPORT_ID_2=""

        # Check if the import folder exists
        if [[ ! -d "$IMPORT_FOLDER" ]]; then
            echo "Import folder not found: ${IMPORT_FOLDER}"
        else
            # Get list of files in the import folder, sorted by modification time
            # Using find with null-terminated strings for safe handling of paths with spaces
            FILES_ARRAY=()
            while IFS= read -r -d '' file; do
                FILES_ARRAY+=("$file")
            done < <(find "$IMPORT_FOLDER" -maxdepth 1 -name "*.tar.gz" -type f -printf '%T@\t%p\0' 2>/dev/null | sort -zrn | cut -z -f2-)

            FILE_COUNT=${#FILES_ARRAY[@]}

            if [[ $FILE_COUNT -eq 0 ]]; then
                echo "No files found in the import folder: ${IMPORT_FOLDER}"
            else
                echo "Found ${FILE_COUNT} files to import"

                # Alternate between projects based on sorted date
                for i in "${!FILES_ARRAY[@]}"; do
                    FILE="${FILES_ARRAY[$i]}"

                    # Alternate between projects (even indices go to project 1, odd to project 2)
                    if (( i % 2 == 0 )); then
                        CURRENT_PROJECT_ID="$PROJECT_ID_1"
                        PROJECT_NAME="my-project-1"
                    else
                        CURRENT_PROJECT_ID="$PROJECT_ID_2"
                        PROJECT_NAME="my-project-2"
                    fi

                    echo -n "Importing ${FILE} to ${PROJECT_NAME}... "

                    # Verify backend is still responsive before uploading; abort early if it is down.
                    # A silent worker crash (e.g. uvicorn worker dying and not being restarted)
                    # would leave the listening socket open but unresponsive; this catches that case.
                    if ! curl --output /dev/null --silent --head --max-time 10 \
                        http://$LOCAL_HOST:$LOCAL_PORT_BACKEND; then
                        echo ""
                        echo "ERROR: Backend is not responding before import of ${FILE}. Aborting import loop."
                        break
                    fi

                    # Submit the file for import.
                    # -H "Expect:" disables the Expect: 100-continue negotiation to avoid a known
                    # uvicorn/starlette stall where the server sends 100 Continue but then drops
                    # the connection without sending the final response under load.
                    # --max-time 120 prevents curl from hanging indefinitely if the server crashes.
                    if ! IMPORT_RESPONSE=$(curl --no-progress-meter \
                        --max-time 120 \
                        -H "Expect:" \
                        --header "Authorization: Bearer ${LOGIN_TOKEN}" \
                        --request POST \
                        --form "importFile=@${FILE}" \
                        --form "project=${CURRENT_PROJECT_ID}" \
                        http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/import); then
                        echo "Failed to submit import for ${FILE} (curl exit code: $?)."
                        echo "import response: ${IMPORT_RESPONSE}"

                        if (( i % 2 == 0 )); then
                            ((FAILED_IMPORTS_1++))
                        else
                            ((FAILED_IMPORTS_2++))
                        fi
                        continue
                    fi

                    IMPORT_ID=$(echo "${IMPORT_RESPONSE}" | jq -r '.id')
                    IMPORT_STATUS=$(echo "${IMPORT_RESPONSE}" | jq -r '.status')

                    if [[ -z "$IMPORT_ID" || "$IMPORT_ID" == "null" ]]; then
                        echo "Failed to get import ID."
                        if (( i % 2 == 0 )); then
                            ((FAILED_IMPORTS_1++))
                        else
                            ((FAILED_IMPORTS_2++))
                        fi
                        continue
                    else
                        # Wait for import to complete with a retry limit.
                        # Each archive can take several seconds to process under load;
                        # 60 retries at 2s each = up to 120 seconds per file.
                        RETRY_COUNT=0
                        MAX_RETRIES=60
                        while [[ ("${IMPORT_STATUS}" == pending || "${IMPORT_STATUS}" == running) && ${RETRY_COUNT} -lt ${MAX_RETRIES} ]]; do
                            IMPORT_STATUS=$(curl --no-progress-meter \
                                --max-time 30 \
                                --header "Authorization: Bearer ${LOGIN_TOKEN}" \
                                http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/import/"${IMPORT_ID}" | jq -r '.status')

                            # Increment retry counter
                            ((RETRY_COUNT++))

                            # Wait before checking again
                            sleep 2
                            echo -n " ."
                        done
                    fi

                    # Check if we hit the retry limit
                    if [[ $RETRY_COUNT -ge $MAX_RETRIES ]]; then
                        echo "timed out after ${MAX_RETRIES} attempts."
                        if (( i % 2 == 0 )); then
                            ((FAILED_IMPORTS_1++))
                        else
                            ((FAILED_IMPORTS_2++))
                        fi
                    fi

                    if [[ "$IMPORT_STATUS" == "done" ]]; then
                        echo " completed."
                        if (( i % 2 == 0 )); then
                            ((SUCCESSFUL_IMPORTS_1++))
                            # Track first successful import for project 1
                            if [[ -z "$FIRST_IMPORT_ID_1" ]]; then
                                FIRST_IMPORT_ID_1="$IMPORT_ID"
                            fi
                        else
                            ((SUCCESSFUL_IMPORTS_2++))
                            # Track first successful import for project 2
                            if [[ -z "$FIRST_IMPORT_ID_2" ]]; then
                                FIRST_IMPORT_ID_2="$IMPORT_ID"
                            fi
                        fi
                    fi
                done
            fi
        fi
        # Get runs count from both projects
        RUNS_COUNT_1=$(curl --no-progress-meter --header "Authorization: Bearer ${LOGIN_TOKEN}" \
            "http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/run?filter=project_id=${PROJECT_ID_1}&page_size=1" 2>/dev/null | jq -r '.pagination.totalItems // 0')
        RUNS_COUNT_2=$(curl --no-progress-meter --header "Authorization: Bearer ${LOGIN_TOKEN}" \
            "http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/run?filter=project_id=${PROJECT_ID_2}&page_size=1" 2>/dev/null | jq -r '.pagination.totalItems // 0')
        TOTAL_RUNS=$((RUNS_COUNT_1 + RUNS_COUNT_2))
        echo "Total runs in the database: ${TOTAL_RUNS}"
        echo ""
        echo "Import Summary:"
        echo "  my-project-1: ${SUCCESSFUL_IMPORTS_1} successful, ${FAILED_IMPORTS_1} failed"
        echo "  my-project-2: ${SUCCESSFUL_IMPORTS_2} successful, ${FAILED_IMPORTS_2} failed"
        echo "  Total: $((SUCCESSFUL_IMPORTS_1 + SUCCESSFUL_IMPORTS_2)) successful, $((FAILED_IMPORTS_1 + FAILED_IMPORTS_2)) failed"
    fi

    # Helper function to make API POST requests with JSON
    api_post() {
        local endpoint=$1
        local data=$2
        local response
        response=$(curl --no-progress-meter --fail-with-body \
            --header "Content-Type: application/json" \
            --header "Authorization: Bearer ${LOGIN_TOKEN}" \
            --request POST \
            --data "$data" \
            "http://$LOCAL_HOST:$LOCAL_PORT_BACKEND${endpoint}" 2>&1)
        local exit_code=$?
        if [[ $exit_code -ne 0 ]]; then
            echo "API POST error (${endpoint}): ${response}" >&2
        fi
        echo "$response"
        return $exit_code
    }

    # Helper function to make API PUT requests with JSON
    api_put() {
        local endpoint=$1
        local data=$2
        local response
        response=$(curl --no-progress-meter --fail-with-body \
            --header "Content-Type: application/json" \
            --header "Authorization: Bearer ${LOGIN_TOKEN}" \
            --request PUT \
            --data "$data" \
            "http://$LOCAL_HOST:$LOCAL_PORT_BACKEND${endpoint}" 2>&1)
        local exit_code=$?
        if [[ $exit_code -ne 0 ]]; then
            echo "API PUT error (${endpoint}): ${response}" >&2
        fi
        echo "$response"
        return $exit_code
    }

    # Helper function to make API GET requests
    api_get() {
        local endpoint=$1
        local response
        response=$(curl --no-progress-meter --fail-with-body \
            --header "Authorization: Bearer ${LOGIN_TOKEN}" \
            "http://$LOCAL_HOST:$LOCAL_PORT_BACKEND${endpoint}" 2>&1)
        local exit_code=$?
        if [[ $exit_code -ne 0 ]]; then
            echo "API GET error (${endpoint}): ${response}" >&2
        fi
        echo "$response"
        return $exit_code
    }

    # Helper function to create a widget config
    create_widget_config() {
        local dashboard_id=$1
        local project_id=$2
        local title=$3
        local widget_type=$4
        local params=$5
        local config_type=${6:-widget}

        # Build JSON payload, handling empty dashboard_id
        local json_payload
        if [[ -z "$dashboard_id" ]]; then
            json_payload="{\"project_id\": \"${project_id}\", \
              \"title\": \"${title}\", \
              \"type\": \"${config_type}\", \
              \"widget\": \"${widget_type}\", \
              \"params\": ${params}}"
        else
            json_payload="{\"dashboard_id\": \"${dashboard_id}\", \
              \"project_id\": \"${project_id}\", \
              \"title\": \"${title}\", \
              \"type\": \"${config_type}\", \
              \"widget\": \"${widget_type}\", \
              \"params\": ${params}}"
        fi

        api_post "/api/widget-config" "$json_payload" | jq -r '.id'
    }

    # Function to extract component from first imported run for a project
    get_component_from_import() {
        local import_id=$1
        local project_id=$2

        # Get the import details to find the run
        local import_data
        import_data=$(api_get "/api/import/${import_id}")
        local run_id
        run_id=$(echo "$import_data" | jq -r '.data.run_id // empty')

        if [[ -n "$run_id" ]]; then
            # Get the run details
            local run_data
            run_data=$(api_get "/api/run/${run_id}")
            local component
            component=$(echo "$run_data" | jq -r '.component // empty')
            if [[ -n "$component" && "$component" != "null" ]]; then
                echo "$component"
                return 0
            fi
        fi

        # Fallback: try to get component from first run in project
        local runs_data
        runs_data=$(api_get "/api/run?filter=project_id=${project_id}&page_size=1")
        local component
        component=$(echo "$runs_data" | jq -r '.runs[0].component // empty' 2>/dev/null)

        if [[ -n "$component" && "$component" != "null" ]]; then
            echo "$component"
        else
            echo ""
        fi
    }

    # Function to create widget configurations for a project
    create_widgets_for_project() {
        local PROJECT_ID=$1
        local PROJECT_NAME=$2
        local FIRST_IMPORT_ID=$3

        echo "Creating widgets for ${PROJECT_NAME}..."

        # Create first widget config - Jenkins Jobs View
        JENKINS_JOBS_VIEW=$(create_widget_config "" "$PROJECT_ID" "Jenkins Jobs" "jenkins-job-view" "{}" "view")
        if [[ -n "$JENKINS_JOBS_VIEW" && "$JENKINS_JOBS_VIEW" != "null" ]]; then
            echo "  Jenkins Jobs ID: ${JENKINS_JOBS_VIEW}"
        else
            echo "  Warning: Failed to create Jenkins Jobs view"
        fi

        # Create second widget config - Jenkins analysis View
        JENKINS_ANALYSIS_VIEW=$(create_widget_config "" "$PROJECT_ID" "Jenkins Analysis" "jenkins-analysis-view" "{}" "view")
        if [[ -n "$JENKINS_ANALYSIS_VIEW" && "$JENKINS_ANALYSIS_VIEW" != "null" ]]; then
            echo "  Jenkins Analysis ID: ${JENKINS_ANALYSIS_VIEW}"
        else
            echo "  Warning: Failed to create Jenkins Analysis view"
        fi

        # create a dashboard
        echo "  Creating dashboard for ${PROJECT_NAME}... "
        DASHBOARD_ID=$(api_post "/api/dashboard" \
            "{\"description\": \"Auto Dashboard\", \"title\": \"Auto Dashboard\", \"project_id\": \"${PROJECT_ID}\"}" | jq -r '.id')

        if [[ -z "$DASHBOARD_ID" ]]; then
            echo "  Failed to create dashboard for ${PROJECT_NAME}."
        else
            echo "  Dashboard created with ID: ${DASHBOARD_ID}"

            # set dashboard as default for the project
            PROJECT_PUT=$(api_put "/api/project/${PROJECT_ID}" \
                "{\"default_dashboard_id\": \"${DASHBOARD_ID}\"}" | jq -r '.default_dashboard_id')
            if [[ "$PROJECT_PUT" != "$DASHBOARD_ID" ]]; then
                echo "  Failed to set dashboard as default for ${PROJECT_NAME}."
            else
                echo "  Dashboard set as default for ${PROJECT_NAME}."
            fi

            # Add widgets to the dashboard
            echo "  Adding widgets to the dashboard..."

            # Get component from first imported file for this project
            RUN_COMPONENT=""
            if [[ -n "$FIRST_IMPORT_ID" ]]; then
                RUN_COMPONENT=$(get_component_from_import "$FIRST_IMPORT_ID" "$PROJECT_ID")
            fi

            if [[ -z "$RUN_COMPONENT" ]]; then
                echo "  Warning: No component found for ${PROJECT_NAME}, widgets may not display data correctly"
                RUN_COMPONENT="unknown"
            else
                echo "  Using component from first import: ${RUN_COMPONENT}"
            fi

            FILTERED_HEATMAP=$(create_widget_config "$DASHBOARD_ID" "$PROJECT_ID" "FilteredHeatmap" "filter-heatmap" \
                "{\"filters\": \"component=${RUN_COMPONENT}\", \"group_field\": \"component\", \"builds\": 10}")
            echo "    Filtered Heatmap ID: ${FILTERED_HEATMAP}"

            RUN_AGGREGATOR=$(create_widget_config "$DASHBOARD_ID" "$PROJECT_ID" "Run Aggregation" "run-aggregator" \
                "{\"group_field\": \"env\", \"weeks\": 52}")
            echo "    Run Aggregator ID: ${RUN_AGGREGATOR}"

            RESULT_SUMMARY=$(create_widget_config "$DASHBOARD_ID" "$PROJECT_ID" "Result Summary" "result-summary" "{}")
            echo "    Result Summary ID: ${RESULT_SUMMARY}"

            RESULT_AGGREGATOR=$(create_widget_config "$DASHBOARD_ID" "$PROJECT_ID" "Result Aggregation" "result-aggregator" \
                "{\"group_field\": \"metadata.assignee\", \"days\": 360, \"additional_filters\": \"env*stage_proxy;stage\"}")
            echo "    Result Aggregator ID: ${RESULT_AGGREGATOR}"
        fi
    }

    # Create widgets for both projects
    create_widgets_for_project "${PROJECT_ID_1}" "my-project-1" "${FIRST_IMPORT_ID_1}"
    create_widgets_for_project "${PROJECT_ID_2}" "my-project-2" "${FIRST_IMPORT_ID_2}"

    # Create additional users and assign them to both projects
    echo "Creating 5 additional admin users..."
    for i in {1..5}
    do
        # Create the user
        USER_ID=$(curl --no-progress-meter --header "Content-Type: application/json" \
            --header "Authorization: Bearer ${LOGIN_TOKEN}" \
            --request POST \
            --data "{\"email\": \"extrauser${i}@example.com\", \"password\": \"${ADMIN_PASSWORD}\", \"is_active\": true, \"is_superadmin\": true, \"name\": \"Extra User ${i}\"}" \
            http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/admin/user | jq -r '.id')

        # Add user to both projects by updating the user
        curl --no-progress-meter --header "Content-Type: application/json" \
            --header "Authorization: Bearer ${LOGIN_TOKEN}" \
            --request PUT \
            --data "{\"projects\": [{\"id\": \"${PROJECT_ID_1}\"}, {\"id\": \"${PROJECT_ID_2}\"}]}" \
            http://$LOCAL_HOST:$LOCAL_PORT_BACKEND/api/admin/user/"${USER_ID}" > /dev/null

        echo "  Created user extrauser${i}@example.com with password admin12345 and added to both projects"
    done

fi

echo "================================="
echo -n "Adding frontend to the pod:    "
if [[ $USE_IMAGES = true ]]; then
    # Use pre-built image - override CMD to serve on the configured port
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-frontend \
        -e REACT_APP_SERVER_URL="http://${LOCAL_HOST}:${LOCAL_PORT_BACKEND}/api" \
        "ibutsu-frontend:${IMAGE_TAG}" \
        serve -s build -l "tcp://0.0.0.0:${LOCAL_PORT_FRONTEND}"
else
    # Use runtime dev mount with yarn install
    podman run -d \
        --rm \
        --replace \
        --pod "$POD_NAME" \
        --name ibutsu-frontend \
        -w /mnt \
        -v ./frontend:/mnt/:Z \
        "node:$(cut -d 'v' -f 2 < './frontend/.nvmrc')" \
        /bin/bash -c "corepack enable &&
            yarn install &&
            CI=1 yarn devserver"
fi

start_debug_logs ibutsu-frontend
echo -n "Waiting for frontend to respond: "
FRONTEND_WAIT=0
FRONTEND_TIMEOUT=600
until curl --output /dev/null --silent --head --fail http://$LOCAL_HOST:$LOCAL_PORT_FRONTEND; do
  ensure_container_running ibutsu-frontend "Frontend"
  printf ' .'
  sleep 5
  FRONTEND_WAIT=$((FRONTEND_WAIT + 5))
  if [ $FRONTEND_WAIT -ge $FRONTEND_TIMEOUT ]; then
    echo ""
    echo "ERROR: Frontend failed to start within ${FRONTEND_TIMEOUT}s. Container logs:"
    echo "----- ibutsu-frontend logs -----"
    podman logs ibutsu-frontend 2>/dev/null || echo "(unable to read logs — container may have been removed)"
    echo "----- end logs -----"
    exit 1
  fi
done
stop_debug_logs
echo " frontend available."

echo "Ibutsu has been deployed into the pod: ${POD_NAME}."
echo "  Frontend URL: http://$LOCAL_HOST:$LOCAL_PORT_FRONTEND"
echo "  Backend URL: http://$LOCAL_HOST:$LOCAL_PORT_BACKEND"
echo "  Flower URL: http://$LOCAL_HOST:$LOCAL_PORT_FLOWER"
echo "      Flower Basic Auth: ${FLOWER_BASIC_AUTH}"

if [[ $CREATE_ADMIN = true ]]; then
    echo "  Admin user: ${ADMIN_EMAIL} / ${ADMIN_PASSWORD}"
fi

# If the projects were created, print the project IDs and import results
if [[ $CREATE_PROJECT = true ]]; then
    echo "  Project 1 ID: ${PROJECT_ID_1}"
    echo "  Project 2 ID: ${PROJECT_ID_2}"
    echo "  JWT Bearer Token: ${LOGIN_TOKEN}"

    if [[ $IMPORT_FILES = true ]]; then
        echo ""
        echo "  Import results for my-project-1:"
        if [[ -n "$SUCCESSFUL_IMPORTS_1" ]] && [[ "$SUCCESSFUL_IMPORTS_1" -gt 0 ]]; then
            echo "    Successfully imported: ${SUCCESSFUL_IMPORTS_1} files"
        fi
        if [[ -n "$FAILED_IMPORTS_1" ]] && [[ "$FAILED_IMPORTS_1" -gt 0 ]]; then
            echo "    Failed to import: ${FAILED_IMPORTS_1} files"
        fi

        echo ""
        echo "  Import results for my-project-2:"
        if [[ -n "$SUCCESSFUL_IMPORTS_2" ]] && [[ "$SUCCESSFUL_IMPORTS_2" -gt 0 ]]; then
            echo "    Successfully imported: ${SUCCESSFUL_IMPORTS_2} files"
        fi
        if [[ -n "$FAILED_IMPORTS_2" ]] && [[ "$FAILED_IMPORTS_2" -gt 0 ]]; then
            echo "    Failed to import: ${FAILED_IMPORTS_2} files"
        fi
    fi
fi

echo "Stop the pod by running: \"podman pod rm -f ${POD_NAME}\""
