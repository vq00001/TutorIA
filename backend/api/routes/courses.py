"""Rutas de clases y membresías."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy.engine import Connection
from sqlalchemy.exc import DBAPIError

from ...db.courses import (
    create_course,
    get_member_course,
    list_course_members,
    page_member_courses,
    update_course,
)
from ...db.learning_progress import course_mastery_totals, mastery_percent
from .dependencies import AuthenticatedConnection, ErrorResponse, error_response

router = APIRouter(tags=["Courses"])


class CreateCourseRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    description: str
    objectives: str
    subject: str = Field(default="", max_length=150)
    color: Literal["mauve", "blue", "green", "peach", "pink", "yellow", "teal", "lavender"] = (
        "mauve"
    )
    icon: str = Field(default="✦", max_length=16)

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value

    @field_validator("name", "description", "objectives", "subject", "icon")
    @classmethod
    def reject_null_bytes(cls, value: str) -> str:
        if "\x00" in value:
            raise ValueError("Texto inválido")
        return value


class CourseMember(BaseModel):
    userId: UUID
    displayName: str
    role: Literal["coordinator", "student"]
    joinedAt: datetime
    rowVersion: int


class CourseData(BaseModel):
    id: UUID
    name: str
    description: str
    objectives: str
    subject: str
    color: str
    icon: str
    status: Literal["active", "archived"]
    myRole: Literal["coordinator", "student"]
    ownerId: UUID | None
    rowVersion: int
    # Conceptos dominados por el usuario sobre el total del curso (0–100).
    progress: int = 0
    masteredConcepts: int = 0
    totalConcepts: int = 0
    members: list[CourseMember] | None = None


class CourseResponse(BaseModel):
    data: CourseData


class CoursePage(BaseModel):
    page: int
    pageSize: int
    total: int


class CourseListResponse(BaseModel):
    data: list[CourseData]
    meta: CoursePage


class CourseMembersResponse(BaseModel):
    data: list[CourseMember]


def _course_data(row, members=None, mastery: tuple[int, int] = (0, 0)) -> CourseData:
    mastered, total = mastery
    return CourseData(
        id=row.id,
        name=row.name,
        description=row.description,
        objectives=row.objectives,
        subject=row.subject,
        color=row.color,
        icon=row.icon,
        status=row.status,
        myRole=row.my_role,
        ownerId=row.created_by,
        rowVersion=row.row_version,
        progress=mastery_percent(mastered, total),
        masteredConcepts=mastered,
        totalConcepts=total,
        members=members,
    )


def _members(connection: Connection, course_id: UUID) -> list[CourseMember]:
    return [
        CourseMember(
            userId=row.user_id,
            displayName=row.display_name,
            role=row.role,
            joinedAt=row.joined_at,
            rowVersion=row.row_version,
        )
        for row in list_course_members(connection, course_id)
    ]


def _course_not_found() -> JSONResponse:
    return error_response(404, "COURSE_NOT_FOUND", "Clase no encontrada.")


@router.get(
    "/courses",
    response_model=CourseListResponse,
    response_model_exclude_unset=True,
    responses={401: {"model": ErrorResponse}},
)
def courses_index(
    connection: AuthenticatedConnection,
    page: Annotated[int, Query(ge=1)] = 1,
    pageSize: Annotated[int, Query(ge=1, le=100)] = 20,
) -> CourseListResponse:
    rows, total = page_member_courses(connection, page=page, page_size=pageSize)
    mastery = course_mastery_totals(connection, [row.id for row in rows])
    return CourseListResponse(
        data=[_course_data(row, mastery=mastery.get(row.id, (0, 0))) for row in rows],
        meta=CoursePage(page=page, pageSize=pageSize, total=total),
    )


@router.post(
    "/courses",
    status_code=201,
    response_model=CourseResponse,
    responses={
        401: {"model": ErrorResponse},
        403: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
def courses_create(
    payload: CreateCourseRequest, connection: AuthenticatedConnection
) -> CourseResponse | JSONResponse:
    try:
        with connection.begin_nested():
            course_id = create_course(connection, **payload.model_dump())
    except DBAPIError as error:
        if getattr(error.orig, "sqlstate", None) == "42501":
            return error_response(403, "COURSE_FORBIDDEN", "La cuenta no puede crear clases.")
        raise
    row = get_member_course(connection, course_id)
    return CourseResponse(data=_course_data(row, _members(connection, course_id)))


@router.get(
    "/courses/{courseId}",
    response_model=CourseResponse,
    responses={401: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
)
def courses_detail(
    courseId: UUID, connection: AuthenticatedConnection
) -> CourseResponse | JSONResponse:
    row = get_member_course(connection, courseId)
    if row is None:
        return _course_not_found()
    mastery = course_mastery_totals(connection, [courseId]).get(courseId, (0, 0))
    return CourseResponse(data=_course_data(row, _members(connection, courseId), mastery))


@router.get(
    "/courses/{courseId}/members",
    response_model=CourseMembersResponse,
    responses={401: {"model": ErrorResponse}, 404: {"model": ErrorResponse}},
)
def courses_members(
    courseId: UUID, connection: AuthenticatedConnection
) -> CourseMembersResponse | JSONResponse:
    if get_member_course(connection, courseId) is None:
        return _course_not_found()
    return CourseMembersResponse(data=_members(connection, courseId))


class CourseUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    rowVersion: int = Field(ge=1, lt=9223372036854775807)
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = None
    objectives: str | None = None
    subject: str | None = Field(default=None, max_length=150)
    color: (
        Literal["mauve", "blue", "green", "peach", "pink", "yellow", "teal", "lavender"] | None
    ) = None
    icon: str | None = Field(default=None, max_length=16)

    @field_validator("name", mode="before")
    @classmethod
    def trim_name(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_changes(self):
        changes = self.model_dump(exclude_unset=True, exclude={"rowVersion"})
        if not changes or any(value is None or "\x00" in value for value in changes.values()):
            raise ValueError("Envía al menos un campo editable válido")
        return self


@router.patch(
    "/courses/{courseId}",
    response_model=CourseResponse,
    responses={code: {"model": ErrorResponse} for code in (401, 403, 404, 409, 422)},
)
def courses_update(
    courseId: UUID,
    payload: CourseUpdateRequest,
    connection: AuthenticatedConnection,
) -> CourseResponse | JSONResponse:
    row = get_member_course(connection, courseId)
    if row is None:
        return _course_not_found()
    if row.my_role != "coordinator":
        return error_response(403, "COURSE_FORBIDDEN", "La cuenta no puede editar la clase.")
    changes = payload.model_dump(exclude_unset=True, exclude={"rowVersion"})
    try:
        with connection.begin_nested():
            updated = update_course(connection, courseId, payload.rowVersion, **changes)
    except DBAPIError as exc:
        if getattr(exc.orig, "sqlstate", None) == "42501":
            return error_response(403, "COURSE_FORBIDDEN", "La cuenta no puede editar la clase.")
        raise
    if not updated:
        return error_response(409, "COURSE_VERSION_CONFLICT", "La versión de la clase cambió.")
    return CourseResponse(
        data=_course_data(
            get_member_course(connection, courseId),
            _members(connection, courseId),
            course_mastery_totals(connection, [courseId]).get(courseId, (0, 0)),
        )
    )
