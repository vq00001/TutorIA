from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from queue import Queue
from time import monotonic, sleep
from uuid import uuid4

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import delete, func, insert, select, text, update
from pydantic import ValidationError
from sqlalchemy.exc import DBAPIError

from backend.db.courses import courses, create_course, memberships
from backend.core.config import Config
from backend.db.generated_materials import generated_artifacts, get_generated_material
from backend.db.generations import (
    generation_requests,
    generation_runs,
    generation_sources,
    install_generations,
)
from backend.db.jobs import claim_job, fail_job, get_job, install_jobs, jobs
from backend.db.learning_catalog import create_concept
from backend.db.lessons import LessonRequest, lesson_requests, request_lesson
from backend.db.personal_graph import create_personal_node
from backend.db.processing import register_embedding_space
from backend.db.purge import delete_private_data
from backend.db.users import users
from backend.db.user_ai_settings import get_current_ai_settings, save_current_ai_settings
from backend.workers import lesson_worker

from .test_courses import _as_user, _user
from .test_vector_search import _publish, _start, _upload


def _request(conn, course, node, *, origin="course"):
    return request_lesson(
        conn,
        course,
        node,
        origin=origin,
        deadline_at=datetime.now(timezone.utc) + timedelta(minutes=5),
        provider="ai_gateway",
        model_name=get_current_ai_settings(conn).model,
        model_revision="v1",
        prompt_version="v1",
    )


@pytest.fixture
def lesson_graph(postgres):
    owner, student, peer = (_user(postgres) for _ in range(3))
    _as_user(postgres, owner)
    course = create_course(postgres, name="Cálculo")
    concept = create_concept(postgres, course, label="Derivadas")
    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        insert(memberships),
        [{"course_id": course, "user_id": member, "role": "student"} for member in (student, peer)],
    )
    _as_user(postgres, student)
    personal = create_personal_node(postgres, course, student, label="Límites", description="Repaso")
    return course, concept, personal, student, peer


@pytest.fixture
def lesson_worker_setup(postgres, monkeypatch):
    postgres.exec_driver_sql("RESET ROLE")
    space = register_embedding_space(
        postgres, provider="ollama", model_name="lesson-test", model_revision=uuid4().hex,
        dimension=2,
    )
    monkeypatch.setattr(lesson_worker, "embed", lambda *_: [[1.0, 0.0]])
    return Config("http://ollama", "embedding-model", "default-model"), space


class WorkerTransactions:
    """Usa savepoints para simular transacciones del worker dentro del fixture."""

    def __init__(self, connection):
        self.connection = connection

    @contextmanager
    def begin(self):
        with self.connection.begin_nested():
            yield self.connection


@pytest.mark.parametrize("with_sources", [False, True])
def test_lesson_requests_are_private_and_reuse_pending_and_ready(
    postgres, lesson_graph, lesson_worker_setup, monkeypatch, with_sources
):
    course, concept, personal, student, peer = lesson_graph
    config, space = lesson_worker_setup
    fragment = "La derivada describe una tasa de cambio."
    if with_sources:
        document = _upload(postgres, student, course, fragment)
        run = _start(postgres, student, course, document, space)
        _publish(postgres, run, fragment, [fragment], [(0, fragment, [1.0, 0.0])])

    _as_user(postgres, student)
    monkeypatch.setenv("AI_SETTINGS_ENCRYPTION_KEY", Fernet.generate_key().decode())
    save_current_ai_settings(postgres, provider="openai", api_key="lesson-test-key")
    pending = _request(postgres, course, concept)
    assert pending.job_id is not None and pending.material_id is None
    assert _request(postgres, course, concept) == pending
    assert get_job(postgres, course, pending.job_id).kind == "generate_lesson"
    own_personal = _request(postgres, course, personal, origin="personal")
    assert _request(postgres, course, personal, origin="personal") == own_personal

    markdown = "## Explicación\nUna derivada mide cambios."
    calls = []

    def respond(config, prompt, *, max_tokens):
        calls.append(prompt)
        assert config.model_llm == "chat-openai"
        assert config.provider_api_key == "lesson-test-key"
        assert max_tokens == 1500
        assert "Derivadas" in prompt
        assert (fragment in prompt) is with_sources
        return markdown

    monkeypatch.setattr(lesson_worker, "chat_completion", respond)
    postgres.exec_driver_sql("SET LOCAL ROLE tutoria_worker")
    job = claim_job(postgres, "lesson-test", kinds=["generate_lesson"])
    assert job.id == pending.job_id
    material_id = lesson_worker.process_lesson_job(WorkerTransactions(postgres), job, config, space)
    assert len(calls) == 1

    postgres.exec_driver_sql("RESET ROLE")
    sources = postgres.scalars(select(generation_sources.c.document_id).join(
        generation_requests, generation_sources.c.request_id == generation_requests.c.id
    ).where(generation_requests.c.generation_id == pending.generation_id)).all()
    assert sources == ([document] if with_sources else [])

    _as_user(postgres, student)
    assert _request(postgres, course, concept) == LessonRequest(
        pending.generation_id, None, material_id
    )
    assert get_job(postgres, course, job.id).state == "succeeded"
    assert get_generated_material(postgres, course, material_id).content == {
        "content_markdown": markdown,
        "source_mode": "course_context" if with_sources else "general_knowledge",
    }

    _as_user(postgres, peer)
    assert get_generated_material(postgres, course, material_id) is None
    assert get_job(postgres, course, pending.job_id) is None
    assert postgres.scalars(select(lesson_requests.c.generation_id)).all() == []
    with pytest.raises(DBAPIError, match="LESSON_NODE_NOT_FOUND"), postgres.begin_nested():
        _request(postgres, course, personal, origin="personal")
    peer_request = _request(postgres, course, concept)
    assert peer_request.generation_id != pending.generation_id
    assert peer_request.job_id != pending.job_id


@pytest.mark.parametrize(
    ("failure", "error", "code"),
    [
        ("empty", ValidationError, "LESSON_INVALID_RESPONSE"),
        ("expired", DBAPIError, "JOB_LEASE_LOST"),
        ("removed", DBAPIError, "LESSON_NODE_NOT_FOUND"),
    ],
)
def test_lesson_errors_leave_no_partial_result(
    postgres, lesson_graph, lesson_worker_setup, monkeypatch, failure, error, code
):
    course, _, personal, student, _ = lesson_graph
    config, space = lesson_worker_setup
    _as_user(postgres, student)
    pending = _request(postgres, course, personal, origin="personal")
    postgres.exec_driver_sql("SET LOCAL ROLE tutoria_worker")
    job = claim_job(postgres, "lesson-test", kinds=["generate_lesson"])

    def respond(config, prompt, **kwargs):
        assert "Límites" in prompt
        if failure == "empty":
            return "   "
        postgres.exec_driver_sql("RESET ROLE")
        if failure == "expired":
            postgres.execute(update(jobs).where(jobs.c.id == job.id).values(
                lease_until=func.clock_timestamp() - timedelta(seconds=1)
            ))
        else:
            postgres.execute(delete(lesson_requests).where(
                lesson_requests.c.generation_id == pending.generation_id
            ))
        postgres.exec_driver_sql("SET LOCAL ROLE tutoria_worker")
        return "## Explicación"

    monkeypatch.setattr(lesson_worker, "chat_completion", respond)
    with pytest.raises(error) as failure_info:
        lesson_worker.process_lesson_job(WorkerTransactions(postgres), job, config, space)
    assert lesson_worker.lesson_failure(failure_info.value) == (code, False)

    postgres.exec_driver_sql("RESET ROLE")
    for table in (generation_requests, generated_artifacts):
        assert postgres.scalar(select(table.c.id).where(
            table.c.generation_id == pending.generation_id
        )) is None
    assert postgres.scalar(select(jobs.c.state).where(jobs.c.id == job.id)) == "running"


def test_failed_job_releases_slot_for_a_new_request(postgres, lesson_graph):
    course, concept, _, student, _ = lesson_graph
    pending = _request(postgres, course, concept)
    postgres.exec_driver_sql("SET LOCAL ROLE tutoria_worker")
    job = claim_job(postgres, "lesson-test", kinds=["generate_lesson"])
    assert job.id == pending.job_id
    assert job.payload == {"node_id": str(concept), "origin": "course"}
    assert fail_job(
        postgres, job.id, job.lease_token, error_code="LESSON_FAILED", retryable=False
    )

    _as_user(postgres, student)
    assert postgres.scalar(
        select(generation_runs.c.status).where(generation_runs.c.id == pending.generation_id)
    ) == "failed"
    retry = _request(postgres, course, concept)
    assert retry.generation_id != pending.generation_id
    assert _request(postgres, course, concept) == retry


def test_existing_constraints_are_upgraded_for_lessons(postgres, lesson_graph):
    course, concept, _, student, _ = lesson_graph
    postgres.exec_driver_sql("RESET ROLE")
    postgres.exec_driver_sql("""
        ALTER TABLE app.generation_runs DROP CONSTRAINT generation_runs_kind,
        ADD CONSTRAINT generation_runs_kind
            CHECK (kind IN ('chat', 'exam', 'concepts', 'roadmap_explanation'))
    """)
    postgres.exec_driver_sql("""
        ALTER TABLE app.jobs DROP CONSTRAINT jobs_kind_payload,
        ADD CONSTRAINT jobs_kind_payload
            CHECK (kind IN ('ingest_document', 'generate_chat', 'generate_exam')
                   AND jsonb_typeof(payload) = 'object')
    """)

    install_generations(postgres)
    install_jobs(postgres)
    _as_user(postgres, student)
    assert _request(postgres, course, concept).job_id is not None


def test_concurrent_requests_return_the_same_job(postgres):
    engine = postgres.engine
    with engine.begin() as setup:
        owner = _user(setup)
        _as_user(setup, owner)
        course = create_course(setup, name="Lecciones simultáneas")
        concept = create_concept(setup, course, label="Derivadas")

    second_pid = Queue()

    def request_in_other_transaction():
        with engine.begin() as other:
            other.exec_driver_sql("SET LOCAL lock_timeout = '10s'")
            second_pid.put(other.scalar(select(func.pg_backend_pid())))
            _as_user(other, owner)
            return _request(other, course, concept)

    try:
        with ThreadPoolExecutor(max_workers=1) as pool:
            with engine.begin() as first:
                _as_user(first, owner)
                first_pid = first.scalar(select(func.pg_backend_pid()))
                pending = _request(first, course, concept)
                other = pool.submit(request_in_other_transaction)
                pid = second_pid.get(timeout=5)
                deadline = monotonic() + 5
                while not postgres.scalar(
                    text("SELECT :first = ANY(pg_blocking_pids(:second))"),
                    {"first": first_pid, "second": pid},
                ):
                    assert monotonic() < deadline, "La segunda petición no esperó a la primera"
                    sleep(0.02)
            assert other.result(timeout=5) == pending
    finally:
        with engine.begin() as cleanup:
            delete_private_data(cleanup, course_id=course)
            cleanup.execute(delete(memberships).where(memberships.c.course_id == course))
            cleanup.execute(delete(courses).where(courses.c.id == course))
            cleanup.execute(delete(users).where(users.c.id == owner))
