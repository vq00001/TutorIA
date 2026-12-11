from contextlib import nullcontext
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import update

from backend.api import app as http_api
from backend.core.ai_trace import record_model_call
from backend.api.routes import dependencies
from backend.db.jobs import claim_job
from backend.db.quotas import quota_limits
from backend.db.sessions import issue_session
from backend.workers import lesson_worker

from .test_courses import _as_user, _user
from .test_lesson_requests import WorkerTransactions, lesson_graph, lesson_worker_setup


def test_lesson_route_from_request_to_private_material(
    postgres, lesson_graph, lesson_worker_setup, monkeypatch
):
    course, concept, personal, student, peer = lesson_graph
    config, space = lesson_worker_setup
    outsider = _user(postgres)
    tokens = {user: issue_session(postgres, user) for user in (student, peer, outsider)}
    postgres.execute(
        update(quota_limits).where(quota_limits.c.version == "v1").values(max_active_generations=1)
    )
    _as_user(postgres, student)
    monkeypatch.setattr(dependencies, "transaction", lambda: nullcontext(postgres))

    client = TestClient(http_api.app)
    base = f"/api/v1/courses/{course}"
    path = f"{base}/lessons"
    own = {"Authorization": f"Bearer {tokens[student]}"}
    other = {"Authorization": f"Bearer {tokens[peer]}"}
    outside = {"Authorization": f"Bearer {tokens[outsider]}"}
    payload = {"nodeId": str(concept), "origin": "course"}
    private_node = {"nodeId": str(personal), "origin": "personal"}

    assert client.post(path, json=payload).status_code == 401
    assert client.post(path, json=payload, headers=outside).status_code == 404
    assert client.post(path, json=payload | {"origin": "invalid"}, headers=own).status_code == 422
    missing = client.post(path, json=payload | {"nodeId": str(uuid4())}, headers=own)
    assert missing.status_code == 404
    assert missing.json()["error"] == "LESSON_NODE_NOT_FOUND"
    assert client.post(path, json=private_node, headers=other).json() == missing.json()

    first = client.post(path, json=payload, headers=own)
    assert first.status_code == 202
    accepted = first.json()["data"]
    repeated = client.post(path, json=payload, headers=own)
    assert repeated.status_code == 202
    assert repeated.json() == first.json()
    quota = client.post(path, json=private_node, headers=own)
    assert quota.status_code == 429
    assert quota.json()["error"] == "GENERATION_QUOTA_EXCEEDED"
    job_url = f"{base}/jobs/{accepted['jobId']}"
    assert client.get(job_url, headers=own).json()["data"]["state"] == "queued"
    assert client.get(job_url, headers=other).status_code == 404

    markdown = "## Explicación\nLa derivada mide una tasa de cambio."
    def respond(*args, **kwargs):
        record_model_call("chat-principal", "qwen3:1.7b")
        return markdown

    monkeypatch.setattr(lesson_worker, "chat_completion", respond)
    postgres.exec_driver_sql("SET LOCAL ROLE tutoria_worker")
    job = claim_job(postgres, "lesson-api-test", kinds=["generate_lesson"])
    assert str(job.id) == accepted["jobId"]
    material_id = lesson_worker.process_lesson_job(WorkerTransactions(postgres), job, config, space)

    _as_user(postgres, student)
    job_data = client.get(job_url, headers=own).json()["data"]
    assert job_data["state"] == "succeeded"
    trace = [{"requestedModel": "chat-principal", "effectiveModel": "qwen3:1.7b",
              "fallbackUsed": False, "fallbackReason": None}]
    assert job_data["modelTrace"] == trace
    ready = client.post(path, json=payload, headers=own)
    assert ready.status_code == 200
    material = ready.json()["data"]
    assert material["id"] == str(material_id)
    assert material["generationId"] == accepted["generationId"]
    assert material["type"] == "explanation"
    assert material["modelTrace"] == trace
    assert material["content"] == {"content_markdown": markdown, "source_mode": "general_knowledge"}
    material_url = f"{base}/materials/{material_id}"
    assert client.get(material_url, headers=own).json() == ready.json()
    assert client.get(material_url, headers=other).status_code == 404
    assert client.post(path, json=private_node, headers=own).status_code == 202
