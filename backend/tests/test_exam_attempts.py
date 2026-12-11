from dataclasses import replace
from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError, ProgrammingError

from db.exam_attempts import (
    ExamAnswer,
    answer_selections,
    answers,
    exam_attempts,
    get_exam_attempt,
    grades,
    list_attempt_answers,
    list_attempt_solutions,
    list_exam_attempts,
    review_development_answer,
    start_exam_attempt,
    submit_exam_attempt,
)
from db.exams import list_exam_questions
from db.generations import generation_runs

from . import test_exams
from .test_exams import DEVELOPMENT, MULTIPLE, _generation, _publish, _role

attempt_context = test_exams.exam_context

ALTERNATIVES = replace(
    MULTIPLE, kind="alternatives", correct_indices=[1], max_points=Decimal("1.5")
)


def _exam(conn, course, items):
    generation = _generation(conn, course)
    exam = _publish(conn, course, generation, items)
    return generation, exam, list_exam_questions(conn, course, exam)


def _options(question):
    return [option["id"] for option in question["options"]]


def test_choice_grading_requires_exact_selection_and_preserves_submission(
    postgres, attempt_context
):
    _, _, course, _ = attempt_context
    _, exam, questions = _exam(postgres, course, [MULTIPLE, MULTIPLE, MULTIPLE, ALTERNATIVES])
    attempt = start_exam_attempt(postgres, course, exam)
    assert start_exam_attempt(postgres, course, exam) == attempt
    opened = get_exam_attempt(postgres, course, attempt)
    assert opened["deadline_at"] - opened["started_at"] == timedelta(seconds=600)
    first, second, third, _ = questions
    a, _, c = _options(first)
    partial, _, _ = _options(second)
    assert (
        submit_exam_attempt(
            postgres,
            course,
            attempt,
            [
                ExamAnswer(first["id"], [c, a]),
                ExamAnswer(second["id"], [partial]),
                ExamAnswer(third["id"], _options(third)),
            ],
        )
        == attempt
    )
    graded = get_exam_attempt(postgres, course, attempt)
    assert (graded["status"], graded["score_percent"]) == ("graded", Decimal("27.77778"))
    responses = list_attempt_answers(postgres, course, attempt)
    assert [row["points"] for row in responses] == [Decimal("2.5"), 0, 0, 0]
    assert {str(value) for value in responses[0]["selected_option_ids"]} == {str(a), str(c)}
    assert responses[-1]["selected_option_ids"] == []
    assert submit_exam_attempt(postgres, course, attempt, []) == attempt
    assert list_attempt_answers(postgres, course, attempt) == responses
    next_attempt = start_exam_attempt(postgres, course, exam)
    assert [row["id"] for row in list_exam_attempts(postgres, course, exam)] == [
        next_attempt,
        attempt,
    ]
    assert get_exam_attempt(postgres, course, next_attempt)["attempt_no"] == 2


def test_written_answer_keeps_its_text_and_leaves_final_score_pending(postgres, attempt_context):
    _, _, course, _ = attempt_context
    _, exam, (choice, written, _) = _exam(
        postgres, course, [ALTERNATIVES, DEVELOPMENT, DEVELOPMENT]
    )
    attempt = start_exam_attempt(postgres, course, exam)
    _, correct, _ = _options(choice)
    text = "  Explicación del usuario.\n"
    assert (
        submit_exam_attempt(
            postgres,
            course,
            attempt,
            [ExamAnswer(choice["id"], [correct]), ExamAnswer(written["id"], text_answer=text)],
        )
        == attempt
    )
    result = get_exam_attempt(postgres, course, attempt)
    assert (result["status"], result["score_percent"]) == ("needs_review", None)
    graded, pending, omitted = list_attempt_answers(postgres, course, attempt)
    assert (graded["grade_status"], graded["points"]) == ("accepted", Decimal("1.5"))
    assert (pending["grade_status"], pending["points"], pending["text_answer"]) == (
        "needs_review",
        None,
        text,
    )
    assert (omitted["grade_status"], omitted["points"], omitted["text_answer"]) == (
        "accepted",
        0,
        None,
    )


def test_invalid_answers_roll_back_the_submission(postgres, attempt_context):
    _, _, course, _ = attempt_context
    _, exam, (first, second) = _exam(postgres, course, [MULTIPLE, ALTERNATIVES])
    attempt = start_exam_attempt(postgres, course, exam)
    a, b, _ = _options(second)
    for payload, error in (
        ([ExamAnswer(uuid4())], "INVALID_EXAM_ANSWERS"),
        ([ExamAnswer(first["id"]), ExamAnswer(first["id"])], "INVALID_EXAM_ANSWERS"),
        ([ExamAnswer(first["id"], [a])], "INVALID_ANSWER_OPTIONS"),
        ([ExamAnswer(second["id"], [a, a])], "INVALID_ANSWER_OPTIONS"),
        ([ExamAnswer(second["id"], [a, b])], "INVALID_ANSWER_OPTIONS"),
        ([ExamAnswer(second["id"], text_answer="texto")], "INVALID_ANSWER_OPTIONS"),
    ):
        with pytest.raises(IntegrityError, match=error), postgres.begin_nested():
            submit_exam_attempt(postgres, course, attempt, payload)
        assert get_exam_attempt(postgres, course, attempt)["status"] == "in_progress"
        assert list_attempt_answers(postgres, course, attempt) == []
    assert submit_exam_attempt(postgres, course, attempt, []) == attempt


def test_expiration_and_owner_access(postgres, attempt_context):
    owner, peer, course, other_course = attempt_context
    _, exam, _ = _exam(postgres, course, [MULTIPLE])
    attempt = start_exam_attempt(postgres, course, exam)
    assert get_exam_attempt(postgres, other_course, attempt) is None
    _role(postgres, peer)
    assert get_exam_attempt(postgres, course, attempt) is None
    assert list_exam_attempts(postgres, course, exam) == []
    assert list_attempt_answers(postgres, course, attempt) == []
    with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
        start_exam_attempt(postgres, course, exam)
    with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
        submit_exam_attempt(postgres, course, attempt, [])
    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(exam_attempts)
        .where(exam_attempts.c.id == attempt)
        .values(
            started_at=func.now() - timedelta(minutes=20),
            deadline_at=func.now() - timedelta(minutes=10),
        )
    )
    _role(postgres, owner)
    assert submit_exam_attempt(postgres, course, attempt, []) is None
    assert get_exam_attempt(postgres, course, attempt)["status"] == "expired"
    assert list_attempt_answers(postgres, course, attempt) == []
    assert start_exam_attempt(postgres, course, exam) != attempt


def test_solutions_require_a_submitted_attempt_of_the_owner(postgres, attempt_context):
    owner, peer, course, _ = attempt_context
    generation, exam, (question,) = _exam(postgres, course, [ALTERNATIVES])
    attempt = start_exam_attempt(postgres, course, exam)
    with pytest.raises(IntegrityError, match="ATTEMPT_NOT_SUBMITTED"), postgres.begin_nested():
        list_attempt_solutions(postgres, course, attempt)
    with pytest.raises(ProgrammingError, match="permission denied"), postgres.begin_nested():
        postgres.exec_driver_sql("SELECT * FROM app.question_keys")
    with pytest.raises(ProgrammingError, match="permission denied"), postgres.begin_nested():
        postgres.exec_driver_sql("SELECT * FROM app.correct_options")

    _, correct, _ = _options(question)
    submit_exam_attempt(postgres, course, attempt, [ExamAnswer(question["id"], [])])
    (solution,) = list_attempt_solutions(postgres, course, attempt)
    assert solution["question_id"] == question["id"]
    assert [str(option) for option in solution["correct_option_ids"]] == [correct]
    assert solution["explanation"] == ALTERNATIVES.explanation
    assert solution["sources"] == []

    _role(postgres, peer)
    with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
        list_attempt_solutions(postgres, course, attempt)

    _role(postgres, owner)
    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(generation_runs)
        .where(generation_runs.c.id == generation)
        .values(status="invalidated")
    )
    _role(postgres, owner)
    with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
        list_attempt_solutions(postgres, course, attempt)


def test_exam_invalidation_keeps_score_but_removes_answer_content(postgres, attempt_context):
    _, _, course, _ = attempt_context
    generation, exam, (choice, written) = _exam(postgres, course, [ALTERNATIVES, DEVELOPMENT])
    attempt = start_exam_attempt(postgres, course, exam)
    _, correct, _ = _options(choice)
    submit_exam_attempt(
        postgres,
        course,
        attempt,
        [ExamAnswer(choice["id"], [correct]), ExamAnswer(written["id"], text_answer="Mi texto")],
    )
    _, pending = list_attempt_answers(postgres, course, attempt)
    review_development_answer(
        postgres, course, attempt, pending["id"], points=Decimal("0.5"), feedback="Me faltó algo"
    )
    graded = get_exam_attempt(postgres, course, attempt)
    assert graded["status"] == "graded" and graded["score_percent"] is not None
    points_before = sorted(row["points"] for row in list_attempt_answers(postgres, course, attempt))

    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(generation_runs)
        .where(generation_runs.c.id == generation)
        .values(status="invalidated")
    )
    result = get_exam_attempt(postgres, course, attempt)
    assert (result["status"], result["score_percent"], result["graded_at"]) == (
        "invalidated",
        graded["score_percent"],
        graded["graded_at"],
    )
    rows = postgres.execute(
        select(answers.c.text_answer, grades.c.points, grades.c.feedback, grades.c.redacted_at)
        .join(grades, grades.c.answer_id == answers.c.id)
        .where(answers.c.attempt_id == attempt)
        .order_by(grades.c.points.desc())
    ).all()
    assert sorted(row.points for row in rows) == points_before
    assert all(row.text_answer is None and row.feedback is None for row in rows)
    # Solo el feedback manual queda marcado como borrado; la corrección automática no tenía.
    assert [row.redacted_at is not None for row in rows] == [False, True]
    assert not postgres.execute(
        select(answer_selections.c.answer_id).where(
            answer_selections.c.answer_id.in_(
                select(answers.c.id).where(answers.c.attempt_id == attempt)
            )
        )
    ).all()


def test_redacted_grades_must_come_from_a_retired_exam_feedback(postgres, attempt_context):
    """Un feedback manual solo puede faltar si quedó marcado como borrado."""
    _, _, course, _ = attempt_context
    _, exam, (written,) = _exam(postgres, course, [DEVELOPMENT])
    attempt = start_exam_attempt(postgres, course, exam)
    submit_exam_attempt(postgres, course, attempt, [ExamAnswer(written["id"], text_answer="x")])
    (pending,) = list_attempt_answers(postgres, course, attempt)
    review_development_answer(
        postgres, course, attempt, pending["id"], points=Decimal(1), feedback="Bien"
    )
    postgres.exec_driver_sql("RESET ROLE")
    with pytest.raises(IntegrityError, match="grades_status_points"), postgres.begin_nested():
        postgres.execute(
            update(grades).where(grades.c.answer_id == pending["id"]).values(feedback=None)
        )


def test_development_reviews_close_attempt_only_after_last_pending_answer(
    postgres, attempt_context
):
    _, _, course, _ = attempt_context
    heavy = replace(DEVELOPMENT, max_points=Decimal("2.5"))
    _, exam, (choice, first, second) = _exam(postgres, course, [ALTERNATIVES, heavy, DEVELOPMENT])
    attempt = start_exam_attempt(postgres, course, exam)
    submit_exam_attempt(
        postgres,
        course,
        attempt,
        [
            ExamAnswer(choice["id"], [_options(choice)[1]]),
            ExamAnswer(first["id"], text_answer="Primera respuesta"),
            ExamAnswer(second["id"], text_answer="Segunda respuesta"),
        ],
    )
    _, first_answer, second_answer = list_attempt_answers(postgres, course, attempt)
    feedback = "Buen desarrollo.\nFaltó justificar el último paso."
    assert (
        review_development_answer(
            postgres, course, attempt, first_answer["id"], points=Decimal("1.75"), feedback=feedback
        )
        == first_answer["id"]
    )
    partial = get_exam_attempt(postgres, course, attempt)
    assert (partial["status"], partial["score_percent"], partial["graded_at"]) == (
        "needs_review",
        None,
        None,
    )
    choice_grade, manual, pending = list_attempt_answers(postgres, course, attempt)
    assert choice_grade["grade_method"] == "deterministic" and choice_grade["feedback"] is None
    assert (
        manual["grade_status"],
        manual["grade_method"],
        manual["points"],
        manual["feedback"],
    ) == (
        "accepted",
        "manual",
        Decimal("1.75"),
        feedback,
    )
    assert pending["grade_status"] == "needs_review"

    final = {"points": Decimal(0), "feedback": "La respuesta no justifica el resultado."}
    assert (
        review_development_answer(postgres, course, attempt, second_answer["id"], **final)
        == second_answer["id"]
    )
    closed = get_exam_attempt(postgres, course, attempt)
    assert (closed["status"], closed["score_percent"]) == ("graded", Decimal(65))
    assert closed["graded_at"] >= closed["submitted_at"]
    assert (
        review_development_answer(postgres, course, attempt, second_answer["id"], **final)
        == second_answer["id"]
    )
    assert get_exam_attempt(postgres, course, attempt) == closed
    with pytest.raises(IntegrityError, match="ANSWER_NOT_PENDING_REVIEW"), postgres.begin_nested():
        review_development_answer(
            postgres,
            course,
            attempt,
            second_answer["id"],
            points=Decimal(1),
            feedback="Otro resultado",
        )
    assert get_exam_attempt(postgres, course, attempt) == closed


def test_development_review_rejects_invalid_grades_and_other_owners(postgres, attempt_context):
    owner, peer, course, other_course = attempt_context
    _, exam, (_choice, written, _) = _exam(
        postgres, course, [ALTERNATIVES, DEVELOPMENT, DEVELOPMENT]
    )
    attempt = start_exam_attempt(postgres, course, exam)

    with pytest.raises(IntegrityError, match="ATTEMPT_NOT_SUBMITTED"), postgres.begin_nested():
        review_development_answer(
            postgres, course, attempt, uuid4(), points=Decimal(1), feedback="Válido"
        )
    submit_exam_attempt(
        postgres, course, attempt, [ExamAnswer(written["id"], text_answer="Respuesta")]
    )
    automatic, pending, omitted = list_attempt_answers(postgres, course, attempt)

    for answer_id, points, feedback, error in (
        (pending["id"], Decimal(-1), "Válido", "INVALID_DEVELOPMENT_REVIEW"),
        (pending["id"], Decimal("1.001"), "Válido", "INVALID_DEVELOPMENT_REVIEW"),
        (pending["id"], Decimal("0.000001"), "Válido", "INVALID_DEVELOPMENT_REVIEW"),
        (pending["id"], Decimal("NaN"), "Válido", "INVALID_DEVELOPMENT_REVIEW"),
        (pending["id"], Decimal(1), "\n\t ", "INVALID_DEVELOPMENT_REVIEW"),
        (pending["id"], Decimal(1), "x" * 10001, "INVALID_DEVELOPMENT_REVIEW"),
        (uuid4(), Decimal(1), "Válido", "INVALID_DEVELOPMENT_REVIEW"),
        (automatic["id"], Decimal(1), "Válido", "INVALID_DEVELOPMENT_REVIEW"),
        (omitted["id"], Decimal(1), "Válido", "ANSWER_NOT_PENDING_REVIEW"),
    ):
        with pytest.raises(IntegrityError, match=error), postgres.begin_nested():
            review_development_answer(
                postgres, course, attempt, answer_id, points=points, feedback=feedback
            )

    with pytest.raises(ProgrammingError), postgres.begin_nested():
        postgres.execute(update(grades).where(grades.c.answer_id == pending["id"]).values(points=1))
    for actor, course_id in ((owner, other_course), (peer, course)):
        _role(postgres, actor)
        with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
            review_development_answer(
                postgres, course_id, attempt, pending["id"], points=Decimal(1), feedback="Válido"
            )
    _role(postgres, owner)
    assert get_exam_attempt(postgres, course, attempt)["status"] == "needs_review"
    assert list_attempt_answers(postgres, course, attempt) == [automatic, pending, omitted]
