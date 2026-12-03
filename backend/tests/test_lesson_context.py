from sqlalchemy import insert

from backend.db.courses import create_course, memberships
from backend.db.learning_catalog import add_prerequisite, create_concept
from backend.db.lesson_context import load_lesson_context
from backend.db.personal_graph import create_personal_node, create_personal_recommendation

from .test_courses import _as_user, _user


def test_lesson_context_combines_only_direct_visible_prerequisites(postgres):
    owner, student, peer, outsider = (_user(postgres) for _ in range(4))
    _as_user(postgres, owner)
    course = create_course(postgres, name="Cálculo")
    other_course = create_course(postgres, name="Otro curso")
    target = create_concept(postgres, course, label="Regla de la cadena", description="Composición")
    prerequisite = create_concept(postgres, course, label="Derivadas")
    ancestor = create_concept(postgres, course, label="Límites")
    recommendation = create_concept(postgres, course, label="Funciones")
    add_prerequisite(postgres, course, prerequisite, target)
    add_prerequisite(postgres, course, ancestor, prerequisite)
    postgres.exec_driver_sql("RESET ROLE")
    postgres.execute(
        insert(memberships),
        [{"course_id": course, "user_id": member, "role": "student"} for member in (student, peer)],
    )

    _as_user(postgres, student)
    personal = create_personal_node(
        postgres, course, student, label="Lectura de fórmulas", description="Repaso"
    )
    for existing_id in (prerequisite, recommendation):
        create_personal_recommendation(
            postgres,
            course,
            student,
            target_concept_id=target,
            existing_concept_id=existing_id,
            personal_node_id=None,
            reason="Repaso previo",
        )
    create_personal_recommendation(
        postgres,
        course,
        student,
        target_concept_id=target,
        existing_concept_id=None,
        personal_node_id=personal,
        reason="Repaso personalizado",
    )

    lesson = load_lesson_context(postgres, course, target, origin="course")
    assert lesson.node.label == "Regla de la cadena"
    assert lesson.node.description == "Composición"
    assert [(item.id, item.origin) for item in lesson.prerequisites] == [
        (prerequisite, "course"),
        (recommendation, "course"),
        (personal, "personal"),
    ]
    own = load_lesson_context(postgres, course, personal, origin="personal")
    assert (own.node.label, own.node.description, own.prerequisites) == (
        "Lectura de fórmulas", "Repaso", ()
    )
    assert load_lesson_context(postgres, other_course, personal, origin="personal") is None
    assert load_lesson_context(postgres, course, target, origin="personal") is None

    _as_user(postgres, peer)
    peer_lesson = load_lesson_context(postgres, course, target, origin="course")
    assert [item.id for item in peer_lesson.prerequisites] == [prerequisite]
    assert load_lesson_context(postgres, course, personal, origin="personal") is None

    _as_user(postgres, outsider)
    assert load_lesson_context(postgres, course, target, origin="course") is None
