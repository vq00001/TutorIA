"""Flujo completo de un examen con el LLM simulado: de la solicitud al dominio."""

import json
from contextlib import nullcontext
from types import SimpleNamespace
from unittest.mock import patch
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from backend.api import app as http_api
from backend.api.routes import dependencies
from backend.db.sessions import issue_session
from backend.workers import exam_worker
from db.courses import create_course
from db.exams import list_exam_questions
from db.jobs import claim_job
from db.learning_catalog import create_concept

from .test_courses import _as_user, _user
from .test_exam_worker import CONFIG
from .test_exams import _role


def _llm_exam(concept):
    return json.dumps(
        {
            "questions": [
                {
                    "kind": "alternatives",
                    "concept_id": str(concept),
                    "prompt": "¿Qué describe la derivada?",
                    "options": ["A) Un área", "B) Una tasa de cambio", "C) Un conjunto"],
                    "correct_indices": [1],
                    "explanation": "La derivada mide la tasa de cambio instantánea.",
                    "source_ranks": [],
                },
                {
                    "kind": "development",
                    "concept_id": str(concept),
                    "prompt": "Explica qué mide la derivada de una función.",
                    "options": [],
                    "correct_indices": [],
                    "expected_answer": "Mide la tasa de cambio instantánea de la función.",
                    "rubric": {"criteria": [{"name": "Idea central", "points": 1}]},
                    "explanation": "Es el límite del cociente incremental.",
                    "source_ranks": [],
                },
            ]
        }
    )


def _run_worker(postgres, concept):
    engine = SimpleNamespace(begin=lambda: nullcontext(postgres))
    _role(postgres, None, worker=True)
    job = claim_job(postgres, "chat-worker", kinds=["generate_exam"])
    assert job is not None
    with (
        patch.object(exam_worker, "embed", side_effect=lambda _c, texts: [[0.0]] * len(texts)),
        patch.object(exam_worker, "search_course_chunks", return_value=[]),
        patch.object(exam_worker, "chat_completion", return_value=_llm_exam(concept)),
    ):
        return exam_worker.process_exam_job(engine, job, CONFIG, uuid4())


def test_exam_flow_from_request_to_mastery(postgres, monkeypatch):
    owner = _user(postgres)
    headers = {"Authorization": f"Bearer {issue_session(postgres, owner)}"}
    _as_user(postgres, owner)
    course = create_course(postgres, name="Cálculo")
    concept = create_concept(postgres, course, label="Derivadas")
    monkeypatch.setattr(dependencies, "transaction", lambda: nullcontext(postgres))
    client = TestClient(http_api.app)
    base = f"/api/v1/courses/{course}"

    # 1. El alumno pide un examen y el worker lo genera con el LLM simulado.
    request = {
        "conceptIds": [str(concept)],
        "questionCount": 2,
        "questionTypes": ["alternatives", "development"],
    }
    accepted = client.post(
        base + "/exams", json=request, headers=headers | {"Idempotency-Key": "flujo"}
    )
    assert accepted.status_code == 202
    exam = _run_worker(postgres, concept)
    assert isinstance(exam, UUID)
    _as_user(postgres, owner)
    (listed,) = client.get(base + "/exams", headers=headers).json()["data"]
    assert listed["id"] == str(exam)
    choice, written = list_exam_questions(postgres, course, exam)
    # Los rótulos "A)" del modelo no llegan a las opciones publicadas.
    assert [option["text"] for option in choice.options] == [
        "Un área",
        "Una tasa de cambio",
        "Un conjunto",
    ]

    # 2. Rinde: acierta la alternativa y responde el desarrollo.
    attempts = f"{base}/exams/{exam}/attempts"
    first = client.post(attempts, headers=headers).json()["data"]
    answers = {
        "answers": [
            {"questionId": str(choice.id), "selectedOptionIds": [choice.options[1]["id"]]},
            {"questionId": str(written.id), "textAnswer": "La tasa de cambio instantánea."},
        ]
    }
    submitted = client.post(
        f"{attempts}/{first['id']}/submissions", json=answers, headers=headers
    ).json()["data"]
    assert (submitted["status"], submitted["scorePercent"]) == ("needs_review", None)

    # Mientras falte autoevaluar, el intento aún no alimenta el dominio.
    (mastery,) = client.get(base + "/progress", headers=headers).json()["data"]
    assert (mastery["evidenceCount"], mastery["level"]) == (0, "unknown")
    (recent,) = client.get(base + "/progress/recent-exams", headers=headers).json()["data"]
    assert (recent["status"], recent["score"]) == ("needs_review", None)

    # 3. Autoevalúa el desarrollo: el intento queda calificado con el puntaje total.
    review = f"{attempts}/{first['id']}/answers/{submitted['answers'][1]['answerId']}/review"
    graded = client.put(
        review, json={"points": "1", "feedback": "Cubre la idea central."}, headers=headers
    ).json()["data"]
    assert (graded["status"], graded["scorePercent"]) == ("graded", 100)
    # Al quedar calificado cuenta la alternativa; el desarrollo nunca es evidencia.
    (mastery,) = client.get(base + "/progress", headers=headers).json()["data"]
    assert (mastery["evidenceCount"], mastery["level"]) == (1, "developing")
    (recent,) = client.get(base + "/progress/recent-exams", headers=headers).json()["data"]
    assert (recent["status"], recent["score"], recent["countsForMastery"]) == (
        "graded",
        100,
        True,
    )

    # 4. Un reintento fallido se ve en el historial pero no mueve el dominio.
    retry = client.post(attempts, headers=headers).json()["data"]
    assert retry["id"] != first["id"]
    wrong = {
        "answers": [
            {"questionId": str(choice.id), "selectedOptionIds": [choice.options[0]["id"]]},
            {"questionId": str(written.id), "textAnswer": ""},
        ]
    }
    client.post(f"{attempts}/{retry['id']}/submissions", json=wrong, headers=headers)
    (after_retry,) = client.get(base + "/progress", headers=headers).json()["data"]
    assert (after_retry["evidenceCount"], after_retry["score"]) == (
        mastery["evidenceCount"],
        mastery["score"],
    )
    latest, _ = client.get(base + "/progress/recent-exams", headers=headers).json()["data"]
    assert (latest["id"], latest["countsForMastery"]) == (retry["id"], False)

    # 5. La métrica del curso refleja el dominio: 1 concepto, aún no dominado.
    detail = client.get(base, headers=headers).json()["data"]
    assert (detail["progress"], detail["masteredConcepts"], detail["totalConcepts"]) == (0, 0, 1)
