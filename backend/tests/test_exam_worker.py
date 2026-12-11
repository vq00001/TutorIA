import json
from contextlib import nullcontext
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch
from uuid import UUID, uuid4

import pytest
from requests import HTTPError, Timeout
from sqlalchemy import select

from backend.core.ai_trace import record_model_call
from backend.core.config import Config
from backend.core.exam import ExamConcept, InvalidExamResponse, spec_from_payload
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
    # Sin clave personal, el examen usa el modelo local resuelto para el usuario.
    used = llm.call_args.args[0]
    assert (used.model_llm, used.provider_api_key) == ("chat-principal", None)
    assert llm.call_args.kwargs["response_format"] == {"type": "json_object"}
    assert llm.call_args.kwargs["temperature"] > 0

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

    responses = ["no es json", json.dumps({"questions": []}), ValueError("cortada")]
    _, error, llm = _run(postgres, responses)

    assert isinstance(error, InvalidExamResponse)
    assert llm.call_count == exam_worker.llm_attempts(1) == len(responses)
    assert exam_worker.exam_failure(error) == ("EXAM_INVALID_RESPONSE", False)
    _role(postgres, owner)
    assert list_exams(postgres, course) == []


def test_worker_requests_only_missing_questions_without_repeats(postgres, worker_context):
    owner, _, course, _ = worker_context
    concept = create_concept(postgres, course, label="Derivadas")
    _submit(postgres, course, [concept], question_count=3)

    first = json.dumps({"questions": [_question(concept), _question(concept)]})
    second = json.dumps(
        {
            "questions": [
                _question(concept, prompt="¿Qué mide la pendiente?"),
                _question(concept, prompt="¿Y la segunda derivada?"),
            ]
        }
    )
    _, exam, llm = _run(postgres, [first, second])

    assert isinstance(exam, UUID), exam
    assert llm.call_count == 2
    retry_prompt = llm.call_args.args[1]
    assert "exactamente 2 preguntas" in retry_prompt
    _role(postgres, owner)
    assert len(list_exam_questions(postgres, course, exam)) == 3


def test_worker_publishes_a_shorter_exam_when_attempts_run_out(postgres, worker_context):
    owner, _, course, _ = worker_context
    concept = create_concept(postgres, course, label="Derivadas")
    _submit(postgres, course, [concept], question_count=2)

    only_one = json.dumps({"questions": [_question(concept)]})
    _, exam, llm = _run(postgres, [only_one, "no es json", "no es json"])

    assert isinstance(exam, UUID), exam
    assert llm.call_count == exam_worker.llm_attempts(2)
    _role(postgres, owner)
    assert len(list_exam_questions(postgres, course, exam)) == 1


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


def _hit(parent, text="texto"):
    return {"parent_id": parent, "parent_text": text, "locator": {"title": f"Doc {parent}"}}


def test_retrieval_interleaves_concepts_within_the_material_budget():
    first, second = (ExamConcept(uuid4(), label, "") for label in ("Límites", "Derivadas"))
    long_text = "x" * (exam_worker.FRAGMENT_CHARS + 500)
    results = {
        "Límites": [_hit("a", long_text), _hit("b", long_text), _hit("c", long_text)],
        "Derivadas": [_hit("a"), _hit("d", long_text)],
    }
    queries = iter(["Límites", "Derivadas"])
    engine = SimpleNamespace(begin=lambda: nullcontext(None))
    job = SimpleNamespace(requested_by=uuid4(), course_id=uuid4())
    with (
        # Presupuesto de exactamente tres fragmentos recortados.
        patch.object(exam_worker, "MATERIAL_CHARS", 3 * exam_worker.FRAGMENT_CHARS),
        patch.object(exam_worker, "set_user_context"),
        patch.object(exam_worker, "embed", side_effect=lambda _c, texts: [[0.0]] * len(texts)),
        patch.object(
            exam_worker,
            "search_course_chunks",
            side_effect=lambda *_a, **_k: results[next(queries)],
        ),
    ):
        hits, fragments = exam_worker._retrieve(engine, job, CONFIG, uuid4(), [first, second])

    # "a" ya salió por el primer concepto; "c" no cabe en el presupuesto.
    assert [hit["parent_id"] for hit in hits] == ["a", "b", "d"]
    assert [fragment.concept_id for fragment in fragments] == [first.id, first.id, second.id]
    assert [fragment.rank for fragment in fragments] == [1, 2, 3]
    assert all(len(fragment.text) <= exam_worker.FRAGMENT_CHARS for fragment in fragments)
    assert sum(len(fragment.text) for fragment in fragments) == 3 * exam_worker.FRAGMENT_CHARS


def test_a_timed_out_batch_does_not_discard_the_exam():
    concept = ExamConcept(uuid4(), "Derivadas", "")
    spec = spec_from_payload(
        {
            "concept_ids": [str(concept.id)],
            "question_count": 2,
            "question_types": ["alternatives"],
            "duration_seconds": 600,
        },
        [concept],
    )
    answer = json.dumps(
        {"questions": [_question(concept.id), _question(concept.id, prompt="¿Otra?")]}
    )
    with patch.object(exam_worker, "chat_completion", side_effect=[Timeout(), answer]) as llm:
        questions, prompts = exam_worker._generate_questions(CONFIG, spec, [], 0)
    assert llm.call_count == len(prompts) == 2
    assert len(questions) == 2


def test_provider_errors_that_are_not_transient_stop_the_job():
    concept = ExamConcept(uuid4(), "Derivadas", "")
    spec = spec_from_payload(
        {
            "concept_ids": [str(concept.id)],
            "question_count": 1,
            "question_types": ["alternatives"],
            "duration_seconds": 600,
        },
        [concept],
    )
    error = HTTPError(response=SimpleNamespace(status_code=401))
    with (
        patch.object(exam_worker, "chat_completion", side_effect=[error]) as llm,
        pytest.raises(HTTPError),
    ):
        exam_worker._generate_questions(CONFIG, spec, [], 0)
    assert llm.call_count == 1


def test_worker_records_one_model_trace_for_a_multi_batch_exam(postgres, worker_context):
    owner, _, course, _ = worker_context
    concept = create_concept(postgres, course, label="Derivadas")
    accepted = _submit(postgres, course, [concept])
    invalid = json.dumps({"questions": [_question(uuid4())]})
    valid = json.dumps({"questions": [_question(concept)]})

    def traced(answer, reason=None):
        def call(*_args, **_kwargs):
            record_model_call("chat", "chat-principal", reason)
            return answer

        return call

    # Dos llamadas al modelo: la segunda usó respaldo y es la que queda registrada.
    replies = iter([traced(invalid), traced(valid, "provider_failed")])
    _, exam, _ = _run(postgres, lambda *a, **k: next(replies)(*a, **k))

    assert isinstance(exam, UUID), exam
    _role(postgres, owner)
    (trace,) = postgres.scalar(
        select(generation_runs.c.model_trace).where(
            generation_runs.c.id == UUID(accepted["generation_id"])
        )
    )
    assert (trace["fallbackUsed"], trace["fallbackReason"]) == (True, "provider_failed")
