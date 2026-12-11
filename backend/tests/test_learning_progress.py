from contextlib import nullcontext
from dataclasses import replace
from decimal import Decimal
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, insert, select, update
from sqlalchemy.exc import IntegrityError, ProgrammingError

from backend.api import app as http_api
from backend.api.routes import dependencies
from backend.db.sessions import issue_session
from db.courses import memberships
from db.exam_attempts import (
    ExamAnswer,
    answers,
    exam_attempts,
    get_exam_attempt,
    grades,
    list_attempt_answers,
    review_development_answer,
    skip_development_reviews,
    start_exam_attempt,
    submit_exam_attempt,
)
from db.exams import exams
from db.generations import generation_runs
from db.learning_catalog import create_concept
from db.learning_progress import (
    course_mastery_totals,
    list_concept_attempt_evidence,
    list_concept_mastery,
    list_mastery_evidence,
    mastery_events,
)
from db.purge import acknowledge_receipt, purge_pending, request_purge

from . import test_exams
from .test_exam_attempts import ALTERNATIVES, _exam
from .test_exams import DEVELOPMENT, _generation, _publish, _role

progress_context = test_exams.exam_context


def _submit_choice(conn, course, exam, question, *, correct):
    attempt = start_exam_attempt(conn, course, exam)
    option = question["options"][1 if correct else 0]["id"]
    submit_exam_attempt(conn, course, attempt, [ExamAnswer(question["id"], [option])])
    return attempt


def test_progress_reuses_beta_thresholds_and_first_graded_attempt(postgres, progress_context):
    owner, peer, course, other = progress_context
    concept = create_concept(postgres, course, label="Fracciones")
    unknown = create_concept(postgres, course, label="Geometría")
    create_concept(postgres, other, label="Fracciones")
    item = replace(ALTERNATIVES, concept_id=concept)
    first, second = list_concept_mastery(postgres, course)
    assert (first["concept_id"], first["score"], first["level"]) == (
        concept,
        Decimal("0.5"),
        "unknown",
    )
    assert (second["concept_id"], second["evidence_count"]) == (unknown, 0)

    for count, score, level in (
        (1, Decimal(2) / Decimal(3), "developing"),
        (2, Decimal("0.75"), "developing"),
        (3, Decimal("0.8"), "mastered"),
    ):
        _, exam, (question,) = _exam(postgres, course, [item])
        assert question["concept_id"] == concept
        attempt = _submit_choice(postgres, course, exam, question, correct=True)
        if count == 1:
            assert submit_exam_attempt(postgres, course, attempt, []) == attempt
            _submit_choice(postgres, course, exam, question, correct=False)
        row = list_concept_mastery(postgres, course)[0]
        assert row["evidence_count"] == count and row["level"] == level
        assert abs(row["score"] - score) < Decimal("0.000001")
    assert [event["value"] for event in list_mastery_evidence(postgres, course, concept)] == [
        1,
        1,
        1,
    ]

    # Métrica del curso: dominados sobre el total, por usuario.
    assert course_mastery_totals(postgres, [course]) == {course: (1, 2)}
    assert course_mastery_totals(postgres) == {course: (1, 2), other: (0, 1)}
    assert course_mastery_totals(postgres, []) == {}

    _role(postgres, peer)
    assert list_concept_mastery(postgres, course)[0]["level"] == "unknown"
    assert course_mastery_totals(postgres, [course]) == {course: (0, 2)}
    assert list_mastery_evidence(postgres, course, concept) == []
    assert list_concept_mastery(postgres, other) == []
    _role(postgres, owner)
    assert list_mastery_evidence(postgres, other, concept) == []
    with pytest.raises(ProgrammingError, match="permission denied"), postgres.begin_nested():
        postgres.execute(
            insert(mastery_events).values(
                grade_id=uuid4(),
                course_id=course,
                user_id=owner,
                concept_id=concept,
                value=1,
                weight=1,
            )
        )


def test_manual_review_closes_attempt_and_invalidation_keeps_evidence(postgres, progress_context):
    owner, _, course, _ = progress_context
    concept = create_concept(postgres, course, label="Funciones")
    generation, exam, (choice, written) = _exam(
        postgres,
        course,
        [replace(ALTERNATIVES, concept_id=concept), replace(DEVELOPMENT, concept_id=concept)],
    )
    attempt = start_exam_attempt(postgres, course, exam)
    submit_exam_attempt(
        postgres,
        course,
        attempt,
        [
            ExamAnswer(choice["id"], [choice["options"][0]["id"]]),
            ExamAnswer(written["id"], text_answer="Explicación"),
        ],
    )
    assert list_mastery_evidence(postgres, course, concept) == []
    _, answer = list_attempt_answers(postgres, course, attempt)
    review_development_answer(
        postgres, course, attempt, answer["id"], points=Decimal(1), feedback="Bien"
    )
    (event,) = list_mastery_evidence(postgres, course, concept)
    assert (event["value"], event["weight"], event["algorithm_version"]) == (0, 1, "beta_v1")
    (row,) = list_concept_mastery(postgres, course)
    assert (row["alpha"], row["beta"], row["level"]) == (1, 2, "reinforce")
    assert row["retired_evidence_count"] == 0

    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(generation_runs)
        .where(generation_runs.c.id == generation)
        .values(status="invalidated")
    )
    _role(postgres, owner)
    # La evidencia numérica sobrevive al retiro del examen; el contenido no.
    (kept,) = list_mastery_evidence(postgres, course, concept)
    assert kept["grade_id"] == event["grade_id"]
    (after,) = list_concept_mastery(postgres, course)
    assert (after["level"], after["retired_evidence_count"], after["evidence_exam_count"]) == (
        "reinforce",
        1,
        1,
    )
    # Las preguntas retiradas quedan ocultas por RLS: el detalle por intento ya no se lista.
    assert list_concept_attempt_evidence(postgres, course, concept) == []

    # Borrar el curso elimina también el historial conservado.
    postgres.exec_driver_sql("RESET ROLE")
    assert acknowledge_receipt(
        postgres, request_purge(postgres, request_id=uuid4(), scope="course", subject_id=course)
    )
    assert purge_pending(postgres) == 1
    assert not postgres.execute(
        select(exam_attempts.c.id).where(exam_attempts.c.exam_id == exam)
    ).all()
    assert not postgres.execute(
        select(mastery_events.c.grade_id).where(mastery_events.c.course_id == course)
    ).all()


def test_exam_concept_is_optional_and_must_belong_to_course(postgres, progress_context):
    _, _, course, other = progress_context
    concept = create_concept(postgres, course, label="Concepto local")
    foreign = create_concept(postgres, other, label="Otro concepto")
    generation = _generation(postgres, course)
    for invalid in (foreign, uuid4()):
        with (
            pytest.raises(IntegrityError, match="INVALID_QUESTION_CONCEPT"),
            postgres.begin_nested(),
        ):
            _publish(postgres, course, generation, [replace(ALTERNATIVES, concept_id=invalid)])
    _, exam, (question,) = _exam(postgres, course, [ALTERNATIVES])
    assert question["concept_id"] is None
    _submit_choice(postgres, course, exam, question, correct=True)
    (row,) = list_concept_mastery(postgres, course)
    assert (row["concept_id"], row["evidence_count"]) == (concept, 0)


def test_recent_progress_exams_return_submitted_user_results(
    postgres, progress_context, monkeypatch
):
    owner, peer, course, other_course = progress_context
    concept = create_concept(postgres, course, label="Funciones")
    _, exam, (question,) = _exam(postgres, course, [replace(ALTERNATIVES, concept_id=concept)])
    _submit_choice(postgres, course, exam, question, correct=True)
    _, pending_exam, _ = _exam(postgres, course, [replace(ALTERNATIVES, concept_id=concept)])
    start_exam_attempt(postgres, course, pending_exam)
    _, written_exam, (written,) = _exam(
        postgres, course, [replace(DEVELOPMENT, concept_id=concept)]
    )
    review_attempt = start_exam_attempt(postgres, course, written_exam)
    submit_exam_attempt(
        postgres, course, review_attempt, [ExamAnswer(written["id"], text_answer="Mi respuesta")]
    )
    retry = _submit_choice(postgres, course, exam, question, correct=False)

    monkeypatch.setattr(dependencies, "transaction", lambda: nullcontext(postgres))
    client = TestClient(http_api.app)
    endpoint = f"/api/v1/courses/{course}/progress/recent-exams"
    owner_headers = {"Authorization": f"Bearer {issue_session(postgres, owner)}"}
    peer_headers = {"Authorization": f"Bearer {issue_session(postgres, peer)}"}

    own = client.get(endpoint, headers=owner_headers)
    assert own.status_code == 200
    # El intento abierto no aparece; el pendiente de autoevaluación sí, sin puntaje.
    reattempt, needs_review, result = own.json()["data"]
    assert (reattempt["id"], reattempt["score"], reattempt["countsForMastery"]) == (
        str(retry),
        0,
        False,
    )
    assert (needs_review["status"], needs_review["score"]) == ("needs_review", None)
    assert needs_review["examId"] == str(written_exam)
    assert result["examId"] == str(exam)
    assert (result["status"], result["countsForMastery"]) == ("graded", True)
    assert result["title"]
    assert result["score"] == 100
    assert result["conceptIds"] == [str(concept)]
    assert result["conceptsEvaluated"] == 1
    assert client.get(endpoint, headers=peer_headers).json()["data"] == []
    other_course_progress = f"/api/v1/courses/{other_course}/progress/recent-exams"
    assert client.get(other_course_progress, headers=peer_headers).status_code == 404
    assert client.get(endpoint + "?limit=0", headers=owner_headers).status_code == 422


def test_concept_evidence_groups_attempts_and_flags_mastery_source(
    postgres, progress_context, monkeypatch
):
    owner, peer, course, _ = progress_context
    concept = create_concept(postgres, course, label="Derivadas")
    other_concept = create_concept(postgres, course, label="Integrales")
    _, exam, (question,) = _exam(postgres, course, [replace(ALTERNATIVES, concept_id=concept)])
    first = _submit_choice(postgres, course, exam, question, correct=True)
    retry = _submit_choice(postgres, course, exam, question, correct=False)
    _, unrelated, (other,) = _exam(
        postgres, course, [replace(ALTERNATIVES, concept_id=other_concept)]
    )
    _submit_choice(postgres, course, unrelated, other, correct=True)

    monkeypatch.setattr(dependencies, "transaction", lambda: nullcontext(postgres))
    client = TestClient(http_api.app)
    endpoint = f"/api/v1/courses/{course}/progress/concepts/{concept}/evidence"
    headers = {"Authorization": f"Bearer {issue_session(postgres, owner)}"}

    response = client.get(endpoint, headers=headers)
    assert response.status_code == 200
    latest, earliest = response.json()["data"]
    assert (latest["attemptId"], latest["attemptNo"]) == (str(retry), 2)
    assert (latest["correct"], latest["total"], latest["countsForMastery"]) == (0, 1, False)
    assert (earliest["attemptId"], earliest["examId"]) == (str(first), str(exam))
    assert (earliest["correct"], earliest["total"], earliest["countsForMastery"]) == (1, 1, True)
    assert earliest["examTitle"]

    peer_headers = {"Authorization": f"Bearer {issue_session(postgres, peer)}"}
    assert client.get(endpoint, headers=peer_headers).json()["data"] == []
    missing = f"/api/v1/courses/{course}/progress/concepts/{uuid4()}/evidence"
    assert client.get(missing, headers=headers).status_code == 404
    assert client.get(endpoint + "?limit=0", headers=headers).status_code == 422


def test_blank_development_answers_are_not_mastery_evidence(postgres, progress_context):
    _, _, course, _ = progress_context
    concept = create_concept(postgres, course, label="Ecuaciones")
    _, exam, (choice, written) = _exam(
        postgres,
        course,
        [replace(ALTERNATIVES, concept_id=concept), replace(DEVELOPMENT, concept_id=concept)],
    )
    attempt = start_exam_attempt(postgres, course, exam)
    correct = choice["options"][1]["id"]
    submit_exam_attempt(
        postgres,
        course,
        attempt,
        [ExamAnswer(choice["id"], [correct]), ExamAnswer(written["id"], [], "  ")],
    )
    # El desarrollo en blanco vale 0 puntos en el examen, pero no baja el dominio.
    assert get_exam_attempt(postgres, course, attempt)["status"] == "graded"
    assert [event["value"] for event in list_mastery_evidence(postgres, course, concept)] == [1]


def test_account_purge_removes_the_users_retired_history_but_keeps_the_course(
    postgres, progress_context
):
    owner, peer, course, other = progress_context
    concept = create_concept(postgres, course, label="Funciones")
    item = replace(ALTERNATIVES, concept_id=concept)
    # Otro coordinador en ambos cursos permite borrar la cuenta sin dejarlos huérfanos.
    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(memberships)
        .where(memberships.c.course_id == course, memberships.c.user_id == peer)
        .values(role="coordinator")
    )
    postgres.execute(insert(memberships).values(course_id=other, user_id=peer, role="coordinator"))

    def take_exam(user):
        _role(postgres, user)
        generation, exam, (question,) = _exam(postgres, course, [item])
        attempt = _submit_choice(postgres, course, exam, question, correct=True)
        return generation, exam, attempt

    retired_generation, own_exam, own_attempt = take_exam(owner)
    _, peer_exam, peer_attempt = take_exam(peer)
    # El examen del dueño se retira: conserva puntaje y evidencia, sin contenido.
    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(generation_runs)
        .where(generation_runs.c.id == retired_generation)
        .values(status="invalidated")
    )
    assert (
        postgres.scalar(select(exam_attempts.c.status).where(exam_attempts.c.id == own_attempt))
        == "invalidated"
    )

    def history(user, attempt):
        return {
            "attempts": postgres.scalar(select(func.count()).where(exam_attempts.c.id == attempt)),
            "answers": postgres.scalar(
                select(func.count()).select_from(answers).where(answers.c.attempt_id == attempt)
            ),
            "grades": postgres.scalar(
                select(func.count())
                .select_from(grades)
                .join(answers, answers.c.id == grades.c.answer_id)
                .where(answers.c.attempt_id == attempt)
            ),
            "events": postgres.scalar(
                select(func.count())
                .select_from(mastery_events)
                .where(mastery_events.c.user_id == user, mastery_events.c.course_id == course)
            ),
        }

    assert history(owner, own_attempt) == {"attempts": 1, "answers": 1, "grades": 1, "events": 1}
    assert history(peer, peer_attempt) == {"attempts": 1, "answers": 1, "grades": 1, "events": 1}

    assert acknowledge_receipt(
        postgres, request_purge(postgres, request_id=uuid4(), scope="account", subject_id=owner)
    )
    assert purge_pending(postgres) == 1

    # Del usuario borrado no queda nada: ni el intento retirado ni su evidencia de dominio.
    assert history(owner, own_attempt) == {"attempts": 0, "answers": 0, "grades": 0, "events": 0}
    assert postgres.scalar(select(func.count()).where(exams.c.id == own_exam)) == 0
    # El curso y el historial del otro miembro siguen intactos.
    assert history(peer, peer_attempt) == {"attempts": 1, "answers": 1, "grades": 1, "events": 1}
    assert postgres.scalar(select(func.count()).where(exams.c.id == peer_exam)) == 1


def test_skipping_self_assessment_scores_only_auto_graded_questions(postgres, progress_context):
    _, _, course, _ = progress_context
    concept = create_concept(postgres, course, label="Funciones")
    _, exam, (choice, written) = _exam(
        postgres,
        course,
        [replace(ALTERNATIVES, concept_id=concept), replace(DEVELOPMENT, concept_id=concept)],
    )
    attempt = start_exam_attempt(postgres, course, exam)
    with pytest.raises(IntegrityError, match="ATTEMPT_NOT_PENDING_REVIEW"), postgres.begin_nested():
        skip_development_reviews(postgres, course, attempt)
    submit_exam_attempt(
        postgres,
        course,
        attempt,
        [
            ExamAnswer(choice["id"], [choice["options"][1]["id"]]),
            ExamAnswer(written["id"], text_answer="Explicación"),
        ],
    )
    assert list_mastery_evidence(postgres, course, concept) == []

    assert skip_development_reviews(postgres, course, attempt) == attempt
    row = get_exam_attempt(postgres, course, attempt)
    # El puntaje sale solo de la alternativa acertada: el desarrollo omitido no resta.
    assert (row["status"], row["score_percent"]) == ("graded", 100)
    _, skipped = list_attempt_answers(postgres, course, attempt)
    assert (skipped["grade_status"], skipped["points"]) == ("skipped", None)
    # Al cerrar el intento, la alternativa pasa a ser evidencia de dominio.
    (event,) = list_mastery_evidence(postgres, course, concept)
    assert event["value"] == 1

    # Omitir es definitivo e idempotente.
    assert skip_development_reviews(postgres, course, attempt) == attempt
    with pytest.raises(IntegrityError, match="ANSWER_NOT_PENDING_REVIEW"), postgres.begin_nested():
        review_development_answer(
            postgres, course, attempt, skipped["id"], points=Decimal(1), feedback="Tarde"
        )


def test_skipping_an_all_development_attempt_leaves_it_unscored(postgres, progress_context):
    _, _, course, _ = progress_context
    concept = create_concept(postgres, course, label="Funciones")
    _, exam, (written,) = _exam(postgres, course, [replace(DEVELOPMENT, concept_id=concept)])
    attempt = start_exam_attempt(postgres, course, exam)
    submit_exam_attempt(
        postgres, course, attempt, [ExamAnswer(written["id"], text_answer="Explicación")]
    )

    skip_development_reviews(postgres, course, attempt)

    row = get_exam_attempt(postgres, course, attempt)
    assert (row["status"], row["score_percent"]) == ("graded", None)
    assert list_mastery_evidence(postgres, course, concept) == []
    (mastery,) = list_concept_mastery(postgres, course)
    assert (mastery["evidence_count"], mastery["level"]) == (0, "unknown")
