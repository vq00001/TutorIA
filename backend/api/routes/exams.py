"""Consulta de exámenes propios y solicitudes de generación."""

from datetime import datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import UUID

import sqlalchemy as sa
from fastapi import APIRouter, Header, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import DBAPIError

from ...core.config import Config
from ...db.courses import get_member_course
from ...db.exam_attempts import list_latest_attempts
from ...db.exams import get_exam, list_exam_questions, list_exams
from ...db.learning_catalog import concepts
from ...db.submissions import CourseUnavailable, SubmissionConflict, submit_generation
from ...integrations.user_ai import requested_model
from .dependencies import (
    GENERATION_QUOTA_MESSAGE,
    AuthenticatedConnection,
    ErrorResponse,
    error_response,
)
from .exam_attempts import AttemptSummary, attempt_summary

router = APIRouter(prefix="/courses/{courseId}/exams", tags=["Exams"])
_ERRORS = {code: {"model": ErrorResponse} for code in (401, 404, 422)}
ExamKind = Literal["diagnostic", "practice"]
QuestionKind = Literal["alternatives", "multiple", "development", "true_false"]
Difficulty = Literal["easy", "medium", "hard"]


class GenerateExamRequest(BaseModel):
    conceptIds: list[UUID] = Field(min_length=1, max_length=20)
    questionCount: int = Field(ge=1, le=20)
    kind: ExamKind = "practice"
    difficulty: Difficulty = "medium"
    durationMinutes: int = Field(default=30, ge=1, le=120)
    questionTypes: list[Literal["alternatives", "multiple", "development", "true-false"]] | None = (
        Field(default=None, min_length=1, max_length=4)
    )

    @field_validator("conceptIds", "questionTypes")
    @classmethod
    def unique_items(cls, value: list | None) -> list | None:
        if value is not None and len(set(value)) != len(value):
            raise ValueError("No se permiten elementos repetidos")
        return value


def _course_has_concepts(connection, course_id: UUID, concept_ids: list[UUID]) -> bool:
    found = connection.scalar(
        sa.select(sa.func.count())
        .select_from(concepts)
        .where(concepts.c.course_id == course_id, concepts.c.id.in_(concept_ids))
    )
    return found == len(concept_ids)


class ExamSummary(BaseModel):
    id: UUID
    generationId: UUID
    title: str
    kind: ExamKind
    status: Literal["ready", "invalidated"]
    durationSeconds: int
    publishedAt: datetime
    questionCount: int
    lastAttempt: AttemptSummary | None


class ExamOption(BaseModel):
    id: UUID
    position: int
    text: str


class ExamQuestion(BaseModel):
    id: UUID
    position: int
    kind: QuestionKind
    prompt: str
    maxPoints: float
    conceptId: UUID | None
    conceptLabel: str | None
    options: list[ExamOption]


class ExamDetail(ExamSummary):
    questions: list[ExamQuestion]


class ExamsResponse(BaseModel):
    data: list[ExamSummary]


class ExamResponse(BaseModel):
    data: ExamDetail


class AcceptedExam(BaseModel):
    generationId: UUID
    jobId: UUID


class AcceptedResponse(BaseModel):
    data: AcceptedExam


def _summary(row, last_attempt=None) -> ExamSummary:
    return ExamSummary(
        id=row.id,
        generationId=row.generation_id,
        title=row.title,
        kind=row.kind,
        status=row.status,
        durationSeconds=row.duration_seconds,
        publishedAt=row.published_at,
        questionCount=row.question_count,
        lastAttempt=attempt_summary(last_attempt) if last_attempt is not None else None,
    )


@router.get("", response_model=ExamsResponse, responses=_ERRORS)
def exams_index(
    courseId: UUID,
    connection: AuthenticatedConnection,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> ExamsResponse | JSONResponse:
    if get_member_course(connection, courseId) is None:
        return error_response(404, "COURSE_NOT_FOUND", "Clase no encontrada.")
    rows = list_exams(connection, courseId, limit=limit)
    latest = list_latest_attempts(connection, courseId, [row.id for row in rows])
    return ExamsResponse(data=[_summary(row, latest.get(row.id)) for row in rows])


@router.get("/{examId}", response_model=ExamResponse, responses=_ERRORS)
def exams_detail(
    courseId: UUID,
    examId: UUID,
    connection: AuthenticatedConnection,
) -> ExamResponse | JSONResponse:
    row = get_exam(connection, courseId, examId)
    if row is None:
        return error_response(404, "EXAM_NOT_FOUND", "Examen no encontrado.")
    questions = [
        ExamQuestion(
            id=item.id,
            position=item.position,
            kind=item.kind,
            prompt=item.prompt,
            maxPoints=float(item.max_points),
            conceptId=item.concept_id,
            conceptLabel=item.concept_label,
            options=item.options,
        )
        for item in list_exam_questions(connection, courseId, examId)
    ]
    latest = list_latest_attempts(connection, courseId, [row.id]).get(row.id)
    return ExamResponse(data=ExamDetail(**_summary(row, latest).model_dump(), questions=questions))


@router.post(
    "",
    status_code=202,
    response_model=AcceptedResponse,
    responses={**_ERRORS, **{code: {"model": ErrorResponse} for code in (403, 409, 429)}},
)
def exams_generate(
    courseId: UUID,
    payload: GenerateExamRequest,
    connection: AuthenticatedConnection,
    key: Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=128)],
) -> AcceptedResponse | JSONResponse:
    if not key.strip():
        return error_response(422, "INVALID_IDEMPOTENCY_KEY", "La clave no puede estar vacía.")
    if get_member_course(connection, courseId) is None:
        return error_response(404, "COURSE_NOT_FOUND", "Clase no encontrada.")
    if not _course_has_concepts(connection, courseId, payload.conceptIds):
        return error_response(422, "UNKNOWN_CONCEPT", "Algún concepto no pertenece a la clase.")
    try:
        config = Config.from_env()
        result = submit_generation(
            connection,
            courseId,
            key=key,
            kind="exam",
            provider="ai_gateway",
            model_name=requested_model(connection),
            model_revision=config.model_llm_revision,
            prompt_version="v1",
            deadline_at=datetime.now(timezone.utc) + timedelta(minutes=15),
            payload={
                "concept_ids": [str(concept_id) for concept_id in payload.conceptIds],
                "exam_kind": payload.kind,
                "difficulty": payload.difficulty,
                "question_count": payload.questionCount,
                "duration_seconds": payload.durationMinutes * 60,
                "question_types": [kind.replace("-", "_") for kind in payload.questionTypes]
                if payload.questionTypes is not None
                else None,
            },
        )
    except CourseUnavailable:
        return error_response(403, "EXAM_FORBIDDEN", "La clase no admite generación de exámenes.")
    except SubmissionConflict:
        return error_response(409, "IDEMPOTENCY_CONFLICT", "La clave ya se usó con otra solicitud.")
    except DBAPIError as exc:
        sqlstate = getattr(exc.orig, "sqlstate", None)
        primary = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
        if (sqlstate, primary) == ("23514", "GENERATION_QUOTA_EXCEEDED"):
            return error_response(429, primary, GENERATION_QUOTA_MESSAGE)
        if sqlstate == "42501":
            return error_response(403, "EXAM_FORBIDDEN", "La cuenta no puede generar exámenes.")
        raise
    return AcceptedResponse(
        data=AcceptedExam(generationId=result["generation_id"], jobId=result["job_id"])
    )
