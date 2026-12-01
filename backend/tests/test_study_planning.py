from datetime import date, timedelta

import pytest
from sqlalchemy import func, update
from sqlalchemy.exc import IntegrityError, ProgrammingError

from db.courses import courses
from db.learning_catalog import create_concept
from db.learning_plans import (
    create_learning_goal,
    list_learning_goals,
    set_learning_goal_status,
)
from db.study_sessions import (
    finish_study_session,
    get_study_session,
    heartbeat_study_session,
    list_study_intervals,
    list_study_sessions,
    start_study_session,
    study_sessions,
)

from . import test_exams
from .test_exams import _role

planning_context = test_exams.exam_context


def test_learning_goals_store_distinct_targets_and_enforce_status_transitions(
    postgres, planning_context
):
    _, _, course, _ = planning_context
    target = create_concept(postgres, course, label="Meta")
    branch = create_concept(postgres, course, label="Rama")
    deadline = date(2027, 1, 15)
    goal = create_learning_goal(
        postgres,
        course,
        title="Aprender la materia",
        concept_ids=[target, branch, target],
        target_date=deadline,
    )
    (entry,) = list_learning_goals(postgres, course)
    assert (entry["id"], entry["status"], entry["target_date"]) == (goal, "active", deadline)
    assert set(entry["concept_ids"]) == {target, branch}
    assert set_learning_goal_status(postgres, course, goal, "completed") == goal
    with pytest.raises(IntegrityError, match="INVALID_GOAL_TRANSITION"), postgres.begin_nested():
        set_learning_goal_status(postgres, course, goal, "active")


def test_goals_and_study_are_private_by_user_and_class(postgres, planning_context):
    owner, peer, course, other = planning_context
    concept = create_concept(postgres, course, label="Local")
    foreign = create_concept(postgres, other, label="Otra clase")
    for targets in ([], [concept, foreign]):
        with pytest.raises(IntegrityError, match="INVALID_GOAL_CONCEPTS"), postgres.begin_nested():
            create_learning_goal(postgres, course, title="Meta inválida", concept_ids=targets)
    assert list_learning_goals(postgres, course) == []
    goal = create_learning_goal(postgres, course, title="Meta privada", concept_ids=[concept])
    session = start_study_session(postgres, course)
    assert start_study_session(postgres, other) != session

    _role(postgres, peer)
    assert list_learning_goals(postgres, course) == []
    assert get_study_session(postgres, course, session) is None
    assert list_study_intervals(postgres, course, session) == []
    with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
        set_learning_goal_status(postgres, course, goal, "completed")
    with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
        finish_study_session(postgres, course, session)
    assert create_learning_goal(postgres, course, title="Meta del alumno", concept_ids=[concept])
    assert start_study_session(postgres, course) != session

    _role(postgres, owner)
    assert get_study_session(postgres, other, session) is None
    postgres.execute(update(courses).where(courses.c.id == course).values(status="archived"))
    assert list_learning_goals(postgres, course)[0]["id"] == goal
    with pytest.raises(ProgrammingError, match="NOT_AUTHORIZED"), postgres.begin_nested():
        start_study_session(postgres, course)


def test_study_credits_bounded_intervals_and_closes_expired_sessions(postgres, planning_context):
    owner, _, course, _ = planning_context
    session = start_study_session(postgres, course)
    assert start_study_session(postgres, course) == session
    assert heartbeat_study_session(postgres, course, session) == 0

    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(study_sessions)
        .where(study_sessions.c.id == session)
        .values(
            started_at=func.now() - timedelta(seconds=90),
            last_heartbeat_at=func.now() - timedelta(seconds=80),
        )
    )
    _role(postgres, owner)
    assert heartbeat_study_session(postgres, course, session) == 30
    assert heartbeat_study_session(postgres, course, session) == 30
    (interval,) = list_study_intervals(postgres, course, session)
    assert (interval["sequence_no"], interval["end_at"] - interval["start_at"]) == (
        1,
        timedelta(seconds=30),
    )
    assert finish_study_session(postgres, course, session) == 30
    assert finish_study_session(postgres, course, session) == 30
    assert get_study_session(postgres, course, session)["ended_at"] is not None

    expiring = start_study_session(postgres, course)
    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        update(study_sessions)
        .where(study_sessions.c.id == expiring)
        .values(
            started_at=func.now() - timedelta(minutes=3),
            last_heartbeat_at=func.now() - timedelta(minutes=3),
        )
    )
    _role(postgres, owner)
    assert heartbeat_study_session(postgres, course, expiring) == 0
    expired = get_study_session(postgres, course, expiring)
    assert expired["ended_at"] == expired["last_heartbeat_at"]
    assert list_study_intervals(postgres, course, expiring) == []
    assert start_study_session(postgres, course) != expiring
    assert len(list_study_sessions(postgres, course)) == 3
