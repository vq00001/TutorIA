"""Solicitud de lecciones privadas para los nodos del grafo."""

from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy.exc import DBAPIError

from ...core.config import Config
from ...integrations.user_ai import requested_model
from ...core.lesson import NodeOrigin
from ...db.courses import get_member_course
from ...db.generated_materials import get_generated_material
from ...db.lessons import request_lesson
from .dependencies import (
    GENERATION_QUOTA_MESSAGE,
    AuthenticatedConnection,
    ErrorResponse,
    error_response,
)
from .materials import MaterialResponse, material_response

router = APIRouter(prefix="/courses/{courseId}/lessons", tags=["Learning"])


class LessonInput(BaseModel):
    nodeId: UUID
    origin: NodeOrigin


class AcceptedLesson(BaseModel):
    generationId: UUID
    jobId: UUID


class AcceptedLessonResponse(BaseModel):
    data: AcceptedLesson


@router.post(
    "",
    response_model=MaterialResponse,
    responses={
        202: {"model": AcceptedLessonResponse},
        **{code: {"model": ErrorResponse} for code in (401, 403, 404, 422, 429)},
    },
)
def lessons_request(
    courseId: UUID, payload: LessonInput, connection: AuthenticatedConnection
) -> MaterialResponse | JSONResponse:
    if get_member_course(connection, courseId) is None:
        return error_response(404, "COURSE_NOT_FOUND", "Clase no encontrada.")

    config = Config.from_env()
    try:
        with connection.begin_nested():
            result = request_lesson(
                connection,
                courseId,
                payload.nodeId,
                origin=payload.origin,
                deadline_at=datetime.now(timezone.utc) + timedelta(minutes=15),
                provider="ai_gateway",
                model_name=requested_model(connection),
                model_revision=config.model_llm_revision,
                prompt_version="v1",
            )
    except DBAPIError as exc:
        sqlstate = getattr(exc.orig, "sqlstate", None)
        reason = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
        if (sqlstate, reason) == ("22023", "LESSON_NODE_NOT_FOUND"):
            return error_response(404, reason, "Nodo no encontrado.")
        if (sqlstate, reason) == ("23514", "GENERATION_QUOTA_EXCEEDED"):
            return error_response(429, reason, GENERATION_QUOTA_MESSAGE)
        if sqlstate == "42501":
            return error_response(403, "LESSON_FORBIDDEN", "La cuenta no puede solicitar lecciones.")
        raise

    if result.job_id is not None:
        accepted = AcceptedLessonResponse(
            data=AcceptedLesson(generationId=result.generation_id, jobId=result.job_id)
        )
        return JSONResponse(status_code=202, content=accepted.model_dump(mode="json"))

    row = get_generated_material(connection, courseId, result.material_id)
    if row is None or row.status != "active":
        return error_response(404, "MATERIAL_NOT_FOUND", "Material no encontrado.")
    return material_response(courseId, row, connection)
