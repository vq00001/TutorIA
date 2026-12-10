from contextlib import nullcontext
from decimal import Decimal
from uuid import uuid4

from fastapi.testclient import TestClient

from backend.api import app as http_api
from backend.api.routes import dependencies
from backend.api.routes.exam_attempts import score
from backend.db.sessions import issue_session
from db.courses import create_course
from db.exams import list_exam_questions

from .test_courses import _as_user, _user
from .test_exams import DEVELOPMENT, MULTIPLE, _generation, _publish


def test_attempt_routes_start_submit_and_return_private_result(postgres, monkeypatch):
    owner, outsider = _user(postgres), _user(postgres)
    owner_token, outsider_token = [issue_session(postgres, user) for user in (owner, outsider)]
    _as_user(postgres, owner)
    course = create_course(postgres, name="Intentos")
    exam = _publish(postgres, course, _generation(postgres, course), [MULTIPLE, DEVELOPMENT])
    first, second = list_exam_questions(postgres, course, exam)
    monkeypatch.setattr(dependencies, "transaction", lambda: nullcontext(postgres))
    client = TestClient(http_api.app)
    headers = {"Authorization": f"Bearer {owner_token}"}
    collection = f"/api/v1/courses/{course}/exams/{exam}/attempts"

    opened = client.post(collection, headers=headers)
    assert opened.status_code == 200
    attempt = opened.json()["data"]
    assert attempt["status"] == "in_progress"
    assert client.post(collection, headers=headers).json() == opened.json()
    path = f"{collection}/{attempt['id']}"
    history = client.get(collection, headers=headers).json()["data"]
    assert [item["id"] for item in history] == [attempt["id"]]
    assert "answers" not in history[0]

    # Ninguna solución es consultable mientras el intento sigue abierto.
    early = client.get(path + "/review", headers=headers)
    assert early.status_code == 409
    assert early.json()["error"] == "ATTEMPT_NOT_SUBMITTED"

    invalid = {"answers": [{"questionId": str(uuid4())}]}
    assert client.post(path + "/submissions", json=invalid, headers=headers).status_code == 422
    payload = {
        "answers": [
            {
                "questionId": str(first.id),
                "selectedOptionIds": [first.options[0]["id"], first.options[2]["id"]],
            },
            {"questionId": str(second.id), "textAnswer": "Mi explicación"},
        ]
    }
    submitted = client.post(path + "/submissions", json=payload, headers=headers)
    assert submitted.status_code == 200
    result = submitted.json()["data"]
    assert result["status"] == "needs_review"
    assert result["scorePercent"] is None
    assert result["answers"][0]["gradeStatus"] == "accepted"
    assert result["answers"][1]["textAnswer"] == "Mi explicación"
    assert client.get(path, headers=headers).json() == submitted.json()
    assert (
        client.post(path + "/submissions", json=payload, headers=headers).json() == submitted.json()
    )

    review_page = client.get(path + "/review", headers=headers)
    assert review_page.status_code == 200
    reviewed_choice, reviewed_text = review_page.json()["data"]["questions"]
    assert reviewed_choice["correctOptionIds"] == [first.options[0]["id"], first.options[2]["id"]]
    assert reviewed_choice["explanation"] == MULTIPLE.explanation
    assert reviewed_choice["answer"]["points"] == 2.5
    assert reviewed_text["expectedAnswer"] == DEVELOPMENT.expected_answer
    assert reviewed_text["rubric"] == DEVELOPMENT.rubric
    assert reviewed_text["correctOptionIds"] == []
    assert reviewed_text["answer"]["gradeStatus"] == "needs_review"

    private = {"Authorization": f"Bearer {outsider_token}"}
    assert client.get(path, headers=private).status_code == 404
    assert client.get(path + "/review", headers=private).status_code == 404
    assert client.get(collection, headers=private).status_code == 404
    assert client.post(path + "/submissions", json=payload, headers=private).status_code == 404
    wrong_exam = path.replace(str(exam), str(uuid4()))
    assert client.get(wrong_exam, headers=headers).status_code == 404

    feedback = {"points": "0.65", "feedback": "Explica el paso principal."}
    review = f"{path}/answers/{result['answers'][1]['answerId']}/review"
    choice_review = f"{path}/answers/{result['answers'][0]['answerId']}/review"
    assert client.put(review, json=feedback, headers=private).status_code == 404
    assert client.put(choice_review, json=feedback, headers=headers).status_code == 422
    assert client.put(review, json=feedback | {"points": 999}, headers=headers).status_code == 422
    assert client.put(review, json=feedback | {"feedback": " "}, headers=headers).status_code == 422

    reviewed = client.put(review, json=feedback, headers=headers)
    assert reviewed.status_code == 200
    updated = reviewed.json()["data"]
    assert updated["status"] == "graded"
    assert updated["scorePercent"] == 90
    answer = updated["answers"][1]
    assert answer["points"] == 0.65
    assert answer["feedback"] == feedback["feedback"]
    assert (answer["gradeStatus"], answer["gradeMethod"]) == ("accepted", "manual")
    assert client.get(path, headers=headers).json() == reviewed.json()
    assert client.put(review, json=feedback, headers=headers).json() == reviewed.json()
    changed = client.put(review, json=feedback | {"points": "1"}, headers=headers)
    assert changed.status_code == 409
    assert changed.json()["error"] == "ANSWER_NOT_PENDING_REVIEW"


def test_scores_are_rounded_for_the_api():
    assert score(Decimal("66.66667")) == 66.67
    assert score(Decimal("100.00000")) == 100
    assert score(None) is None


def test_skip_review_route_closes_the_attempt_with_auto_graded_points(postgres, monkeypatch):
    owner, outsider = _user(postgres), _user(postgres)
    owner_token, outsider_token = [issue_session(postgres, user) for user in (owner, outsider)]
    _as_user(postgres, owner)
    course = create_course(postgres, name="Omitir")
    exam = _publish(postgres, course, _generation(postgres, course), [MULTIPLE, DEVELOPMENT])
    choice, written = list_exam_questions(postgres, course, exam)
    monkeypatch.setattr(dependencies, "transaction", lambda: nullcontext(postgres))
    client = TestClient(http_api.app)
    headers = {"Authorization": f"Bearer {owner_token}"}
    collection = f"/api/v1/courses/{course}/exams/{exam}/attempts"
    attempt = client.post(collection, headers=headers).json()["data"]
    skip = f"{collection}/{attempt['id']}/review/skip"

    early = client.post(skip, headers=headers)
    assert (early.status_code, early.json()["error"]) == (409, "ATTEMPT_NOT_PENDING_REVIEW")
    payload = {
        "answers": [
            {
                "questionId": str(choice.id),
                "selectedOptionIds": [choice.options[0]["id"], choice.options[2]["id"]],
            },
            {"questionId": str(written.id), "textAnswer": "Mi explicación"},
        ]
    }
    client.post(f"{collection}/{attempt['id']}/submissions", json=payload, headers=headers)
    private = {"Authorization": f"Bearer {outsider_token}"}
    assert client.post(skip, headers=private).status_code == 404

    skipped = client.post(skip, headers=headers)
    assert skipped.status_code == 200
    result = skipped.json()["data"]
    assert (result["status"], result["scorePercent"]) == ("graded", 100)
    assert [answer["gradeStatus"] for answer in result["answers"]] == ["accepted", "skipped"]
    assert client.post(skip, headers=headers).json() == skipped.json()
    review = f"{collection}/{attempt['id']}/answers/{result['answers'][1]['answerId']}/review"
    late = client.put(review, json={"points": "1", "feedback": "Tarde"}, headers=headers)
    assert late.status_code == 409
