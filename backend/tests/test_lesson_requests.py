from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from queue import Queue
from time import monotonic, sleep

import pytest
from sqlalchemy import delete, func, insert, select, text, update
from sqlalchemy.exc import DBAPIError

from backend.db.courses import courses, create_course, memberships
from backend.db.generated_materials import (
    GeneratedMaterial,
    get_generated_material,
    store_generated_materials,
)
from backend.db.generations import generation_runs, install_generations, record_generation_request
from backend.db.jobs import claim_job, fail_job, get_job, install_jobs
from backend.db.learning_catalog import create_concept
from backend.db.lessons import LessonRequest, lesson_requests, request_lesson
from backend.db.personal_graph import create_personal_node
from backend.db.purge import delete_private_data
from backend.db.users import users

from .test_courses import _as_user, _user


def _request(conn, course, node, *, origin="course"):
    return request_lesson(
        conn,
        course,
        node,
        origin=origin,
        deadline_at=datetime.now(timezone.utc) + timedelta(minutes=5),
        provider="ai_gateway",
        model_name="test",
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


def test_lesson_requests_are_private_and_reuse_pending_and_ready(postgres, lesson_graph):
    course, concept, personal, student, peer = lesson_graph
    pending = _request(postgres, course, concept)
    assert pending.job_id is not None and pending.material_id is None
    assert _request(postgres, course, concept) == pending
    assert get_job(postgres, course, pending.job_id).kind == "generate_lesson"
    own_personal = _request(postgres, course, personal, origin="personal")
    assert _request(postgres, course, personal, origin="personal") == own_personal

    record_generation_request(postgres, pending.generation_id, b'{"messages":[]}', [])
    artifact = GeneratedMaterial(
        title="Derivadas",
        kind="explanation",
        content={"content_markdown": "## Explicación", "source_mode": "general_knowledge"},
    )
    store_generated_materials(postgres, course, pending.generation_id, [artifact])
    postgres.exec_driver_sql("RESET ROLE")
    # Representa la publicación que el worker conectará en el siguiente corte.
    postgres.execute(
        update(generation_runs)
        .where(generation_runs.c.id == pending.generation_id)
        .values(status="completed")
    )
    _as_user(postgres, student)
    assert _request(postgres, course, concept) == LessonRequest(
        pending.generation_id, None, artifact.id
    )
    assert get_generated_material(postgres, course, artifact.id).content == artifact.content

    _as_user(postgres, peer)
    assert get_generated_material(postgres, course, artifact.id) is None
    assert get_job(postgres, course, pending.job_id) is None
    assert postgres.scalars(select(lesson_requests.c.generation_id)).all() == []
    with pytest.raises(DBAPIError, match="LESSON_NODE_NOT_FOUND"), postgres.begin_nested():
        _request(postgres, course, personal, origin="personal")
    peer_request = _request(postgres, course, concept)
    assert peer_request.generation_id != pending.generation_id
    assert peer_request.job_id != pending.job_id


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
