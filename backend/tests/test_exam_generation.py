import json
from uuid import uuid4

import pytest

from backend.core.exam import (
    ExamConcept,
    ExamFragment,
    InvalidExamResponse,
    build_exam_prompt,
    exam_title,
    parse_exam_response,
    spec_from_payload,
)

LIMITS = ExamConcept(uuid4(), "Límites", "Valor al que tiende una función")
DERIVATIVES = ExamConcept(uuid4(), "Derivadas", "Tasa de cambio instantánea")


def _spec(**overrides):
    payload = {
        "concept_ids": [str(LIMITS.id), str(DERIVATIVES.id)],
        "question_count": 2,
        "question_types": ["alternatives", "development"],
        "difficulty": "hard",
        "exam_kind": "practice",
        "duration_seconds": 1800,
    } | overrides
    return spec_from_payload(payload, [DERIVATIVES, LIMITS])


def _choice(**overrides):
    return {
        "kind": "alternatives",
        "concept_id": str(LIMITS.id),
        "prompt": "¿Cuánto vale el límite?",
        "options": ["0", "1", "∞"],
        "correct_indices": [1],
        "explanation": "Se evalúa directamente.",
        "source_ranks": [1],
    } | overrides


def _development(**overrides):
    return {
        "kind": "development",
        "concept_id": str(DERIVATIVES.id),
        "prompt": "Explica la derivada.",
        "options": [],
        "correct_indices": [],
        "expected_answer": "Es el límite del cociente incremental.",
        "rubric": {"criteria": [{"name": "Definición", "points": 1}]},
        "explanation": "La derivada mide la tasa de cambio.",
        "source_ranks": [2],
    } | overrides


def _parse(questions, *, spec=None, source_count=2):
    return parse_exam_response(
        json.dumps({"questions": questions}), spec or _spec(), source_count=source_count
    )


def test_spec_keeps_requested_order_and_rejects_unknown_concepts():
    spec = _spec()
    assert [concept.id for concept in spec.concepts] == [LIMITS.id, DERIVATIVES.id]
    assert spec.question_types == ("alternatives", "development")
    assert exam_title(spec) == "Práctica: Límites, Derivadas"
    with pytest.raises(InvalidExamResponse, match="EXAM_CONCEPTS_UNAVAILABLE"):
        _spec(concept_ids=[str(uuid4())])
    default_types = _spec(question_types=None)
    assert default_types.question_types == ("alternatives", "multiple", "true_false", "development")


def test_prompt_lists_concepts_fragments_and_rules():
    fragment = ExamFragment(1, LIMITS.id, "Apuntes", "El límite de x cuando…")
    prompt = build_exam_prompt(_spec(), [fragment])
    assert "exactamente 2 preguntas" in prompt
    assert str(LIMITS.id) in prompt and "Apuntes" in prompt
    assert "source_ranks entre 1 y 4" in prompt
    assert "source_ranks como lista vacía" in build_exam_prompt(_spec(), [])


def test_valid_response_maps_to_publish_payload():
    choice, development = _parse([_choice(), _development()])
    assert choice == {
        "kind": "alternatives",
        "prompt": "¿Cuánto vale el límite?",
        "explanation": "Se evalúa directamente.",
        "options": ["0", "1", "∞"],
        "correct_indices": [1],
        "expected_answer": None,
        "rubric": None,
        "max_points": "1",
        "concept_id": str(LIMITS.id),
        "source_ranks": [1],
    }
    assert development["expected_answer"].startswith("Es el límite")
    assert development["rubric"] == {"criteria": [{"name": "Definición", "points": 1}]}


def test_response_in_code_fence_and_extra_questions_are_accepted():
    body = "```json\n" + json.dumps({"questions": [_choice(), _choice(), _choice()]}) + "\n```"
    assert len(parse_exam_response(body, _spec(), source_count=2)) == 2


@pytest.mark.parametrize(
    ("question", "code"),
    [
        (_choice(concept_id=str(uuid4())), "EXAM_UNKNOWN_CONCEPT"),
        (_choice(kind="multiple"), "EXAM_UNREQUESTED_KIND"),
        (_choice(correct_indices=[0, 1]), "EXAM_INVALID_OPTIONS"),
        (_choice(correct_indices=[3]), "EXAM_INVALID_OPTIONS"),
        (_choice(options=["0", "0"]), "EXAM_INVALID_OPTIONS"),
        (_choice(source_ranks=[]), "EXAM_INVALID_SOURCES"),
        (_choice(source_ranks=[3]), "EXAM_INVALID_SOURCES"),
        (_development(expected_answer=" "), "EXAM_INVALID_DEVELOPMENT"),
        (_development(rubric=None), "EXAM_INVALID_DEVELOPMENT"),
        (_development(options=["a"]), "EXAM_INVALID_DEVELOPMENT"),
    ],
)
def test_invalid_questions_are_rejected(question, code):
    with pytest.raises(InvalidExamResponse, match=code):
        _parse([question])


def test_true_false_needs_two_options_and_sources_must_be_empty_without_fragments():
    spec = _spec(question_types=["true_false"])
    true_false = _choice(kind="true_false", options=["Verdadero", "Falso"], correct_indices=[0])
    assert _parse([true_false], spec=spec)[0]["kind"] == "true_false"
    with pytest.raises(InvalidExamResponse, match="EXAM_INVALID_OPTIONS"):
        _parse([true_false | {"options": ["V", "F", "?"]}], spec=spec)
    with pytest.raises(InvalidExamResponse, match="EXAM_INVALID_SOURCES"):
        _parse([true_false], spec=spec, source_count=0)
    assert _parse([true_false | {"source_ranks": []}], spec=spec, source_count=0)


@pytest.mark.parametrize("body", ["no es json", "[]", '{"questions": []}', '{"questions": [{}]}'])
def test_malformed_responses_are_rejected(body):
    with pytest.raises(InvalidExamResponse):
        parse_exam_response(body, _spec(), source_count=0)
