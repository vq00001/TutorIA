"""Inicio, entrega y resultados de intentos de examen."""

from datetime import datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from sqlalchemy.exc import DBAPIError

from ...db.exam_attempts import (
    ExamAnswer,
    get_exam_attempt,
    list_attempt_answers,
    list_attempt_solutions,
    list_exam_attempts,
    review_development_answer,
    skip_development_reviews,
    start_exam_attempt,
    submit_exam_attempt,
)
from ...db.exams import get_exam, list_exam_questions
from .dependencies import AuthenticatedConnection, ErrorResponse, error_response

router = APIRouter(prefix="/courses/{courseId}/exams/{examId}/attempts", tags=["Exams"])
_ERRORS = {code: {"model": ErrorResponse} for code in (401, 404, 422)}
_WRITE_ERRORS = {**_ERRORS, **{code: {"model": ErrorResponse} for code in (403, 409)}}


class AnswerInput(BaseModel):
    questionId: UUID
    selectedOptionIds: list[UUID] = Field(default_factory=list, max_length=6)
    textAnswer: str | None = Field(default=None, max_length=20000)

    @field_validator("textAnswer")
    @classmethod
    def validate_text(cls, value: str | None) -> str | None:
        if value is not None and "\x00" in value:
            raise ValueError("Respuesta inválida")
        return value


class SubmitAttemptRequest(BaseModel):
    answers: list[AnswerInput] = Field(max_length=20)


class DevelopmentReviewRequest(BaseModel):
    points: Decimal = Field(ge=0, le=Decimal("999.99999"), decimal_places=5)
    feedback: str = Field(min_length=1, max_length=10000)

    @field_validator("feedback")
    @classmethod
    def validate_feedback(cls, value: str) -> str:
        if not value.strip() or "\x00" in value:
            raise ValueError("Feedback inválido")
        return value


class AnswerResult(BaseModel):
    answerId: UUID
    questionId: UUID
    selectedOptionIds: list[UUID]
    textAnswer: str | None
    points: float | None
    feedback: str | None
    # skipped: autoevaluación omitida; no suma al puntaje ni se puede revisar después.
    gradeStatus: Literal["accepted", "needs_review", "skipped"]
    gradeMethod: Literal["deterministic", "manual"] | None


AttemptStatus = Literal["in_progress", "expired", "graded", "needs_review", "invalidated"]


class AttemptSummary(BaseModel):
    id: UUID
    examId: UUID
    attemptNo: int
    status: AttemptStatus
    startedAt: datetime
    deadlineAt: datetime
    submittedAt: datetime | None
    gradedAt: datetime | None
    scorePercent: float | None


class Attempt(AttemptSummary):
    answers: list[AnswerResult]


class AttemptResponse(BaseModel):
    data: Attempt


class AttemptListResponse(BaseModel):
    data: list[AttemptSummary]


class ReviewOption(BaseModel):
    id: UUID
    position: int
    text: str


class QuestionSource(BaseModel):
    documentId: UUID
    title: str


class ReviewedQuestion(BaseModel):
    questionId: UUID
    position: int
    kind: Literal["alternatives", "multiple", "development", "true_false"]
    prompt: str
    maxPoints: float
    conceptId: UUID | None
    conceptLabel: str | None
    options: list[ReviewOption]
    correctOptionIds: list[UUID]
    explanation: str
    expectedAnswer: str | None
    rubric: dict | None
    sources: list[QuestionSource]
    answer: AnswerResult


class AttemptReview(AttemptSummary):
    questions: list[ReviewedQuestion]


class AttemptReviewResponse(BaseModel):
    data: AttemptReview


def score(value: Decimal | None) -> float | None:
    """Redondea puntajes Numeric(8,5) para la API."""
    return None if value is None else round(float(value), 2)


def attempt_status(row) -> AttemptStatus:
    """Un intento abierto cuyo plazo pasó se informa como vencido."""
    if row.status == "in_progress" and row.deadline_at <= datetime.now(timezone.utc):
        return "expired"
    return row.status


def attempt_summary(row) -> AttemptSummary:
    return AttemptSummary(
        id=row.id,
        examId=row.exam_id,
        attemptNo=row.attempt_no,
        status=attempt_status(row),
        startedAt=row.started_at,
        deadlineAt=row.deadline_at,
        submittedAt=row.submitted_at,
        gradedAt=row.graded_at,
        scorePercent=score(row.score_percent),
    )


def answer_result(item) -> AnswerResult:
    return AnswerResult(
        answerId=item.id,
        questionId=item.question_id,
        selectedOptionIds=item.selected_option_ids,
        textAnswer=item.text_answer,
        points=None if item.points is None else float(item.points),
        feedback=item.feedback,
        gradeStatus=item.grade_status,
        gradeMethod=item.grade_method,
    )


def _not_found() -> JSONResponse:
    return error_response(404, "ATTEMPT_NOT_FOUND", "Intento no encontrado.")


def _read_attempt(connection, course_id: UUID, exam_id: UUID, attempt_id: UUID):
    row = get_exam_attempt(connection, course_id, attempt_id)
    return row if row is not None and row.exam_id == exam_id else None


def _result(connection, course_id: UUID, row) -> AttemptResponse:
    summary = attempt_summary(row)
    answers = []
    if summary.status in ("graded", "needs_review"):
        answers = [
            answer_result(item) for item in list_attempt_answers(connection, course_id, row.id)
        ]
    return AttemptResponse(data=Attempt(**summary.model_dump(), answers=answers))


def _write_error(exc: DBAPIError) -> JSONResponse | None:
    sqlstate = getattr(exc.orig, "sqlstate", None)
    if sqlstate == "42501":
        return error_response(403, "ATTEMPT_FORBIDDEN", "El intento no admite esta operación.")
    primary = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
    if sqlstate == "23514" and primary in ("INVALID_EXAM_ANSWERS", "INVALID_ANSWER_OPTIONS"):
        return error_response(422, primary, "Revisa las respuestas del examen.")
    return None


@router.get("", response_model=AttemptListResponse, responses=_ERRORS)
def attempts_index(
    courseId: UUID,
    examId: UUID,
    connection: AuthenticatedConnection,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AttemptListResponse | JSONResponse:
    if get_exam(connection, courseId, examId) is None:
        return error_response(404, "EXAM_NOT_FOUND", "Examen no encontrado.")
    rows = list_exam_attempts(connection, courseId, examId, limit=limit)
    return AttemptListResponse(data=[attempt_summary(row) for row in rows])


@router.post("", response_model=AttemptResponse, responses=_WRITE_ERRORS)
def attempts_start(
    courseId: UUID,
    examId: UUID,
    connection: AuthenticatedConnection,
) -> AttemptResponse | JSONResponse:
    exam = get_exam(connection, courseId, examId)
    if exam is None:
        return error_response(404, "EXAM_NOT_FOUND", "Examen no encontrado.")
    if exam.status != "ready":
        return error_response(409, "EXAM_UNAVAILABLE", "El examen ya no está disponible.")
    try:
        with connection.begin_nested():
            attempt = start_exam_attempt(connection, courseId, examId)
    except DBAPIError as exc:
        response = _write_error(exc)
        if response is not None:
            return response
        raise
    return _result(connection, courseId, get_exam_attempt(connection, courseId, attempt))


@router.get("/{attemptId}", response_model=AttemptResponse, responses=_ERRORS)
def attempts_detail(
    courseId: UUID,
    examId: UUID,
    attemptId: UUID,
    connection: AuthenticatedConnection,
) -> AttemptResponse | JSONResponse:
    row = _read_attempt(connection, courseId, examId, attemptId)
    return _result(connection, courseId, row) if row is not None else _not_found()


@router.get(
    "/{attemptId}/review",
    response_model=AttemptReviewResponse,
    responses={**_ERRORS, 409: {"model": ErrorResponse}},
)
def attempts_review(
    courseId: UUID,
    examId: UUID,
    attemptId: UUID,
    connection: AuthenticatedConnection,
) -> AttemptReviewResponse | JSONResponse:
    row = _read_attempt(connection, courseId, examId, attemptId)
    if row is None:
        return _not_found()
    summary = attempt_summary(row)
    if summary.status == "invalidated":
        return error_response(409, "EXAM_UNAVAILABLE", "El examen ya no está disponible.")
    if summary.status not in ("graded", "needs_review"):
        return error_response(409, "ATTEMPT_NOT_SUBMITTED", "El intento aún no se ha entregado.")
    try:
        with connection.begin_nested():
            solutions = {
                item.question_id: item
                for item in list_attempt_solutions(connection, courseId, attemptId)
            }
    except DBAPIError as exc:
        if getattr(exc.orig, "sqlstate", None) == "42501":
            return error_response(409, "EXAM_UNAVAILABLE", "El examen ya no está disponible.")
        raise
    answers = {
        item.question_id: answer_result(item)
        for item in list_attempt_answers(connection, courseId, attemptId)
    }
    questions = [
        ReviewedQuestion(
            questionId=item.id,
            position=item.position,
            kind=item.kind,
            prompt=item.prompt,
            maxPoints=float(item.max_points),
            conceptId=item.concept_id,
            conceptLabel=item.concept_label,
            options=item.options,
            correctOptionIds=solutions[item.id].correct_option_ids,
            explanation=solutions[item.id].explanation,
            expectedAnswer=solutions[item.id].expected_answer,
            rubric=solutions[item.id].rubric,
            sources=solutions[item.id].sources,
            answer=answers[item.id],
        )
        for item in list_exam_questions(connection, courseId, examId)
        if item.id in solutions and item.id in answers
    ]
    return AttemptReviewResponse(data=AttemptReview(**summary.model_dump(), questions=questions))


@router.post("/{attemptId}/submissions", response_model=AttemptResponse, responses=_WRITE_ERRORS)
def attempts_submit(
    courseId: UUID,
    examId: UUID,
    attemptId: UUID,
    payload: SubmitAttemptRequest,
    connection: AuthenticatedConnection,
) -> AttemptResponse | JSONResponse:
    row = _read_attempt(connection, courseId, examId, attemptId)
    if row is None:
        return _not_found()
    if row.status == "invalidated":
        return error_response(409, "EXAM_UNAVAILABLE", "El examen ya no está disponible.")
    items = [
        ExamAnswer(item.questionId, item.selectedOptionIds, item.textAnswer)
        for item in payload.answers
    ]
    try:
        with connection.begin_nested():
            submitted = submit_exam_attempt(connection, courseId, attemptId, items)
    except DBAPIError as exc:
        response = _write_error(exc)
        if response is not None:
            return response
        raise
    if submitted is None:
        return error_response(409, "ATTEMPT_EXPIRED", "El plazo del intento venció.")
    return _result(connection, courseId, get_exam_attempt(connection, courseId, attemptId))


@router.put(
    "/{attemptId}/answers/{answerId}/review",
    response_model=AttemptResponse,
    responses=_WRITE_ERRORS,
)
def attempts_review_development(
    courseId: UUID,
    examId: UUID,
    attemptId: UUID,
    answerId: UUID,
    payload: DevelopmentReviewRequest,
    connection: AuthenticatedConnection,
) -> AttemptResponse | JSONResponse:
    row = _read_attempt(connection, courseId, examId, attemptId)
    if row is None:
        return _not_found()
    if row.status == "invalidated":
        return error_response(409, "EXAM_UNAVAILABLE", "El examen ya no está disponible.")
    try:
        with connection.begin_nested():
            review_development_answer(
                connection,
                courseId,
                attemptId,
                answerId,
                points=payload.points,
                feedback=payload.feedback,
            )
    except DBAPIError as exc:
        sqlstate = getattr(exc.orig, "sqlstate", None)
        primary = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
        if sqlstate == "23514":
            if primary == "INVALID_DEVELOPMENT_REVIEW":
                return error_response(422, primary, "Revisa la respuesta y la nota asignada.")
            if primary in ("ATTEMPT_NOT_SUBMITTED", "ANSWER_NOT_PENDING_REVIEW"):
                return error_response(409, primary, "La respuesta no está pendiente de revisión.")
        response = _write_error(exc)
        if response is not None:
            return response
        raise
    return _result(connection, courseId, get_exam_attempt(connection, courseId, attemptId))


@router.post(
    "/{attemptId}/review/skip",
    response_model=AttemptResponse,
    responses=_WRITE_ERRORS,
)
def attempts_skip_review(
    courseId: UUID,
    examId: UUID,
    attemptId: UUID,
    connection: AuthenticatedConnection,
) -> AttemptResponse | JSONResponse:
    """Cierra el intento sin autoevaluar el desarrollo.

    El puntaje se calcula solo con las preguntas autocorregidas; si todas eran de
    desarrollo, el intento queda sin puntaje. Es definitivo.
    """
    row = _read_attempt(connection, courseId, examId, attemptId)
    if row is None:
        return _not_found()
    if row.status == "invalidated":
        return error_response(409, "EXAM_UNAVAILABLE", "El examen ya no está disponible.")
    try:
        with connection.begin_nested():
            skip_development_reviews(connection, courseId, attemptId)
    except DBAPIError as exc:
        sqlstate = getattr(exc.orig, "sqlstate", None)
        primary = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
        if (sqlstate, primary) == ("23514", "ATTEMPT_NOT_PENDING_REVIEW"):
            return error_response(409, primary, "El intento no tiene autoevaluaciones pendientes.")
        response = _write_error(exc)
        if response is not None:
            return response
        raise
    return _result(connection, courseId, get_exam_attempt(connection, courseId, attemptId))
