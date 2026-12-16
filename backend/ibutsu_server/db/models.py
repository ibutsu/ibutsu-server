import copy
from datetime import datetime
from uuid import uuid4

# SQLAlchemy 2.0+ imports
from sqlalchemy import (
    Index,
    Text as sa_text,  # noqa: N813
    cast as sa_cast,
    delete as sqlalchemy_delete,
    func,
    text,
    update as sqlalchemy_update,
)
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import backref
from sqlalchemy_json import mutable_json_type

from ibutsu_server.auth import check_password_hash, generate_password_hash
from ibutsu_server.db.base import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    Model,
    Table,
    Text,
    inspect,
    relationship,
)
from ibutsu_server.db.types import PortableJSON, PortableUUID
from ibutsu_server.util import merge_dicts

RUN_BOOKMARK_NAME_INDEX = "uq_run_bookmarks_view_project_name"


def _gen_uuid():
    """Generate a UUID"""
    return str(uuid4())


users_projects = Table(
    "users_projects",
    Column("user_id", PortableUUID(), ForeignKey("users.id"), primary_key=True),
    Column("project_id", PortableUUID(), ForeignKey("projects.id"), primary_key=True),
)


class ModelMixin:
    id = Column(PortableUUID(), primary_key=True, default=_gen_uuid, unique=True, nullable=False)

    def to_dict(self):
        record_dict = {c.key: getattr(self, c.key) for c in inspect(self).mapper.column_attrs}
        # when outputting info, translate data to metadata
        if "data" in record_dict:
            record_dict["metadata"] = record_dict.pop("data") or {}
        return record_dict

    @classmethod
    def _parse_datetime_fields(cls, record_dict):
        """Parse datetime string fields to datetime objects in-place"""
        mapper = inspect(cls)
        for column in mapper.columns:
            if isinstance(column.type, DateTime) and column.key in record_dict:
                value = record_dict[column.key]
                if isinstance(value, str):
                    # Parse ISO format datetime strings
                    record_dict[column.key] = datetime.fromisoformat(value.replace("Z", "+00:00"))

    @classmethod
    def from_dict(cls, **record_dict):
        # because metadata is a reserved attr name, translate it to data
        if "metadata" in record_dict:
            record_dict["data"] = record_dict.pop("metadata") or {}

        # Parse datetime strings to datetime objects
        cls._parse_datetime_fields(record_dict)

        # remove empty keys
        for key in list(record_dict.keys()):
            if not key:
                del record_dict[key]
        return cls(**record_dict)

    def update(self, record_dict):
        record_dict = record_dict.copy()
        if "id" in record_dict:
            record_dict.pop("id")
        # Normalize data to metadata so callers using either key are handled
        if "data" in record_dict and "metadata" not in record_dict:
            record_dict["metadata"] = record_dict.pop("data")
        elif "data" in record_dict and "metadata" in record_dict:
            record_dict.pop("data")
        # Parse datetime strings to datetime objects
        self.__class__._parse_datetime_fields(record_dict)
        values_dict = self.to_dict()
        # Deep merge metadata so keys already stored on the record survive an
        # update that doesn't mention them (e.g. an archive re-import that lacks
        # metadata a user set later). merge_dicts(old, new) mutates new by adding
        # missing keys from old, so incoming values win while existing-only keys
        # are preserved.
        # Example: existing={a:1, b:2}, incoming={b:3, c:4} → result={a:1, b:3, c:4}
        if "metadata" in record_dict:
            incoming_meta = copy.deepcopy(record_dict.pop("metadata"))
            existing_meta = values_dict.get("metadata")
            if isinstance(existing_meta, dict) and isinstance(incoming_meta, dict):
                merge_dicts(existing_meta, incoming_meta)
                values_dict["metadata"] = incoming_meta
            elif incoming_meta is not None:
                values_dict["metadata"] = incoming_meta
        values_dict.update(record_dict)
        if "metadata" in values_dict:
            values_dict["data"] = values_dict.pop("metadata")
        for key, value in values_dict.items():
            setattr(self, key, value)


class FileMixin(ModelMixin):
    content = Column(LargeBinary)

    def to_dict(self):
        record_dict = {c.key: getattr(self, c.key) for c in inspect(self).mapper.column_attrs}
        record_dict.pop("content")
        if "data" in record_dict:
            record_dict["additional_metadata"] = record_dict.pop("data") or {}
        return record_dict


class Artifact(Model, FileMixin):
    """
    Artifact model representing files associated with runs or results.

    Composite indexes managed via Alembic migrations (c4d5e6f7a8b9):
    - ix_artifacts_result_id_filename: Composite index on (result_id, filename)
    - ix_artifacts_run_id_filename: Composite index on (run_id, filename)
    """

    __tablename__ = "artifacts"
    result_id = Column(PortableUUID(), ForeignKey("results.id"), index=True)
    run_id = Column(PortableUUID(), ForeignKey("runs.id"), index=True)
    filename = Column(Text, index=True)
    data = Column(mutable_json_type(dbtype=PortableJSON(), nested=True))
    upload_date = Column(DateTime, default=func.now(), nullable=False, index=True)


class Dashboard(Model, ModelMixin):
    __tablename__ = "dashboards"
    title = Column(Text, index=True)
    description = Column(Text, default="")
    filters = Column(Text, default="")
    project_id = Column(PortableUUID(), ForeignKey("projects.id"), index=True)
    user_id = Column(PortableUUID(), ForeignKey("users.id"), index=True)
    widgets = relationship("WidgetConfig")
    project = relationship("Project", back_populates="dashboards", foreign_keys=[project_id])


class Group(Model, ModelMixin):
    __tablename__ = "groups"
    name = Column(Text, index=True)
    projects = relationship("Project")
    data = Column(mutable_json_type(dbtype=PortableJSON(), nested=True))


class Import(Model, ModelMixin):
    __tablename__ = "imports"
    file = relationship("ImportFile")
    filename = Column(Text, index=True)
    format = Column(Text, index=True)
    data = Column(mutable_json_type(dbtype=PortableJSON(), nested=True))
    status = Column(Text, index=True)
    created = Column(DateTime, default=func.now(), nullable=False, index=True)


class ImportFile(Model, FileMixin):
    __tablename__ = "import_files"
    import_id = Column(
        PortableUUID(), ForeignKey("imports.id", ondelete="CASCADE"), nullable=False, index=True
    )


class Project(Model, ModelMixin):
    __tablename__ = "projects"
    name = Column(Text, index=True)
    title = Column(Text, index=True)
    owner_id = Column(PortableUUID(), ForeignKey("users.id"), index=True)
    group_id = Column(PortableUUID(), ForeignKey("groups.id"), index=True)
    # Use use_alter to break circular dependency with dashboards table
    default_dashboard_id = Column(
        PortableUUID(),
        ForeignKey("dashboards.id", use_alter=True, name="fk_project_default_dashboard"),
    )
    results = relationship("Result", backref="project")
    runs = relationship("Run", backref="project")
    default_dashboard = relationship("Dashboard", foreign_keys=[default_dashboard_id])
    dashboards = relationship(
        "Dashboard", back_populates="project", foreign_keys=[Dashboard.project_id]
    )
    widget_configs = relationship("WidgetConfig", back_populates="project")

    def to_dict(self, with_owner=False):
        """An overridden method to include the owner and users"""
        project_dict = super().to_dict()
        if with_owner and self.owner:
            project_dict["owner"] = self.owner.to_dict()
        if self.default_dashboard:
            project_dict["defaultDashboard"] = self.default_dashboard.to_dict()
        # Include the users relationship
        if hasattr(self, "users"):
            project_dict["users"] = [user.to_dict() for user in self.users]
        return project_dict

    def update(self, record_dict):
        """Override update to exclude relationship fields that shouldn't be set directly"""
        if "id" in record_dict:
            record_dict.pop("id")
        # Get current values but exclude relationships that are added in to_dict
        values_dict = super().to_dict()  # Call ModelMixin.to_dict, not Project.to_dict
        values_dict.update(record_dict)
        if "metadata" in values_dict:
            values_dict["data"] = values_dict.pop("metadata")
        # Remove relationship fields that shouldn't be set via setattr
        for key in ["users", "owner", "defaultDashboard"]:
            values_dict.pop(key, None)
        for key, value in values_dict.items():
            setattr(self, key, value)


class Result(Model, ModelMixin):
    """
    Result model representing individual test results.

    IMPORTANT: PostgreSQL-specific performance indexes (JSON operators, GIN indexes)
    are defined in Alembic migrations rather than in this model to ensure
    compatibility with SQLite in dev/test environments. See migration
    fc3df1d9ee4e_remove_unused_meta_table_and_add_production_indexes.py

    Any new performance indexes using PostgreSQL-specific features should be:
    1. Added to the Alembic migration with dialect checks
    2. Documented in this comment block

    Current indexes (managed via migration):
    PostgreSQL-only:
    - ix_results_assignee: Index on data->>'assignee'
    - ix_results_classification: Index on data->>'classification'
    - ix_results_exception_name: Index on data->>'exception_name'
    - ix_results_jenkins_build_number: Index on (data->'jenkins')->>'build_number'
    - ix_results_jenkins_job_name: Index on (data->'jenkins')->>'job_name'
    - ix_results_component_env_project: Composite (component, env, project_id, start_time DESC)
    - ix_results_component_start_time_result_project_id: Composite index
    - ix_results_result_satver_project_id_run_id_snapver: Composite with JSON fields
    - ix_results_requirements: GIN index on data->'requirements'
    - ix_results_tags: GIN index on data->'tags'
    - ix_results_project_id_start_time: Composite (project_id, start_time DESC);
      replaces the dropped single-column ix_results_project_id, so Result.project_id
      has no index=True (otherwise autogenerate would recreate it)
    - ix_results_test_id_start_time: Composite (test_id, start_time DESC);
      replaces the dropped single-column ix_results_test_id, so Result.test_id
      has no index=True (otherwise autogenerate would recreate it)
    Cross-dialect:
    - ix_results_run_id_project_id: Composite index on (run_id, project_id)
    - ix_results_run_id_test_id: Composite index on (run_id, test_id)
    """

    __tablename__ = "results"
    artifacts = relationship("Artifact")
    component = Column(Text, index=True)
    # this is metadata but it is a reserved attr
    data = Column(mutable_json_type(dbtype=PortableJSON(), nested=True))
    duration = Column(Float, index=True)
    env = Column(Text, index=True)
    params = Column(mutable_json_type(dbtype=PortableJSON()))
    project_id = Column(PortableUUID(), ForeignKey("projects.id"))
    result = Column(Text, index=True)
    run_id = Column(PortableUUID(), ForeignKey("runs.id"), index=True)
    source = Column(Text, index=True)
    start_time = Column(DateTime, default=func.now(), nullable=False, index=True)
    test_id = Column(Text)
    artifacts = relationship("Artifact", backref="result")


class Run(Model, ModelMixin):
    """
    Run model representing a collection of test results.

    IMPORTANT: PostgreSQL-specific performance indexes (JSON operators, GIN indexes)
    are defined in Alembic migrations rather than in this model to ensure
    compatibility with SQLite in dev/test environments. See migration
    fc3df1d9ee4e_remove_unused_meta_table_and_add_production_indexes.py

    Any new performance indexes using PostgreSQL-specific features should be:
    1. Added to the Alembic migration with dialect checks
    2. Documented in this comment block

    Current PostgreSQL-only indexes (managed via migration):
    - ix_runs_jenkins_build_number: Index on (data->'jenkins')->>'build_number'
    - ix_runs_jenkins_job_name: Index on (data->'jenkins')->>'job_name'
    - ix_runs_jjn_jbn: Composite on both Jenkins fields
    - ix_runs_summary: GIN index on summary JSONB field
    - ix_runs_tags: GIN index on data->'tags'
    - ix_runs_pass_percent: Expression index on ((summary->>'pass_percent')::int)
    - ix_runs_project_id_start_time: Composite (project_id, start_time DESC);
      replaces the dropped single-column ix_runs_project_id, so Run.project_id
      has no index=True (otherwise autogenerate would recreate it)
    - ix_runs_source_trgm: GIN trigram index on source (pg_trgm, gin_trgm_ops)
    - ix_runs_component_trgm: GIN trigram index on component (pg_trgm, gin_trgm_ops)
    """

    __tablename__ = "runs"
    artifacts = relationship("Artifact")
    component = Column(Text, index=True)
    created = Column(DateTime, default=func.now(), nullable=False, index=True)
    # this is metadata but it is a reserved attr
    data = Column(mutable_json_type(dbtype=PortableJSON(), nested=True))
    duration = Column(Float, index=True)
    env = Column(Text, index=True)
    project_id = Column(PortableUUID(), ForeignKey("projects.id"))
    results = relationship("Result")
    source = Column(Text, index=True)
    start_time = Column(DateTime, default=func.now(), nullable=False, index=True)
    summary = Column(mutable_json_type(dbtype=PortableJSON()))
    artifacts = relationship("Artifact", backref="run")


class WidgetConfig(Model, ModelMixin):
    __tablename__ = "widget_configs"
    navigable = Column(Boolean, index=True)
    params = Column(mutable_json_type(dbtype=PortableJSON()))
    project_id = Column(PortableUUID(), ForeignKey("projects.id"), index=True)
    dashboard_id = Column(PortableUUID(), ForeignKey("dashboards.id"), index=True)
    title = Column(Text, index=True)
    type = Column(Text, index=True)
    weight = Column(Integer, index=True)
    widget = Column(Text, index=True)

    project = relationship("Project", back_populates="widget_configs")
    run_bookmarks = relationship("RunBookmark", cascade="all, delete-orphan", backref="view")


class RunBookmark(Model, ModelMixin):
    """A named, project-shared set of run filters for a test-runs-dashboard-view.

    Bookmarks belong to one ``test-runs-dashboard-view`` WidgetConfig within one project.
    A global view (``project_id`` NULL) gets separate bookmarks per project.
    Names are unique case-insensitively per view and project (``lower(name)`` index).
    """

    __tablename__ = "run_bookmarks"
    __table_args__ = (
        Index(
            RUN_BOOKMARK_NAME_INDEX,
            "view_id",
            "project_id",
            text("lower(name)"),
            unique=True,
        ),
    )
    name = Column(Text, nullable=False)
    filters = Column(PortableJSON())
    show_on_home = Column(Boolean, default=True, nullable=False)
    project_id = Column(PortableUUID(), ForeignKey("projects.id"), nullable=False, index=True)
    view_id = Column(
        PortableUUID(),
        ForeignKey("widget_configs.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )


class User(Model, ModelMixin):
    __tablename__ = "users"
    email = Column(Text, index=True, nullable=False, unique=True)
    _password = Column(Text, nullable=True)
    name = Column(Text)
    activation_code = Column(Text, nullable=True)
    is_superadmin = Column(Boolean, default=False, nullable=False)
    is_active = Column(Boolean, default=False, nullable=False)
    group_id = Column(PortableUUID(), ForeignKey("groups.id"), index=True)
    dashboards = relationship("Dashboard")
    owned_projects = relationship("Project", backref="owner")
    tokens = relationship("Token", backref="user")
    projects = relationship(
        "Project", secondary=users_projects, backref=backref("users", lazy="subquery")
    )

    @hybrid_property
    def password(self):
        return self._password

    @password.setter
    def password(self, value):
        self._password = generate_password_hash(value)

    def check_password(self, plaintext):
        return check_password_hash(self.password, plaintext)

    def to_dict(self, with_projects=False):
        """An overridden method to include projects"""
        user_dict = super().to_dict()
        if with_projects:
            user_dict["projects"] = [project.to_dict() for project in self.projects]
        return user_dict

    def user_cleanup(self, new_owner, session):
        """
        Cleanup related records when a user is deleted

        Allow exceptions to raise
        SESSION COMMIT HAPPENS IN CALLER, NOT HERE
        The controller should handle exceptions and commit/rollback

        TODO: setup cascades to delete orphans automatically

        :param new_owner: The user who will take ownership of linked records
        :param session: The SQLAlchemy session to use for database operations
        :return: None
        """

        # 1. Clear the many-to-many relationship with projects
        self.projects.clear()

        # 2. Delete tokens associated with the user
        stmt = sqlalchemy_delete(Token).where(Token.user_id == self.id)
        session.execute(stmt)

        # 3. Reassign owned projects to the current user (admin performing deletion)
        stmt = (
            sqlalchemy_update(Project)
            .where(sa_cast(Project.owner_id, sa_text) == sa_cast(self.id, sa_text))
            .values(owner_id=new_owner.id)
        )
        session.execute(stmt)

        # 4. Reassign dashboards to the current user (admin performing deletion)
        # TODO: this field is null on every prod record, evaluate dropping the field
        # or changing to creator_id
        stmt = (
            sqlalchemy_update(Dashboard)
            .where(Dashboard.user_id == self.id)
            .values(user_id=new_owner.id)
        )
        session.execute(stmt)


class Token(Model, ModelMixin):
    __tablename__ = "tokens"
    name = Column(Text, nullable=False)
    token = Column(Text, nullable=False)
    expires = Column(DateTime)
    user_id = Column(PortableUUID(), ForeignKey("users.id"), index=True)
