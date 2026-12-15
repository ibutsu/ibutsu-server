.. _developer-guide/getting-started:

Getting Started
===============

Requirements
------------

To run the server locally, you will need the following:

- Python 3.15+
- Node.js 24+ (includes Corepack, which manages Yarn)
- valkey (or any Redis-compatible server; strongly recommend a container)
- PostgreSQL (strongly recommend a container)

To run the containers, you will need either one of the following installed:

- Docker and Docker Compose
- Podman

Note when using Podman 5+, default networking will not resolve ``localhost``, and ``127.0.0.1`` should be used.

Running Locally
---------------

To run the server locally for development, you can use ``podman`` or ``docker-compose``.

podman (Suggested)
^^^^^^

To run Ibutsu using ``podman``, use the ``ibutsu-pod.sh`` utility script.
This will create a pod and add the necessary resources, and will mount the working directory into the containers.

uvicorn (backend) and node (frontend) are configured to automatically reload when files change, so you can edit the code and see the changes immediately.

.. code-block:: shell

   $ ./scripts/ibutsu-pod.sh --create-admin --create-project --persistent

This will start up the containers and create an administrator and a project.
It can also import archives and create a dashboard and widget with the appropriate options.

There are several more options available, run the script with ``--help`` to see them.



Docker Compose
^^^^^^^^^^^^^^

There is a pre-created Docker Compose file for running a development environment locally.

The ``docker-compose.dev.yaml`` file will run python containers and do a local install for backend and frontend.

The ``docker-compose.yaml`` file will build containers using the appropriate dockerfiles and run the built images.

.. code-block:: shell

   $ docker-compose -f docker-compose.dev.yaml
   # OR
   $ docker-compose -f docker-compose.yaml

Without Containers
^^^^^^^^^^^^^^^^^^

Using either ``podman`` or Docker Compose is the recommended way to run Ibutsu locally. If you don't
want to use the containers, the following instructions should help you get up and running:

Run the Frontend
~~~~~~~~~~~~~~~~

When running on your local computer, the server is made up of two parts, the frontend and the
backend. The backend runs the api while the frontend hosts the UI.
Yarn is managed by `Corepack <https://nodejs.org/api/corepack.html>`_, which ships with Node.js 22+.
Enable it once and the correct Yarn version (declared in ``package.json``) will be downloaded automatically:

.. code-block:: shell

   corepack enable

Now install the frontend's dependencies:

.. code-block:: shell

   yarn install

Then to start the development server for the frontend using yarn:

.. code-block:: shell

    yarn run devserver


The development server features automatic reloading, so that whenever you make a change to your
code, the server will rebuild your app and run the new code.

Open your browser and go to `localhost:3000 <http://localhost:3000/>`_ to see the web UI.

Run PostgreSQL and Valkey
~~~~~~~~~~~~~~~~~~~~~~~~~

Next you'll need to set up a PostgreSQL server. It is easiest to just run the server in a
container:

.. note::

    In all these examples, we use ``podman``, but you can substitute ``docker`` in its place.


.. code:: shell

    podman run --publish 5432:5432 --name postgres -e POSTGRES_USER=ibutsu -e POSTGRES_PASSWORD=ibutsu -e POSTGRES_DB=ibutsu -d postgres


If you don't have Valkey (or another Redis-compatible server) installed locally, you'll want to also run a Valkey container.
This is required for ``celery``. The application still connects with ``redis://`` URLs through the ``redis`` Python client.

.. code:: shell

    podman run --name valkey -d -p "6379:6379" registry.access.redhat.com/hi/valkey:8


Handle Dependencies
~~~~~~~~~~~~~~~~~~~~

The backend uses ``uv`` to manage virtual environments, dependencies, and locking.

To set up the virtual environment and install all dependencies:

.. code:: shell

    cd ibutsu-server/backend
    uv sync


In order to lock dependencies and update ``uv.lock``:

.. code:: shell

    uv lock


Run Celery Worker
~~~~~~~~~~~~~~~~~

Start the celery worker:

.. code:: shell

    celery worker -E -A ibutsu_server.celery_app --loglevel=info


.. note::

    The ``-E`` is necessary to send task related events to the celery task monitor.


(Optional) Start the celery task monitor:

.. code:: shell

    .ibutsu-env/bin/python ibutsu_server/tasks/monitor.py


The task monitor checks the task queue for failures.


Run the API Backend
~~~~~~~~~~~~~~~~~~~

Create ``backend/settings.yaml``, start with copying ``backend/default.settings.yaml``

.. code:: shell

    cp backend/default.settings.yaml backend/settings.yaml

Run the Ibutsu server backend using Python:

.. code:: shell

    .ibutsu-env/bin/python -m ibutsu_server

By default, the backend runs on port ``8080``, so your backend URL will be http://localhost:8080
