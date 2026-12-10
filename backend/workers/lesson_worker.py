"""Generación y publicación de lecciones privadas a partir del grafo."""

import json
from uuid import UUID, uuid4

import requests
from sqlalchemy import cast, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import DBAPIError

from ..core.config import Config
from ..core.ai_trace import capture_model_trace
from ..core.lesson import build_lesson_content, build_lesson_prompt
from ..db.connection import set_user_context
from ..db.lesson_context import load_lesson_job_context
from ..db.vector_search import generation_sources_for_hits, search_course_chunks
from ..integrations.embeddings import embed
from ..integrations.llm import chat_completion
from ..integrations.user_ai import resolve_user_config


class LessonNodeNotFound(ValueError):
    pass


def lesson_failure(exc: Exception) -> tuple[str, bool]:
    if isinstance(exc, LessonNodeNotFound):
        return "LESSON_NODE_NOT_FOUND", False
    if isinstance(exc, (requests.Timeout, requests.ConnectionError)):
        return "LESSON_PROVIDER_UNAVAILABLE", True
    if isinstance(exc, requests.HTTPError) and exc.response is not None:
        status = exc.response.status_code
        if status in (408, 429) or status >= 500:
            return "LESSON_PROVIDER_UNAVAILABLE", True
    if isinstance(exc, DBAPIError):
        reason = getattr(getattr(exc.orig, "diag", None), "message_primary", None)
        if reason == "INVALID_GENERATION_SOURCE":
            return "LESSON_SOURCES_CHANGED", True
        if reason == "JOB_LEASE_LOST":
            return "JOB_LEASE_LOST", False
        if reason == "LESSON_NODE_NOT_FOUND":
            return "LESSON_NODE_NOT_FOUND", False
    if isinstance(exc, ValueError):
        return "LESSON_INVALID_RESPONSE", False
    return "LESSON_GENERATION_FAILED", False


def process_lesson_job(engine, job, config: Config, space_id: UUID) -> UUID:
    with engine.begin() as connection:
        prepared = load_lesson_job_context(connection, job.id, job.lease_token)
    if prepared is None:
        raise LessonNodeNotFound()
    context, model_name = prepared

    query = "\n".join(filter(None, (context.node.label, context.node.description)))
    query_vector = embed(config, [query])[0]
    with engine.begin() as connection:
        set_user_context(connection, job.requested_by)
        lesson_config = resolve_user_config(connection, config, model=model_name)
        hits = search_course_chunks(
            connection,
            job.course_id,
            space_id,
            query_vector,
            limit=config.retrieval_limit,
            threshold=config.similarity_threshold,
        )

    fragments = [hit["parent_text"] for hit in hits]
    prompt = build_lesson_prompt(context, fragments)
    with capture_model_trace() as trace:
        answer = chat_completion(lesson_config, prompt, max_tokens=1500)
    content = build_lesson_content(answer, fragments=fragments).model_dump()
    body = json.dumps(
        {"messages": [{"role": "user", "content": prompt}]}, ensure_ascii=False
    ).encode()

    with engine.begin() as connection:
        request_id = connection.scalar(
            select(func.app.record_job_request(
                job.id, job.lease_token, body, cast(generation_sources_for_hits(hits), JSONB)
            ))
        )
        if trace:
            connection.execute(select(func.app.record_job_model_trace(
                job.id, job.lease_token,
                cast([item.model_dump() for item in trace], JSONB),
            )))
        return connection.scalar(
            select(func.app.publish_lesson_job(
                job.id, job.lease_token, request_id, uuid4(), context.node.label, cast(content, JSONB)
            ))
        )
