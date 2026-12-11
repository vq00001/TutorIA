"""Generación y publicación de exámenes privados vinculados a conceptos del curso."""

import json
from dataclasses import replace
from itertools import zip_longest
from uuid import UUID

import requests
from sqlalchemy import cast, func, select
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.exc import DBAPIError

from ..core.ai_trace import capture_model_trace
from ..core.config import Config
from ..core.exam import (
    ExamConcept,
    ExamFragment,
    InvalidExamResponse,
    build_exam_prompt,
    exam_title,
    parse_exam_response,
    question_plan,
    spec_from_payload,
)
from ..db.connection import set_user_context
from ..db.vector_search import generation_sources_for_hits, search_course_chunks
from ..integrations.embeddings import embed
from ..integrations.llm import chat_completion
from ..integrations.user_ai import resolve_user_config

MAX_FRAGMENTS = 8
# El prompt completo (material + instrucciones) más la respuesta deben caber en el
# contexto del modelo local (num_ctx 8192 en ai_gateway/config.yaml). Si no cabe, Ollama
# recorta el inicio del prompt en silencio y el modelo responde sin material.
# ~9000 caracteres de material son ~2600 tokens; con instrucciones y respuesta quedan ~5500.
MATERIAL_CHARS = 9000
FRAGMENT_CHARS = 2000
MAX_OUTPUT_TOKENS = 2000
# Lotes pequeños: acotan los tokens de salida y los modelos locales se equivocan menos.
# Con ~20 tokens/s, 3 preguntas (~500-800 tokens) tardan 25-60 s; el gateway corta a los 300 s.
BATCH_SIZE = 3
# Llamadas extra permitidas, además de las necesarias, para reponer preguntas descartadas.
EXTRA_ATTEMPTS = 2
# Algo de variación: evita lotes idénticos y que cada intento de práctica repita el examen.
TEMPERATURE = 0.3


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


def _clip(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "…"


def _retrieve(engine, job, config: Config, space_id: UUID, concepts) -> tuple[list, list]:
    """Busca fragmentos por concepto y los intercala dentro del presupuesto de material.

    Intercalar evita que el primer concepto se quede con todo el presupuesto; los
    fragmentos padre repetidos se omiten.
    """
    queries = ["\n".join(filter(None, (c.label, c.description))) for c in concepts]
    vectors = embed(config, queries)
    with engine.begin() as connection:
        set_user_context(connection, job.requested_by)
        per_concept = [
            [
                (concept, hit)
                for hit in search_course_chunks(
                    connection,
                    job.course_id,
                    space_id,
                    vector,
                    limit=config.retrieval_limit,
                    threshold=config.similarity_threshold,
                )
            ]
            for concept, vector in zip(concepts, vectors, strict=True)
        ]
    hits, fragments, seen, used = [], [], set(), 0
    for row in zip_longest(*per_concept):
        for concept, hit in filter(None, row):
            if hit["parent_id"] in seen or len(hits) >= MAX_FRAGMENTS:
                continue
            text = _clip(hit["parent_text"], FRAGMENT_CHARS)
            if used + len(text) > MATERIAL_CHARS:
                continue
            seen.add(hit["parent_id"])
            used += len(text)
            hits.append(hit)
            title = (hit["locator"] or {}).get("title") or "Documento del curso"
            fragments.append(ExamFragment(len(hits), concept.id, title, text))
    return hits, fragments


def _batch_retryable(exc: Exception) -> bool:
    if isinstance(exc, requests.Timeout):
        return True
    response = getattr(exc, "response", None)
    return response is not None and response.status_code in (408, 429, 504)


def llm_attempts(question_count: int) -> int:
    return -(-question_count // BATCH_SIZE) + EXTRA_ATTEMPTS


def _generate_questions(config, spec, fragments, source_count):
    """Pide preguntas por lotes hasta completar las solicitadas o agotar los intentos.

    Cada lote pide los tipos que faltan según el plan; las preguntas repetidas se
    descartan (listarlas en el prompt hace que el modelo local las copie). Si se
    agotan los intentos con al menos una pregunta válida, se publica un examen más
    corto en lugar de fallar.
    """
    pending = question_plan(spec)
    questions: list[dict] = []
    prompts: list[str] = []
    seen: set[str] = set()
    last_error: Exception = InvalidExamResponse("EXAM_NO_VALID_QUESTIONS")
    for _ in range(llm_attempts(spec.question_count)):
        if not pending:
            break
        kinds = pending[:BATCH_SIZE]
        batch_spec = replace(
            spec, question_count=len(kinds), question_types=tuple(dict.fromkeys(kinds))
        )
        prompt = build_exam_prompt(batch_spec, fragments, kinds=kinds)
        prompts.append(prompt)
        try:
            answer = chat_completion(
                config,
                prompt,
                temperature=TEMPERATURE,
                max_tokens=MAX_OUTPUT_TOKENS,
                timeout=300,
                response_format={"type": "json_object"},
            )
            batch = parse_exam_response(answer, batch_spec, source_count=source_count)
        except InvalidExamResponse as exc:
            last_error = exc
            continue
        except (requests.Timeout, requests.HTTPError) as exc:
            # Un lote lento o rechazado por el gateway no descarta lo ya generado.
            if not _batch_retryable(exc):
                raise
            last_error = exc
            continue
        except ValueError as exc:
            # Respuesta vacía o cortada por límite de tokens: se reintenta el lote.
            last_error = InvalidExamResponse("EXAM_INVALID_JSON")
            last_error.__cause__ = exc
            continue
        for question in batch:
            key = question["prompt"].casefold()
            if key in seen or question["kind"] not in pending:
                continue
            seen.add(key)
            pending.remove(question["kind"])
            questions.append(question)
    if not questions:
        raise last_error
    return questions, prompts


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
    # Igual que chat y lecciones: el modelo (y la clave personal) del usuario, con
    # respaldo al modelo local si la credencial ya no sirve.
    with engine.begin() as connection:
        set_user_context(connection, job.requested_by)
        exam_config = resolve_user_config(connection, config, model=model_name)
    with capture_model_trace() as trace:
        questions, prompts = _generate_questions(exam_config, spec, fragments, len(hits))
    body = json.dumps(
        {"messages": [{"role": "user", "content": prompt} for prompt in prompts]},
        ensure_ascii=False,
    ).encode()

    with engine.begin() as connection:
        request_id = connection.scalar(
            select(
                func.app.record_job_request(
                    job.id, job.lease_token, body, cast(generation_sources_for_hits(hits), JSONB)
                )
            )
        )
        if trace:
            # Un examen hace varias llamadas (una por lote); la traza guarda una sola: la
            # que usó un modelo de respaldo, si hubo, para poder avisarlo al estudiante.
            summary = next((item for item in trace if item.fallbackUsed), trace[0])
            connection.execute(
                select(
                    func.app.record_job_model_trace(
                        job.id, job.lease_token, cast([summary.model_dump()], JSONB)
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
