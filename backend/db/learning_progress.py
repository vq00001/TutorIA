"""Evidencia de exámenes y dominio beta_v1, adaptados del ZIP de TutorIA."""

from decimal import Decimal
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.engine import Connection, RowMapping

from .exam_attempts import answers, exam_attempts, grades
from .exams import exams, questions
from .generations import generation_runs
from .learning_catalog import concepts

# La clave del examen elige un solo intento, incluso con transacciones concurrentes.
_evidence_attempts = sa.Table(
    "mastery_exam_attempts",
    exam_attempts.metadata,
    sa.Column("exam_id", sa.Uuid, primary_key=True),
    sa.Column("attempt_id", sa.Uuid, nullable=False),
    sa.ForeignKeyConstraint(
        ["exam_id", "attempt_id"],
        ["app.exam_attempts.exam_id", "app.exam_attempts.id"],
        ondelete="CASCADE",
    ),
)

mastery_events = sa.Table(
    "mastery_events",
    concepts.metadata,
    sa.Column(
        "grade_id",
        sa.Uuid,
        sa.ForeignKey(grades.c.answer_id, ondelete="CASCADE"),
        primary_key=True,
    ),
    sa.Column("course_id", sa.Uuid, nullable=False),
    sa.Column("user_id", sa.Uuid, nullable=False),
    sa.Column("concept_id", sa.Uuid, nullable=False),
    sa.Column("value", sa.Numeric, nullable=False),
    sa.Column("weight", sa.Numeric, nullable=False),
    sa.Column("algorithm_version", sa.Text, server_default="beta_v1", nullable=False),
    sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    ),
    sa.ForeignKeyConstraint(
        ["course_id", "concept_id"],
        ["app.concepts.course_id", "app.concepts.id"],
        ondelete="CASCADE",
    ),
    sa.ForeignKeyConstraint(
        ["course_id", "user_id"],
        ["app.memberships.course_id", "app.memberships.user_id"],
        ondelete="CASCADE",
    ),
    sa.CheckConstraint("value BETWEEN 0 AND 1 AND weight > 0", name="mastery_event_bounds"),
)
sa.Index(
    "mastery_events_owner_idx",
    mastery_events.c.course_id,
    mastery_events.c.user_id,
    mastery_events.c.concept_id,
)


def _own_events(course_id: UUID):
    return (
        mastery_events.c.course_id == course_id,
        mastery_events.c.user_id == sa.func.app.course_actor(),
    )


def list_mastery_evidence(
    conn: Connection, course_id: UUID, concept_id: UUID, *, limit: int = 50
) -> list[RowMapping]:
    if not 1 <= limit <= 100:
        raise ValueError("limit debe estar entre 1 y 100")
    stmt = (
        sa.select(mastery_events)
        .where(*_own_events(course_id), mastery_events.c.concept_id == concept_id)
        .order_by(mastery_events.c.created_at.desc(), mastery_events.c.grade_id)
        .limit(limit)
    )
    return list(conn.execute(stmt).mappings())


def list_concept_attempt_evidence(
    conn: Connection, course_id: UUID, concept_id: UUID, *, limit: int = 20
) -> list[RowMapping]:
    """Resume, por intento entregado, las preguntas autocorregidas de un concepto."""
    if not 1 <= limit <= 100:
        raise ValueError("limit debe estar entre 1 y 100")
    answer = answers.alias("evidence_answer")
    counts_for_mastery = sa.exists(
        sa.select(mastery_events.c.grade_id)
        .join(answer, answer.c.id == mastery_events.c.grade_id)
        .where(
            *_own_events(course_id),
            mastery_events.c.concept_id == concept_id,
            answer.c.attempt_id == exam_attempts.c.id,
        )
    )
    statement = (
        sa.select(
            exam_attempts.c.id.label("attempt_id"),
            exams.c.id.label("exam_id"),
            exams.c.title.label("exam_title"),
            exam_attempts.c.attempt_no,
            exam_attempts.c.submitted_at,
            sa.func.count().filter(grades.c.points == questions.c.max_points).label("correct"),
            sa.func.count().label("total"),
            counts_for_mastery.label("counts_for_mastery"),
        )
        .select_from(exam_attempts)
        .join(exams, exams.c.id == exam_attempts.c.exam_id)
        .join(generation_runs, generation_runs.c.id == exams.c.generation_id)
        .join(answers, answers.c.attempt_id == exam_attempts.c.id)
        .join(grades, grades.c.answer_id == answers.c.id)
        .join(questions, questions.c.id == answers.c.question_id)
        .where(
            generation_runs.c.course_id == course_id,
            exams.c.status == "ready",
            exam_attempts.c.status.in_(("graded", "needs_review")),
            questions.c.concept_id == concept_id,
            questions.c.kind != "development",
            grades.c.method == "deterministic",
        )
        .group_by(exam_attempts.c.id, exams.c.id, exams.c.title)
        .order_by(exam_attempts.c.submitted_at.desc(), exam_attempts.c.id)
        .limit(limit)
    )
    return list(conn.execute(statement).mappings())


def list_concept_mastery(conn: Connection, course_id: UUID) -> list[RowMapping]:
    """Calcula el dominio de cada concepto visible para el usuario de la transacción."""
    return list(conn.execute(concept_mastery_statement(course_id)).mappings())


def list_recent_submitted_exams(
    conn: Connection, course_id: UUID, *, limit: int = 10
) -> list[RowMapping]:
    """Intentos entregados recientes (calificados o con autoevaluación pendiente).

    counts_for_mastery indica si el intento generó evidencia de dominio: solo el
    primer intento calificado de cada examen, y solo por sus preguntas autocorregidas.
    """
    if not 1 <= limit <= 100:
        raise ValueError("limit debe estar entre 1 y 100")
    graded_concept_id = sa.case(
        (grades.c.answer_id.is_not(None), questions.c.concept_id), else_=None
    )
    concept_ids = sa.func.array_remove(
        sa.func.array_agg(sa.distinct(graded_concept_id)), sa.null()
    ).label("concept_ids")
    evidence_answer = answers.alias("mastery_answer")
    counts_for_mastery = sa.exists(
        sa.select(mastery_events.c.grade_id)
        .join(evidence_answer, evidence_answer.c.id == mastery_events.c.grade_id)
        .where(*_own_events(course_id), evidence_answer.c.attempt_id == exam_attempts.c.id)
    )
    statement = (
        sa.select(
            exam_attempts.c.id,
            exams.c.id.label("exam_id"),
            exams.c.title,
            exam_attempts.c.status,
            exam_attempts.c.submitted_at.label("completed_at"),
            exam_attempts.c.score_percent.label("score"),
            counts_for_mastery.label("counts_for_mastery"),
            concept_ids,
        )
        .select_from(exam_attempts)
        .join(exams, exams.c.id == exam_attempts.c.exam_id)
        .join(generation_runs, generation_runs.c.id == exams.c.generation_id)
        .outerjoin(answers, answers.c.attempt_id == exam_attempts.c.id)
        .outerjoin(grades, grades.c.answer_id == answers.c.id)
        .outerjoin(questions, questions.c.id == answers.c.question_id)
        .where(
            generation_runs.c.course_id == course_id,
            exam_attempts.c.status.in_(("graded", "needs_review")),
            exams.c.status == "ready",
        )
        .group_by(
            exam_attempts.c.id,
            exams.c.id,
            exams.c.title,
            exam_attempts.c.status,
            exam_attempts.c.submitted_at,
            exam_attempts.c.score_percent,
        )
        .order_by(exam_attempts.c.submitted_at.desc(), exam_attempts.c.id)
        .limit(limit)
    )
    return list(conn.execute(statement).mappings())


def _beta_level(evidence):
    """Puntaje y nivel beta_v1 a partir de un subquery con count, positive y negative."""
    alpha = 1 + sa.func.coalesce(evidence.c.positive, 0)
    beta = 1 + sa.func.coalesce(evidence.c.negative, 0)
    level = sa.case(
        (evidence.c.count.is_(None), "unknown"),
        (sa.and_(evidence.c.count >= 3, alpha >= Decimal("0.8") * (alpha + beta)), "mastered"),
        (alpha < Decimal("0.6") * (alpha + beta), "reinforce"),
        else_="developing",
    )
    return alpha, beta, alpha / (alpha + beta), level


def course_mastery_totals(
    conn: Connection, course_ids: list[UUID] | None = None
) -> dict[UUID, tuple[int, int]]:
    """Conceptos dominados y totales por curso para el usuario actual.

    Sin course_ids considera todos los cursos visibles (RLS limita los conceptos a
    los cursos de los que el usuario es miembro).
    """
    if course_ids is not None and not course_ids:
        return {}
    event_filter = [
        mastery_events.c.user_id == sa.func.app.course_actor(),
        mastery_events.c.algorithm_version == "beta_v1",
    ]
    concept_filter = []
    if course_ids is not None:
        event_filter.append(mastery_events.c.course_id.in_(course_ids))
        concept_filter.append(concepts.c.course_id.in_(course_ids))
    evidence = (
        sa.select(
            mastery_events.c.concept_id,
            sa.func.count().label("count"),
            sa.func.sum(mastery_events.c.weight * mastery_events.c.value).label("positive"),
            sa.func.sum(mastery_events.c.weight * (1 - mastery_events.c.value)).label("negative"),
        )
        .where(*event_filter)
        .group_by(mastery_events.c.concept_id)
        .subquery()
    )
    *_, level = _beta_level(evidence)
    rows = conn.execute(
        sa.select(
            concepts.c.course_id,
            sa.func.count().filter(level == "mastered").label("mastered"),
            sa.func.count().label("total"),
        )
        .outerjoin(evidence, evidence.c.concept_id == concepts.c.id)
        .where(*concept_filter)
        .group_by(concepts.c.course_id)
    )
    return {row.course_id: (row.mastered, row.total) for row in rows}


def mastery_percent(mastered: int, total: int) -> int:
    """Métrica del curso: dominados sobre el total, en porcentaje entero."""
    return round(mastered * 100 / total) if total else 0


def concept_mastery_statement(course_id: UUID):
    evidence = (
        sa.select(
            mastery_events.c.concept_id,
            sa.func.count().label("count"),
            sa.func.sum(mastery_events.c.weight * mastery_events.c.value).label("positive"),
            sa.func.sum(mastery_events.c.weight * (1 - mastery_events.c.value)).label("negative"),
            # Evidencia de exámenes retirados: cuenta para el dominio, pero sus
            # preguntas ya no se pueden listar ni revisar.
            sa.func.count().filter(exam_attempts.c.status == "invalidated").label("retired"),
            sa.func.count(sa.distinct(answers.c.exam_id)).label("exams"),
        )
        .select_from(mastery_events)
        .outerjoin(answers, answers.c.id == mastery_events.c.grade_id)
        .outerjoin(exam_attempts, exam_attempts.c.id == answers.c.attempt_id)
        .where(*_own_events(course_id), mastery_events.c.algorithm_version == "beta_v1")
        .group_by(mastery_events.c.concept_id)
        .subquery()
    )
    alpha, beta, score, level = _beta_level(evidence)
    return (
        sa.select(
            concepts.c.id.label("concept_id"),
            concepts.c.label,
            sa.func.coalesce(evidence.c.count, 0).label("evidence_count"),
            sa.func.coalesce(evidence.c.retired, 0).label("retired_evidence_count"),
            sa.func.coalesce(evidence.c.exams, 0).label("evidence_exam_count"),
            alpha.label("alpha"),
            beta.label("beta"),
            score.label("score"),
            level.label("level"),
        )
        .outerjoin(evidence, evidence.c.concept_id == concepts.c.id)
        .where(concepts.c.course_id == course_id)
        .order_by(concepts.c.canonical_key)
    )


def install_learning_progress(conn: Connection) -> None:
    _evidence_attempts.create(conn, checkfirst=True)
    mastery_events.create(conn, checkfirst=True)
    conn.exec_driver_sql("ALTER TABLE app.mastery_events ENABLE ROW LEVEL SECURITY")
    conn.exec_driver_sql("ALTER TABLE app.mastery_events FORCE ROW LEVEL SECURITY")
    conn.exec_driver_sql("DROP POLICY IF EXISTS mastery_events_read ON app.mastery_events")
    conn.exec_driver_sql(
        """CREATE POLICY mastery_events_read ON app.mastery_events FOR SELECT TO tutoria_api
        USING (user_id = app.course_actor()
            AND app.has_course_role(course_id, ARRAY['student', 'coordinator']))"""
    )
    conn.exec_driver_sql("GRANT SELECT ON app.mastery_events TO tutoria_api")
    conn.exec_driver_sql(
        """CREATE OR REPLACE FUNCTION app.record_exam_mastery() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
        AS $$
        BEGIN
            INSERT INTO app.mastery_exam_attempts (exam_id, attempt_id)
            VALUES (NEW.exam_id, NEW.id)
            ON CONFLICT (exam_id) DO NOTHING;
            IF NOT FOUND THEN
                RETURN NULL;
            END IF;

            INSERT INTO app.mastery_events (grade_id, course_id, user_id, concept_id, value, weight)
            SELECT g.answer_id, r.course_id, r.user_id, q.concept_id, g.points / q.max_points, 1
            FROM app.answers AS a
            JOIN app.grades AS g ON g.answer_id = a.id
            JOIN app.questions AS q ON q.id = a.question_id
            JOIN app.exams AS e ON e.id = a.exam_id
            JOIN app.generation_runs AS r ON r.id = e.generation_id
            JOIN app.concepts AS c ON c.course_id = r.course_id AND c.id = q.concept_id
            -- Desarrollo nunca es evidencia: ni autoevaluado ni en blanco (0 determinista).
            WHERE a.attempt_id = NEW.id AND g.status = 'accepted' AND g.method = 'deterministic'
              AND q.kind <> 'development'
            ON CONFLICT (grade_id) DO NOTHING;
            RETURN NULL;
        END
        $$"""
    )
    conn.exec_driver_sql("REVOKE ALL ON FUNCTION app.record_exam_mastery() FROM PUBLIC")
    conn.exec_driver_sql("DROP TRIGGER IF EXISTS record_exam_mastery ON app.exam_attempts")
    conn.exec_driver_sql(
        """CREATE TRIGGER record_exam_mastery AFTER UPDATE OF status ON app.exam_attempts
        FOR EACH ROW WHEN (NEW.status = 'graded' AND OLD.status IS DISTINCT FROM NEW.status)
        EXECUTE FUNCTION app.record_exam_mastery()"""
    )
