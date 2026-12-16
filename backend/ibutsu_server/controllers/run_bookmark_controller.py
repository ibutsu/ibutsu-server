from datetime import UTC, datetime, timedelta
from http import HTTPStatus

from flask import request
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError

from ibutsu_server.constants import (
    MAX_RUN_BOOKMARKS,
    RESPONSE_JSON_REQ,
    RUN_BOOKMARK_HOME_DAYS_DEFAULT,
    TEST_RUNS_DASHBOARD_VIEW,
)
from ibutsu_server.db import db
from ibutsu_server.db.models import RUN_BOOKMARK_NAME_INDEX, Run, RunBookmark, WidgetConfig
from ibutsu_server.filters import apply_filters, convert_filter, has_project_filter
from ibutsu_server.util.projects import get_project, project_has_user
from ibutsu_server.util.query import get_offset
from ibutsu_server.util.uuid import is_uuid, validate_uuid

MAX_NAME_LENGTH = 255
NAME_ERROR = "name is required (max 255 characters)", HTTPStatus.BAD_REQUEST
DUPLICATE_ERROR = "A bookmark with this name already exists", HTTPStatus.CONFLICT
NOT_FOUND_ERROR = "Bookmark not found", HTTPStatus.NOT_FOUND
FORBIDDEN_ERROR = HTTPStatus.FORBIDDEN.phrase, HTTPStatus.FORBIDDEN


def _load_view_and_project(view_id, project_id, user):
    """Load and validate the view and project a bookmark request is scoped to.

    :returns: (view, project, error) where error is a (message, status) tuple or None
    """
    project = get_project(project_id) if project_id else None
    if not project:
        return None, None, ("Project not found", HTTPStatus.NOT_FOUND)
    if not project_has_user(project, user):
        return None, None, FORBIDDEN_ERROR
    view = db.session.get(WidgetConfig, view_id) if view_id and is_uuid(view_id) else None
    if not view or view.type != "view" or view.widget != TEST_RUNS_DASHBOARD_VIEW:
        return (
            None,
            None,
            ("view_id must reference a test-runs-dashboard-view", HTTPStatus.BAD_REQUEST),
        )
    if view.project_id and str(view.project_id) != str(project.id):
        return None, None, ("View belongs to a different project", HTTPStatus.BAD_REQUEST)
    return view, project, None


def _clean_filters(filters):
    """Validate and normalise a list of run filter strings.

    Project filters are dropped because scoping comes from the bookmark's project_id.

    :returns: (filters, error)
    """
    if not isinstance(filters, list) or not all(isinstance(f, str) for f in filters):
        return None, ("filters must be a list of strings", HTTPStatus.BAD_REQUEST)
    cleaned = []
    for filter_string in filters:
        stripped = filter_string.strip()
        if not stripped or has_project_filter([stripped]):
            continue
        if convert_filter(stripped, Run) is None:
            return None, (f"Invalid filter: {stripped}", HTTPStatus.BAD_REQUEST)
        cleaned.append(stripped)
    return cleaned, None


def _clean_name(name):
    if not isinstance(name, str):
        return None
    name = name.strip()
    if not name or len(name) > MAX_NAME_LENGTH:
        return None
    return name


def _name_exists(view_id, project_id, name, exclude_id=None):
    query = db.select(RunBookmark.id).where(
        RunBookmark.view_id == view_id,
        RunBookmark.project_id == project_id,
        func.lower(RunBookmark.name) == name.lower(),
    )
    if exclude_id:
        query = query.where(RunBookmark.id != exclude_id)
    return db.session.execute(query.limit(1)).first() is not None


def _commit_bookmark():
    """Commit the session, mapping a name-index violation to the duplicate error.

    _name_exists() gives a friendly early 409; the unique index settles concurrent writes.

    :returns: an error tuple, or None on success
    """
    try:
        db.session.commit()
    except IntegrityError as error:
        db.session.rollback()
        if RUN_BOOKMARK_NAME_INDEX in str(error.orig):
            return DUPLICATE_ERROR
        raise
    return None


def _get_bookmark_for_user(id_, user):
    bookmark = db.session.get(RunBookmark, id_)
    if not bookmark:
        return None, NOT_FOUND_ERROR
    if not project_has_user(str(bookmark.project_id), user):
        return None, FORBIDDEN_ERROR
    return bookmark, None


def _validate_new_bookmark(view, project, body_data):
    """Validate name, filters, uniqueness and the per-view limit for a new bookmark.

    :returns: (name, filters, error)
    """
    name = _clean_name(body_data.get("name"))
    if name is None:
        return None, None, NAME_ERROR
    filters, error = _clean_filters(body_data.get("filters", []))
    if error:
        return None, None, error
    if _name_exists(view.id, project.id, name):
        return None, None, DUPLICATE_ERROR
    count = db.session.execute(
        db.select(func.count(RunBookmark.id)).where(
            RunBookmark.view_id == view.id, RunBookmark.project_id == project.id
        )
    ).scalar()
    if count >= MAX_RUN_BOOKMARKS:
        return (
            None,
            None,
            (f"Bookmark limit reached ({MAX_RUN_BOOKMARKS}) for this view", HTTPStatus.BAD_REQUEST),
        )
    return name, filters, None


def get_run_bookmark_list(view_id, project_id, page=1, page_size=25, token_info=None, user=None):
    """Get the bookmarks of a test-runs-dashboard-view within a project

    :rtype: RunBookmarkList
    """
    view, project, error = _load_view_and_project(view_id, project_id, user)
    if error:
        return error
    query = db.select(RunBookmark).where(
        RunBookmark.view_id == view.id, RunBookmark.project_id == project.id
    )
    total_items = db.session.execute(
        db.select(db.func.count()).select_from(query.subquery())
    ).scalar()
    offset = get_offset(page, page_size)
    total_pages = (total_items // page_size) + (1 if total_items % page_size > 0 else 0)
    bookmarks = db.session.scalars(
        query.order_by(func.lower(RunBookmark.name)).offset(offset).limit(page_size)
    ).all()
    return {
        "bookmarks": [bookmark.to_dict() for bookmark in bookmarks],
        "pagination": {
            "page": page,
            "pageSize": page_size,
            "totalItems": total_items,
            "totalPages": total_pages,
        },
    }


def add_run_bookmark(body=None, token_info=None, user=None):
    """Create a bookmark

    :rtype: RunBookmark
    """
    if not request.is_json:
        return RESPONSE_JSON_REQ
    body_data = body if body is not None else request.get_json()
    view, project, error = _load_view_and_project(
        body_data.get("view_id"), body_data.get("project_id"), user
    )
    if error:
        return error
    name, filters, error = _validate_new_bookmark(view, project, body_data)
    if error:
        return error
    bookmark = RunBookmark(
        name=name,
        filters=filters,
        show_on_home=bool(body_data.get("show_on_home", True)),
        project_id=project.id,
        view_id=view.id,
    )
    db.session.add(bookmark)
    return _commit_bookmark() or (bookmark.to_dict(), HTTPStatus.CREATED)


@validate_uuid
def get_run_bookmark(id_, token_info=None, user=None):
    """Get a single bookmark

    :rtype: RunBookmark
    """
    bookmark, error = _get_bookmark_for_user(id_, user)
    if error:
        return error
    return bookmark.to_dict()


@validate_uuid
def update_run_bookmark(id_, body=None, token_info=None, user=None):
    """Update a bookmark's name, filters or show_on_home flag

    :rtype: RunBookmark
    """
    if not request.is_json:
        return RESPONSE_JSON_REQ
    body_data = body if body is not None else request.get_json()
    bookmark, error = _get_bookmark_for_user(id_, user)
    if error:
        return error
    if "name" in body_data:
        name = _clean_name(body_data["name"])
        if name is None:
            return NAME_ERROR
        if _name_exists(bookmark.view_id, bookmark.project_id, name, exclude_id=bookmark.id):
            return DUPLICATE_ERROR
        bookmark.name = name
    if "filters" in body_data:
        filters, error = _clean_filters(body_data["filters"])
        if error:
            return error
        bookmark.filters = filters
    if "show_on_home" in body_data:
        bookmark.show_on_home = bool(body_data["show_on_home"])
    return _commit_bookmark() or bookmark.to_dict()


@validate_uuid
def delete_run_bookmark(id_, token_info=None, user=None):
    """Delete a bookmark"""
    bookmark, error = _get_bookmark_for_user(id_, user)
    if error:
        return error
    db.session.delete(bookmark)
    db.session.commit()
    return HTTPStatus.OK.phrase, HTTPStatus.OK


def get_run_bookmark_home(
    view_id, project_id, days=RUN_BOOKMARK_HOME_DAYS_DEFAULT, token_info=None, user=None
):
    """Get the latest run within `days` for each bookmark shown on Home

    :rtype: RunBookmarkHome
    """
    view, project, error = _load_view_and_project(view_id, project_id, user)
    if error:
        return error
    bookmarks = db.session.scalars(
        db.select(RunBookmark)
        .where(
            RunBookmark.view_id == view.id,
            RunBookmark.project_id == project.id,
            RunBookmark.show_on_home.is_(True),
        )
        .order_by(func.lower(RunBookmark.name))
    ).all()
    # start_time is a timezone-naive column holding UTC values
    cutoff = datetime.now(UTC).replace(tzinfo=None) - timedelta(days=days)
    items = []
    for bookmark in bookmarks:
        query = db.select(Run).where(
            Run.project_id == bookmark.project_id, Run.start_time >= cutoff
        )
        query = apply_filters(query, bookmark.filters or [], Run)
        run = db.session.scalars(query.order_by(Run.start_time.desc()).limit(1)).first()
        items.append({"bookmark": bookmark.to_dict(), "run": run.to_dict() if run else None})
    return {"days": days, "items": items}
