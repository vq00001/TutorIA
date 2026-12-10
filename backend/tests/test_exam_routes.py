from contextlib import nullcontext
from uuid import UUID

from fastapi.testclient import TestClient

from backend.api import app as http_api
from backend.api.routes import dependencies
from backend.db.sessions import issue_session
from db.courses import create_course
from db.exams import publish_exam
from db.generations import record_generation_request
from db.jobs import claim_job
from db.learning_catalog import create_concept

from .test_courses import _as_user, _user
from .test_exams import MULTIPLE, REQUEST, _role


def test_exam_generation_replay_and_private_detail(postgres, monkeypatch):
    owner, peer = _user(postgres), _user(postgres)
    tokens = {user: issue_session(postgres, user) for user in (owner, peer)}
    _as_user(postgres, owner)
    course = create_course(postgres, name="Evaluaciones")
    concept = create_concept(postgres, course, label="Álgebra")
    other_course = create_course(postgres, name="Otra")
    foreign = create_concept(postgres, other_course, label="Ajeno")
    monkeypatch.setattr(dependencies, "transaction", lambda: nullcontext(postgres))
    client = TestClient(http_api.app)
    path = f"/api/v1/courses/{course}/exams"
    headers = {"Authorization": f"Bearer {tokens[owner]}", "Idempotency-Key": "exam"}
    payload = {
        "conceptIds": [str(concept)],
        "questionCount": 1,
        "questionTypes": ["multiple"],
        "difficulty": "hard",
    }

    first = client.post(path, json=payload, headers=headers)
    assert first.status_code == 202
    assert client.post(path, json=payload, headers=headers).json() == first.json()
    assert (
        client.post(path, json=payload | {"difficulty": "easy"}, headers=headers).status_code == 409
    )
    for invalid in (
        {"questionCount": 21},
        {"conceptIds": []},
        {"conceptIds": [str(concept), str(concept)]},
        {"difficulty": "extrema"},
    ):
        assert client.post(path, json=payload | invalid, headers=headers).status_code == 422
    unknown = client.post(
        path,
        json=payload | {"conceptIds": [str(foreign)]},
        headers=headers | {"Idempotency-Key": "ajeno"},
    )
    assert unknown.status_code == 422
    assert unknown.json()["error"] == "UNKNOWN_CONCEPT"
    assert client.get(path, headers=headers).json() == {"data": []}

    accepted = first.json()["data"]
    _role(postgres, None, worker=True)
    job = claim_job(postgres, "exam", kinds=["generate_exam"])
    assert str(job.id) == accepted["jobId"]
    assert str(job.target_id) == accepted["generationId"]
    assert job.payload == {
        "concept_ids": [str(concept)],
        "exam_kind": "practice",
        "difficulty": "hard",
        "question_count": 1,
        "duration_seconds": 1800,
        "question_types": ["multiple"],
    }

    _as_user(postgres, owner)
    generation = UUID(accepted["generationId"])
    request_id = record_generation_request(postgres, generation, REQUEST, [])
    exam = publish_exam(
        postgres,
        course,
        generation,
        title="Álgebra",
        kind="practice",
        duration_seconds=1800,
        items=[MULTIPLE],
        request_id=request_id,
    )
    listed = client.get(path, headers=headers).json()["data"]
    assert [row["id"] for row in listed] == [str(exam)]
    assert listed[0]["questionCount"] == 1
    assert listed[0]["lastAttempt"] is None
    detail = client.get(f"{path}/{exam}", headers=headers).json()["data"]
    (question,) = detail["questions"]
    assert set(question) == {
        "id",
        "position",
        "kind",
        "prompt",
        "maxPoints",
        "conceptId",
        "conceptLabel",
        "options",
    }
    assert question["maxPoints"] == 2.5
    assert question["conceptId"] is None and question["conceptLabel"] is None
    assert question["options"]
    # Ningún dato de corrección se expone antes de entregar.
    assert not {"explanation", "expectedAnswer", "rubric", "sources"} & set(question)

    opened = client.post(f"{path}/{exam}/attempts", headers=headers).json()["data"]
    listed = client.get(path, headers=headers).json()["data"]
    assert listed[0]["lastAttempt"]["id"] == opened["id"]
    assert listed[0]["lastAttempt"]["status"] == "in_progress"
    detail = client.get(f"{path}/{exam}", headers=headers).json()["data"]
    assert detail["lastAttempt"]["id"] == opened["id"]
    outsider = {"Authorization": f"Bearer {tokens[peer]}"}
    assert client.get(f"{path}/{exam}", headers=outsider).status_code == 404
