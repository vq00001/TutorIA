import json
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from requests import Timeout
from sqlalchemy import select

from backend.core.config import Config
from backend.core.exam import InvalidExamResponse
from backend.workers import exam_worker
from db.exams import list_exam_questions, list_exams
from db.generations import generation_runs
from db.jobs import claim_job, get_job
from db.learning_catalog import create_concept
from db.submissions import submit_generation

from . import test_exams
from .test_exams import _role

worker_context = test_exams.exam_context
CONFIG = Config("http://ollama", "embeddings", "chat")


def _question(concept, **changes):
    return {
        "kind": "alternatives",
        "concept_id": str(concept),
        "prompt": "¿Qué describe la derivada?",
        "options": ["Un área", "Una tasa de cambio", "Un conjunto"],
        "correct_indices": [1],
        "explanation": "La derivada mide la tasa de cambio instantánea.",
        "source_ranks": [],
    } | changes


def _submit(conn, course, concepts, **payload):
    return submit_generation(
        conn,
        course,
        key=str(uuid4()),
        kind="exam",
        provider="ai_gateway",
        model_name="chat",
        model_revision="test",
        prompt_version="v1",
        deadline_at=datetime.now(timezone.utc) + timedelta(minutes=15),
        payload={
            "concept_ids": [str(concept) for concept in concepts],
            "exam_kind": "practice",
            "difficulty": "medium",
            "question_count": 1,
            "duration_seconds": 600,
            "question_types": ["alternatives"],
        }
        | payload,
    )


def _run(postgres, responses):
    engine = SimpleNamespace(begin=lambda: nullcontext(postgres))
    _role(postgres, None, worker=True)
    job = claim_job(postgres, "chat-worker", kinds=["generate_exam"])
    with (
        patch.object(exam_worker, "embed", side_effect=lambda _c, texts: [[0.0]] * len(texts)),
        patch.object(exam_worker, "search_course_chunks", return_value=[]),
        patch.object(exam_worker, "chat_completion", side_effect=responses) as llm,
    ):
        try:
            return job, exam_worker.process_exam_job(engine, job, CONFIG, uuid4()), llm
        except Exception as exc:  # noqa: BLE001 - el test inspecciona el error
            return job, exc, llm


def test_worker_publishes_exam_linked_to_requested_concepts(postgres, worker_context):
    owner, _, course, _ = worker_context
    concept = create_concept(postgres, course, label="Derivadas")
    accepted = _submit(postgres, course, [concept])

    invalid = json.dumps({"questions": [_question(uuid4())]})
    valid = json.dumps({"questions": [_question(concept)]})
    job, exam, llm = _run(postgres, [invalid, valid])

    assert isinstance(exam, UUID), exam
    assert llm.call_count == 2
    assert llm.call_args.kwargs["model"] == "chat"
    assert llm.call_args.kwargs["response_format"] == {"type": "json_object"}

    _role(postgres, owner)
    assert (
        postgres.scalar(
            select(generation_runs.c.status).where(
                generation_runs.c.id == UUID(accepted["generation_id"])
            )
        )
        == "completed"
    )
    assert get_job(postgres, course, job.id).state == "succeeded"
    (listed,) = list_exams(postgres, course)
    assert (listed.id, listed.kind, listed.duration_seconds) == (exam, "practice", 600)
    assert listed.title == "Práctica: Derivadas"
    (question,) = list_exam_questions(postgres, course, exam)
    assert question.concept_id == concept
    assert question.concept_label == "Derivadas"


def test_worker_rejects_invalid_responses_without_publishing(postgres, worker_context):
    owner, _, course, _ = worker_context
    concept = create_concept(postgres, course, label="Límites")
    _submit(postgres, course, [concept])

    _, error, llm = _run(postgres, ["no es json", json.dumps({"questions": []})])

    assert isinstance(error, InvalidExamResponse)
    assert llm.call_count == exam_worker.LLM_ATTEMPTS
    assert exam_worker.exam_failure(error) == ("EXAM_INVALID_RESPONSE", False)
    _role(postgres, owner)
    assert list_exams(postgres, course) == []


def test_worker_fails_when_a_concept_no_longer_exists(postgres, worker_context):
    _, _, course, other_course = worker_context
    foreign = create_concept(postgres, other_course, label="Ajeno")
    _submit(postgres, course, [foreign])

    _, error, llm = _run(postgres, [])

    assert isinstance(error, exam_worker.ExamConceptsUnavailable)
    assert llm.call_count == 0
    assert exam_worker.exam_failure(error) == ("EXAM_CONCEPTS_UNAVAILABLE", False)


@pytest.mark.parametrize(
    ("error", "expected"),
    [
        (Timeout(), ("EXAM_PROVIDER_UNAVAILABLE", True)),
        (InvalidExamResponse("EXAM_INVALID_JSON"), ("EXAM_INVALID_RESPONSE", False)),
        (RuntimeError(), ("EXAM_GENERATION_FAILED", False)),
    ],
)
def test_failures_are_classified(error, expected):
    assert exam_worker.exam_failure(error) == expected
