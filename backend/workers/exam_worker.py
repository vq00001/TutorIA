"""Generación y publicación de exámenes privados vinculados a conceptos del curso."""

import json
from uuid import UUID

import requests
from sqlalchemy import cast, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import DBAPIError

from ..core.config import Config
from ..core.exam import (
    ExamConcept,
    ExamFragment,
    InvalidExamResponse,
    build_exam_prompt,
    exam_title,
    parse_exam_response,
    spec_from_payload,
)
from ..db.connection import set_user_context
from ..db.vector_search import generation_sources_for_hits, search_course_chunks
from ..integrations.embeddings import embed
from ..integrations.llm import chat_completion

MAX_FRAGMENTS = 12
LLM_ATTEMPTS = 2


class ExamConceptsUnavailable(ValueError):
    pass


def exam_failure(exc: Exception) -> tuple[str, bool]:
    if isinstance(exc, ExamConceptsUnavailable):
        return "EXAM_CONCEPTS_UNAVAILABLE", False
    if isinstance(exc, InvalidExamResponse):
        return "EXAM_INVALID_RESPONSE", False
    if isinstance(exc, (requests.Timeout, requests.ConnectionError)):
        return "EXAM_PROVIDER_UNAVAILABLE", True
    if isinstance(exc, requests.HTTPError) and exc.response is not None:
        status = exc.response.status_code
        if status in (408, 429) or status >= 500:
            return "EXAM_PROVIDER_UNAVAILABLE", True
    if isinstance(exc, DBAPIError):
        reason = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
        if reason in ("INVALID_GENERATION_SOURCE", "INVALID_QUESTION_SOURCES"):
            return "EXAM_SOURCES_CHANGED", True
        if reason == "JOB_LEASE_LOST":
            return "JOB_LEASE_LOST", False
    return "EXAM_GENERATION_FAILED", False


def load_exam_job_context(connection, job) -> tuple[list[ExamConcept], str] | None:
    data = connection.scalar(select(func.app.read_exam_job_context(job.id, job.lease_token)))
    if not isinstance(data, dict):
        return None
    concepts = [
        ExamConcept(UUID(item["id"]), item["label"], item.get("description") or "")
        for item in data.get("concepts", [])
    ]
    return concepts, data.get("model_name")


def _retrieve(engine, job, config: Config, space_id: UUID, concepts) -> tuple[list, list]:
    """Busca fragmentos por concepto, sin repetir el mismo fragmento padre."""
    queries = ["\n".join(filter(None, (c.label, c.description))) for c in concepts]
    vectors = embed(config, queries)
    hits, fragments, seen = [], [], set()
    with engine.begin() as connection:
        set_user_context(connection, job.requested_by)
        for concept, vector in zip(concepts, vectors, strict=True):
            for hit in search_course_chunks(
                connection,
                job.course_id,
                space_id,
                vector,
                limit=config.retrieval_limit,
                threshold=config.similarity_threshold,
            ):
                if hit["parent_id"] in seen or len(hits) >= MAX_FRAGMENTS:
                    continue
                seen.add(hit["parent_id"])
                hits.append(hit)
                title = (hit["locator"] or {}).get("title") or "Documento del curso"
                fragments.append(ExamFragment(len(hits), concept.id, title, hit["parent_text"]))
    return hits, fragments


def process_exam_job(engine, job, config: Config, space_id: UUID) -> UUID:
    with engine.begin() as connection:
        context = load_exam_job_context(connection, job)
    if context is None:
        raise ExamConceptsUnavailable()
    concepts, model_name = context
    try:
        spec = spec_from_payload(job.payload, concepts)
    except InvalidExamResponse as exc:
        raise ExamConceptsUnavailable() from exc

    hits, fragments = _retrieve(engine, job, config, space_id, spec.concepts)
    prompt = build_exam_prompt(spec, fragments)
    for attempt in range(LLM_ATTEMPTS):
        answer = chat_completion(
            config,
            prompt,
            model=model_name,
            max_tokens=6000,
            timeout=300,
            response_format={"type": "json_object"},
        )
        try:
            questions = parse_exam_response(answer, spec, source_count=len(hits))
            break
        except InvalidExamResponse:
            if attempt == LLM_ATTEMPTS - 1:
                raise
    body = json.dumps(
        {"messages": [{"role": "user", "content": prompt}]}, ensure_ascii=False
    ).encode()

    with engine.begin() as connection:
        request_id = connection.scalar(
            select(
                func.app.record_job_request(
                    job.id, job.lease_token, body, cast(generation_sources_for_hits(hits), JSONB)
                )
            )
        )
        payload = {"request_id": str(request_id), "questions": questions}
        return connection.scalar(
            select(
                func.app.publish_exam_job(
                    job.id,
                    job.lease_token,
                    exam_title(spec),
                    spec.exam_kind,
                    spec.duration_seconds,
                    cast(payload, JSONB),
                )
            )
        )
