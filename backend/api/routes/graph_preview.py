"""Previsualización del grafo a partir de textos enviados por coordinación."""

from time import monotonic
from typing import Annotated
from uuid import UUID

import requests
from fastapi import APIRouter, File, Form, UploadFile
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, model_validator

from ...core.config import Config
from ...core.ai_trace import capture_model_trace
from ...integrations.user_ai import resolve_user_config, user_ai_scope
from ...db.connection import set_user_context, transaction
from ...db.courses import get_member_course
from ...db.processing import get_graph_document_chunks
from ...db.sessions import get_session_user
from ...knowledge_graph.preview import GraphPreview, ProcessedFragment, ProcessedSource, TextSource, generate_graph_preview
from .dependencies import BearerToken, ErrorResponse, InvalidSession, error_response

router = APIRouter(prefix="/courses/{courseId}", tags=["Learning"])
_MAX_TEXT_CHARS = 200_000
_MAX_PDF_BYTES = 20 * 1024 * 1024
_PREVIEW_TIMEOUT_SECONDS = 600


class PreviewRequest(BaseModel):
    sources: list[TextSource] = Field(default_factory=list, max_length=10)
    documentIds: list[UUID] = Field(default_factory=list, max_length=10)
    targetConcepts: int | None = Field(default=None, ge=1)
    includePrerequisites: bool = False

    @model_validator(mode="after")
    def check_sources(self):
        if not 1 <= len(self.sources) + len(self.documentIds) <= 10:
            raise ValueError("INVALID_GRAPH_SOURCE_COUNT")
        ids = [source.source_id for source in self.sources] + [str(d) for d in self.documentIds]
        if len(set(ids)) != len(ids):
            raise ValueError("DUPLICATE_GRAPH_SOURCE_ID")
        if sum(len(source.text) for source in self.sources) > _MAX_TEXT_CHARS:
            raise ValueError("GRAPH_PREVIEW_TEXT_TOO_LARGE")
        return self


class PreviewResponse(BaseModel):
    data: GraphPreview


@router.post(
    "/knowledge-graph/preview",
    response_model=PreviewResponse,
    responses={code: {"model": ErrorResponse} for code in (401, 403, 404, 422, 502, 503, 504)},
)
def graph_preview(courseId: UUID, payload: PreviewRequest, token: BearerToken):
    config = _authorize_preview(courseId, token)
    if isinstance(config, JSONResponse):
        return config
    sources: list[TextSource | ProcessedSource] = list(payload.sources)
    if payload.documentIds:
        total = sum(len(source.text) for source in payload.sources)
        with transaction() as connection:
            user_id = get_session_user(connection, token)
            if user_id is None:
                raise InvalidSession
            set_user_context(connection, user_id)
            for document_id in payload.documentIds:
                chunks = get_graph_document_chunks(connection, courseId, document_id)
                if not chunks:
                    return error_response(422, "GRAPH_SOURCE_NOT_READY",
                                          "El documento no está disponible o no se ha procesado.")
                total += chunks[0]["text_length"]
                if total > _MAX_TEXT_CHARS:
                    return error_response(422, "GRAPH_PREVIEW_TEXT_TOO_LARGE",
                                          "El contenido combinado supera los 200 000 caracteres.")
                sources.append(ProcessedSource(
                    str(document_id), chunks[0]["title"],
                    [ProcessedFragment(row["ordinal"], row["section_path"], row["text"],
                                       row["token_estimate"]) for row in chunks],
                ))
    return _generate_preview(
        sources,
        config=config,
        target_concepts=payload.targetConcepts,
        include_prerequisites=payload.includePrerequisites,
    )


@router.post(
    "/knowledge-graph/preview-pdf",
    response_model=PreviewResponse,
    responses={
        code: {"model": ErrorResponse} for code in (401, 403, 404, 413, 415, 422, 502, 503, 504)
    },
)
def graph_preview_pdf(
    courseId: UUID,
    token: BearerToken,
    file: Annotated[UploadFile, File()],
    targetConcepts: Annotated[int | None, Form(ge=1)] = None,
):
    config = _authorize_preview(courseId, token)
    if isinstance(config, JSONResponse):
        return config

    filename = file.filename or ""
    mime = (file.content_type or "").split(";", 1)[0].strip().lower()
    if not filename.lower().endswith(".pdf") or mime not in {
        "application/pdf",
        "application/octet-stream",
    }:
        return error_response(415, "UNSUPPORTED_GRAPH_SOURCE", "Usa un archivo PDF.")
    if len(filename) > 255:
        return error_response(422, "INVALID_FILENAME", "El nombre del archivo es demasiado largo.")
    data = file.file.read(_MAX_PDF_BYTES + 1)
    if not data:
        return error_response(422, "EMPTY_DOCUMENT", "El archivo está vacío.")
    if len(data) > _MAX_PDF_BYTES:
        return error_response(413, "GRAPH_PDF_TOO_LARGE", "El PDF no puede superar 20 MiB.")

    from ...utilities.pdf_to_md.pdf_to_md import NotConvertible, pdf_bytes_to_markdown

    try:
        text = pdf_bytes_to_markdown(data)
    except NotConvertible as exc:
        return error_response(422, "INVALID_GRAPH_SOURCE", str(exc))
    if len(text) > _MAX_TEXT_CHARS:
        return error_response(
            422,
            "GRAPH_PREVIEW_TEXT_TOO_LARGE",
            "El texto convertido supera los 200 000 caracteres.",
        )
    source = TextSource(source_id="uploaded-pdf", title=filename, text=text)
    return _generate_preview([source], config=config, target_concepts=targetConcepts, include_prerequisites=True)


def _authorize_preview(course_id: UUID, token: str):
    with transaction() as connection:
        user_id = get_session_user(connection, token)
        if user_id is None:
            raise InvalidSession
        set_user_context(connection, user_id)
        course = get_member_course(connection, course_id)
        if course is None:
            return error_response(404, "COURSE_NOT_FOUND", "Clase no encontrada.")
        if course.my_role != "coordinator" or course.status != "active":
            return error_response(
                403, "GRAPH_PREVIEW_FORBIDDEN", "La clase no admite esta operación."
            )
        return resolve_user_config(connection, Config.from_env())


def _generate_preview(
    sources: list[TextSource | ProcessedSource], *, config: Config, target_concepts: int | None, include_prerequisites: bool
):

    deadline = monotonic() + _PREVIEW_TIMEOUT_SECONDS
    try:
        with user_ai_scope(config), capture_model_trace() as trace:
            result = generate_graph_preview(
                sources,
                config,
                target_concepts=target_concepts,
                include_prerequisites=include_prerequisites,
                remaining=lambda: max(0.001, deadline - monotonic()),
            )
    except requests.exceptions.Timeout:
        return error_response(
            504, "GRAPH_PREVIEW_TIMEOUT", "El modelo tardó demasiado en responder."
        )
    except requests.exceptions.ConnectionError:
        return error_response(
            503, "GRAPH_PREVIEW_MODEL_UNAVAILABLE", "El modelo no está disponible."
        )
    except requests.exceptions.RequestException:
        return error_response(502, "GRAPH_PREVIEW_MODEL_ERROR", "El modelo devolvió un error.")
    except (ValueError, KeyError, IndexError):
        return error_response(
            502,
            "GRAPH_PREVIEW_INVALID_MODEL_RESPONSE",
            "El modelo devolvió una respuesta inválida.",
        )
    return PreviewResponse(data=result.model_copy(update={"model_trace": trace}))
