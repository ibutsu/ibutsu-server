from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest

from ibutsu_server.constants import MAX_RUN_BOOKMARKS
from ibutsu_server.controllers import run_bookmark_controller
from ibutsu_server.db import db
from ibutsu_server.db.models import RunBookmark, Token
from ibutsu_server.util.jwt import generate_token

VIEW_WIDGET = "test-runs-dashboard-view"


@pytest.fixture
def dashboard_view(make_project, make_widget_config):
    project = make_project(name=f"bookmarks-{uuid4().hex[:8]}")
    view = make_widget_config(project_id=project.id, type="view", widget=VIEW_WIDGET)
    return project, view


def _payload(project, view, **kwargs):
    payload = {
        "view_id": str(view.id),
        "project_id": str(project.id),
        "name": "UI failures",
        "filters": ["component~^ui"],
        "show_on_home": True,
    }
    payload.update(kwargs)
    return payload


def _add_bookmark(client, headers, project, view, **kwargs):
    return client.post("/api/run-bookmark", headers=headers, json=_payload(project, view, **kwargs))


def _now():
    return datetime.now(UTC).replace(tzinfo=None)


@pytest.mark.integration
def test_run_bookmark_crud_round_trip(flask_app, dashboard_view, auth_headers):
    client, jwt_token = flask_app
    headers = auth_headers(jwt_token)
    project, view = dashboard_view
    scope = {"view_id": str(view.id), "project_id": str(project.id)}

    response = _add_bookmark(client, headers, project, view, name="zeta")
    assert response.status_code == 201, response.text
    created = response.json()
    assert created["filters"] == ["component~^ui"]
    assert created["show_on_home"] is True
    assert _add_bookmark(client, headers, project, view, name="Alpha").status_code == 201

    response = client.get("/api/run-bookmark", headers=headers, params=scope)
    assert response.status_code == 200, response.text
    body = response.json()
    assert [b["name"] for b in body["bookmarks"]] == ["Alpha", "zeta"]
    assert body["pagination"]["totalItems"] == 2

    response = client.get(f"/api/run-bookmark/{created['id']}", headers=headers)
    assert response.status_code == 200
    assert response.json()["name"] == "zeta"

    response = client.put(
        f"/api/run-bookmark/{created['id']}",
        headers=headers,
        json={
            "name": "Beta",
            "show_on_home": False,
            "filters": ["env~prod"],
            "project_id": str(uuid4()),
        },
    )
    assert response.status_code == 200, response.text
    updated = response.json()
    assert updated["name"] == "Beta"
    assert updated["show_on_home"] is False
    assert updated["filters"] == ["env~prod"]
    assert updated["project_id"] == str(project.id)

    response = client.delete(f"/api/run-bookmark/{created['id']}", headers=headers)
    assert response.status_code == 200
    response = client.get(f"/api/run-bookmark/{created['id']}", headers=headers)
    assert response.status_code == 404


@pytest.mark.integration
@pytest.mark.parametrize(
    ("overrides", "expected_status"),
    [
        ({"name": "   "}, 400),
        ({"filters": "component~ui"}, 400),
        ({"filters": ["bogus_field~x"]}, 400),
        ({"view_kind": "jenkins-job-view"}, 400),
        ({"view_kind": "other-project"}, 400),
        ({"name": "ui FAILURES"}, 409),
    ],
    ids=[
        "empty-name",
        "filters-not-list",
        "invalid-filter",
        "wrong-view-type",
        "view-of-other-project",
        "duplicate-name-case",
    ],
)
def test_add_run_bookmark_validation(
    flask_app,
    dashboard_view,
    make_project,
    make_widget_config,
    auth_headers,
    overrides,
    expected_status,
):
    client, jwt_token = flask_app
    headers = auth_headers(jwt_token)
    project, view = dashboard_view
    assert _add_bookmark(client, headers, project, view).status_code == 201

    overrides = dict(overrides)
    view_kind = overrides.pop("view_kind", None)
    if view_kind == "jenkins-job-view":
        view = make_widget_config(project_id=project.id, type="view", widget="jenkins-job-view")
    elif view_kind == "other-project":
        other = make_project(name=f"other-{uuid4().hex[:8]}")
        view = make_widget_config(project_id=other.id, type="view", widget=VIEW_WIDGET)
    if view_kind:
        overrides.setdefault("name", "Another")

    response = _add_bookmark(client, headers, project, view, **overrides)
    assert response.status_code == expected_status, response.text


@pytest.mark.integration
@pytest.mark.parametrize("operation", ["create", "rename"])
def test_run_bookmark_name_index_rejects_concurrent_duplicate(
    flask_app, dashboard_view, auth_headers, monkeypatch, operation
):
    """A request that passed the duplicate pre-check before a competing commit gets a 409."""
    client, jwt_token = flask_app
    headers = auth_headers(jwt_token)
    project, view = dashboard_view
    assert _add_bookmark(client, headers, project, view, name="UI failures").status_code == 201
    other = _add_bookmark(client, headers, project, view, name="Other")
    assert other.status_code == 201, other.text

    # Simulate the race window: the pre-check saw no duplicate
    monkeypatch.setattr(run_bookmark_controller, "_name_exists", lambda *_, **__: False)
    if operation == "create":
        response = _add_bookmark(client, headers, project, view, name="ui FAILURES")
    else:
        response = client.put(
            f"/api/run-bookmark/{other.json()['id']}", headers=headers, json={"name": "ui FAILURES"}
        )
    assert response.status_code == 409, response.text
    assert "already exists" in response.text

    response = client.get(
        "/api/run-bookmark",
        headers=headers,
        params={"view_id": str(view.id), "project_id": str(project.id)},
    )
    assert [b["name"] for b in response.json()["bookmarks"]] == ["Other", "UI failures"]


@pytest.mark.integration
def test_add_run_bookmark_limit(flask_app, dashboard_view, auth_headers):
    client, jwt_token = flask_app
    project, view = dashboard_view
    with client.application.app_context():
        db.session.add_all(
            RunBookmark(name=f"b{i}", filters=[], project_id=project.id, view_id=view.id)
            for i in range(MAX_RUN_BOOKMARKS)
        )
        db.session.commit()

    response = _add_bookmark(client, auth_headers(jwt_token), project, view, name="one more")
    assert response.status_code == 400
    assert "Bookmark limit reached (50)" in response.text


@pytest.mark.integration
def test_add_run_bookmark_strips_project_filters(flask_app, dashboard_view, auth_headers):
    client, jwt_token = flask_app
    project, view = dashboard_view
    response = _add_bookmark(
        client,
        auth_headers(jwt_token),
        project,
        view,
        filters=[f"project_id={uuid4()}", "component~ui", "  "],
    )
    assert response.status_code == 201, response.text
    assert response.json()["filters"] == ["component~ui"]


@pytest.mark.integration
def test_run_bookmark_non_member_forbidden(
    flask_app, make_project, make_widget_config, make_user, auth_headers
):
    client, jwt_token = flask_app
    owner = make_user(email=f"owner-{uuid4().hex[:8]}@example.com")
    project = make_project(name=f"private-{uuid4().hex[:8]}", owner_id=owner.id)
    view = make_widget_config(project_id=project.id, type="view", widget=VIEW_WIDGET)
    response = _add_bookmark(client, auth_headers(jwt_token), project, view)
    assert response.status_code == 201, response.text
    bookmark_id = response.json()["id"]

    other = make_user(email=f"other-{uuid4().hex[:8]}@example.com", is_superadmin=False)
    other_token = generate_token(other.id)
    with client.application.app_context():
        db.session.add(Token(name="other-login-token", user_id=other.id, token=other_token))
        db.session.commit()
    headers = auth_headers(other_token)
    scope = {"view_id": str(view.id), "project_id": str(project.id)}

    responses = [
        client.get("/api/run-bookmark", headers=headers, params=scope),
        _add_bookmark(client, headers, project, view, name="Mine"),
        client.put(f"/api/run-bookmark/{bookmark_id}", headers=headers, json={"name": "x"}),
        client.delete(f"/api/run-bookmark/{bookmark_id}", headers=headers),
        client.get("/api/run-bookmark/home", headers=headers, params=scope),
    ]
    assert [r.status_code for r in responses] == [403] * 5


@pytest.mark.integration
def test_run_bookmark_home(flask_app, dashboard_view, make_project, make_run, auth_headers):
    client, jwt_token = flask_app
    headers = auth_headers(jwt_token)
    project, view = dashboard_view
    decoy_project = make_project(name=f"decoy-{uuid4().hex[:8]}")
    now = _now()

    old_front = make_run(
        project_id=project.id,
        component="frontend",
        start_time=now - timedelta(days=3),
        summary={"failures": 0},
    )
    make_run(
        project_id=project.id,
        component="frontend",
        start_time=now - timedelta(days=5),
        summary={"failures": 0},
    )
    failing = make_run(
        project_id=project.id,
        component="backend",
        start_time=now - timedelta(days=4),
        summary={"failures": 2},
    )
    make_run(
        project_id=project.id,
        component="backend",
        start_time=now - timedelta(days=1),
        summary={"failures": 0},
    )
    make_run(
        project_id=decoy_project.id,
        component="frontend",
        start_time=now - timedelta(hours=1),
        summary={"failures": 5},
    )
    make_run(
        project_id=project.id,
        component="legacy",
        start_time=now - timedelta(days=20),
        summary={"failures": 0},
    )

    for name, filters, show in [
        ("A", ["component~^front"], True),
        ("B", ["summary.failures)1"], True),
        ("C", ["component~^nothing"], True),
        ("D", ["component~^front"], False),
        ("E", ["component~^legacy"], True),
    ]:
        response = _add_bookmark(
            client, headers, project, view, name=name, filters=filters, show_on_home=show
        )
        assert response.status_code == 201, response.text

    response = client.get(
        "/api/run-bookmark/home",
        headers=headers,
        params={"view_id": str(view.id), "project_id": str(project.id), "days": 7},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["days"] == 7
    runs = {item["bookmark"]["name"]: item["run"] for item in body["items"]}
    assert list(runs) == ["A", "B", "C", "E"]
    assert runs["A"]["id"] == str(old_front.id)
    assert runs["B"]["id"] == str(failing.id)
    assert runs["C"] is None
    assert runs["E"] is None
