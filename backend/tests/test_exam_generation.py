import json
from uuid import uuid4

import pytest

from backend.core.exam import (
    ExamConcept,
    ExamFragment,
    InvalidExamResponse,
    build_exam_prompt,
    check_question,
    exam_title,
    parse_exam_response,
    question_plan,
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
    assert "Tipos, en este orden: alternatives, development" in prompt
    assert str(LIMITS.id) in prompt and "[Fragmento 1] (documento: Apuntes)" in prompt
    assert "source_ranks entre 1 y 4" in prompt
    assert "source_ranks debe ser []" in build_exam_prompt(_spec(), [])


def test_prompt_ends_with_the_expected_shape_after_the_material():
    """Los modelos pequeños continúan el último JSON; el material no puede ir al final."""
    fragment = ExamFragment(1, LIMITS.id, "Apuntes", "Texto del material")
    prompt = build_exam_prompt(_spec(), [fragment], kinds=["true_false", "development"])
    assert prompt.index("Texto del material") < prompt.index("TAREA")
    example = json.loads(prompt[prompt.rindex('{"questions"') :])
    assert [item["kind"] for item in example["questions"]] == ["true_false", "development"]


def test_question_plan_alternates_requested_types():
    spec = _spec(question_count=5, question_types=["alternatives", "true_false"])
    assert question_plan(spec) == [
        "alternatives",
        "true_false",
        "alternatives",
        "true_false",
        "alternatives",
    ]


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
        ({"kind": "alternatives"}, "EXAM_INVALID_SCHEMA"),
        (_choice(explanation=""), "EXAM_INVALID_SCHEMA"),
        (_choice(concept_id=str(uuid4())), "EXAM_UNKNOWN_CONCEPT"),
        (_choice(kind="multiple"), "EXAM_UNREQUESTED_KIND"),
        (_choice(correct_indices=[0, 1]), "EXAM_INVALID_OPTIONS"),
        (_choice(correct_indices=[3]), "EXAM_INVALID_OPTIONS"),
        (_choice(options=["0", "0"]), "EXAM_INVALID_OPTIONS"),
        (_choice(source_ranks=[]), "EXAM_INVALID_SOURCES"),
        (_choice(source_ranks=[3]), "EXAM_INVALID_SOURCES"),
        (_development(expected_answer=" "), "EXAM_INVALID_DEVELOPMENT"),
        (_development(expected_answer="B"), "EXAM_INVALID_DEVELOPMENT"),
        (_development(expected_answer=None), "EXAM_INVALID_DEVELOPMENT"),
        (
            _development(prompt="Indica si es verdadero o falso: la derivada es un límite."),
            "EXAM_INVALID_DEVELOPMENT",
        ),
        (
            _development(prompt="¿V o F? La derivada de una constante es 0."),
            "EXAM_INVALID_DEVELOPMENT",
        ),
    ],
)
def test_invalid_questions_are_rejected(question, code):
    with pytest.raises(InvalidExamResponse, match=code):
        check_question(question, _spec(), source_count=2)


def test_invalid_questions_are_dropped_and_valid_ones_kept():
    questions = _parse([_choice(correct_indices=[9]), _choice(prompt="¿Otra?")])
    assert [question["prompt"] for question in questions] == ["¿Otra?"]
    with pytest.raises(InvalidExamResponse, match="EXAM_NO_VALID_QUESTIONS"):
        _parse([_choice(correct_indices=[9])])


def test_development_drops_stray_options_and_falls_back_to_a_generic_rubric():
    (question,) = _parse(
        [_development(options=["a", "b"], correct_indices=[0], rubric="texto")],
        spec=_spec(question_types=["development"]),
    )
    assert (question["options"], question["correct_indices"]) == ([], [])
    assert question["rubric"]["criteria"][0]["name"] == "Respuesta esperada"
    assert question["expected_answer"] == "Es el límite del cociente incremental."


def test_sources_are_deduplicated_and_trimmed_to_valid_ranks():
    (question,) = _parse([_choice(source_ranks=[2, 2, 7, 1, 1])])
    assert question["source_ranks"] == [2, 1]


def test_closed_questions_ignore_malformed_development_fields():
    (question,) = _parse([_choice(rubric="texto", expected_answer=["x"])])
    assert (question["rubric"], question["expected_answer"]) == (None, None)


def test_bare_list_or_single_question_is_accepted():
    spec = _spec()
    assert parse_exam_response(json.dumps([_choice()]), spec, source_count=2)
    assert parse_exam_response(json.dumps(_choice()), spec, source_count=2)


def test_true_false_needs_two_options_and_sources_are_dropped_without_fragments():
    spec = _spec(question_types=["true_false"])
    true_false = _choice(
        kind="true_false",
        prompt="El límite de una constante es la misma constante.",
        options=["Verdadero", "Falso"],
        correct_indices=[0],
    )
    assert _parse([true_false], spec=spec)[0]["kind"] == "true_false"
    with pytest.raises(InvalidExamResponse, match="EXAM_NO_VALID_QUESTIONS"):
        _parse([true_false | {"options": ["V", "F", "?"]}], spec=spec)
    (question,) = _parse([true_false], spec=spec, source_count=0)
    assert question["source_ranks"] == []


@pytest.mark.parametrize(
    "body", ["no es json", "[]", '{"questions": []}', '{"questions": [{}]}', '{"rank": 1}']
)
def test_malformed_responses_are_rejected(body):
    with pytest.raises(InvalidExamResponse):
        parse_exam_response(body, _spec(), source_count=0)


def test_option_labels_are_removed_only_when_every_option_has_one():
    (labeled,) = _parse([_choice(options=["A) 0", "B) 1", "C) ∞"])])
    assert labeled["options"] == ["0", "1", "∞"]
    (mixed,) = _parse([_choice(options=["(a) 0", "b. 1", "C: ∞"])])
    assert mixed["options"] == ["0", "1", "∞"]
    (kept,) = _parse([_choice(options=["A) 0", "1", "∞"])])
    assert kept["options"] == ["A) 0", "1", "∞"]


def test_true_false_must_be_a_statement_with_true_and_false_options():
    spec = _spec(question_types=["true_false"])
    statement = _choice(
        kind="true_false",
        prompt="La derivada de una constante es cero.",
        options=["a) verdadero", "b) falso"],
        correct_indices=[0],
    )
    (question,) = _parse([statement], spec=spec)
    assert question["options"] == ["Verdadero", "Falso"]
    for changes in (
        {"prompt": "Explica por qué la derivada de una constante es cero."},
        {"prompt": "¿Qué es la derivada?"},
        {"options": ["Sí", "No"]},
        {"options": ["Falso", "Verdadero"]},
    ):
        with pytest.raises(InvalidExamResponse, match="EXAM_INVALID_TRUE_FALSE"):
            check_question(statement | changes, spec, source_count=2)
