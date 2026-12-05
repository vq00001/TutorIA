"""Metas personales de aprendizaje."""

from collections.abc import Sequence
from datetime import date
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import ARRAY
from sqlalchemy.engine import Connection, RowMapping

from .learning_catalog import concepts

metadata = concepts.metadata
learning_goals = sa.Table(
    "learning_goals",
    metadata,
    sa.Column("id", sa.Uuid, primary_key=True),
    sa.Column("course_id", sa.Uuid, nullable=False),
    sa.Column("user_id", sa.Uuid, nullable=False),
    sa.Column("title", sa.String(255), nullable=False),
    sa.Column("target_date", sa.Date),
    sa.Column("status", sa.Text, server_default="active", nullable=False),
    sa.Column(
        "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
    ),
    sa.ForeignKeyConstraint(
        ["course_id", "user_id"],
        ["app.memberships.course_id", "app.memberships.user_id"],
        ondelete="CASCADE",
    ),
    sa.UniqueConstraint("course_id", "user_id", "id"),
    sa.CheckConstraint("title ~ '[^[:space:]]'", name="learning_goal_title"),
    sa.CheckConstraint(
        "status IN ('active', 'completed', 'archived')", name="learning_goal_status"
    ),
)
goal_concepts = sa.Table(
    "goal_concepts",
    metadata,
    sa.Column("goal_id", sa.Uuid, primary_key=True),
    sa.Column("concept_id", sa.Uuid, primary_key=True),
    sa.Column("course_id", sa.Uuid, nullable=False),
    sa.Column("user_id", sa.Uuid, nullable=False),
    sa.ForeignKeyConstraint(
        ["course_id", "user_id", "goal_id"],
        ["app.learning_goals.course_id", "app.learning_goals.user_id", "app.learning_goals.id"],
        ondelete="CASCADE",
    ),
    sa.ForeignKeyConstraint(
        ["course_id", "concept_id"],
        ["app.concepts.course_id", "app.concepts.id"],
    ),
)


def create_learning_goal(
    conn: Connection,
    course_id: UUID,
    *,
    title: str,
    concept_ids: Sequence[UUID],
    target_date: date | None = None,
) -> UUID:
    stmt = sa.select(
        sa.func.app.create_learning_goal(
            course_id,
            title,
            sa.cast(list(concept_ids), ARRAY(sa.Uuid)),
            sa.cast(target_date, sa.Date),
        )
    )
    return conn.execute(stmt).scalar_one()


def list_learning_goals(conn: Connection, course_id: UUID) -> list[RowMapping]:
    targets = (
        sa.select(sa.func.array_agg(goal_concepts.c.concept_id))
        .where(goal_concepts.c.goal_id == learning_goals.c.id)
        .scalar_subquery()
    )
    stmt = (
        sa.select(learning_goals, targets.label("concept_ids"))
        .where(learning_goals.c.course_id == course_id)
        .order_by(learning_goals.c.created_at.desc(), learning_goals.c.id)
    )
    return list(conn.execute(stmt).mappings())


def set_learning_goal_status(conn: Connection, course_id: UUID, goal_id: UUID, status: str) -> UUID:
    return conn.execute(
        sa.select(sa.func.app.set_learning_goal_status(course_id, goal_id, status))
    ).scalar_one()


def has_learning_goal(conn: Connection, course_id: UUID, goal_id: UUID) -> bool:
    stmt = sa.select(learning_goals.c.id).where(
        learning_goals.c.course_id == course_id, learning_goals.c.id == goal_id
    )
    return conn.scalar(stmt) is not None


def install_private_learning_tables(conn: Connection, *tables: sa.Table) -> None:
    for table in tables:
        name = table.name
        table.create(conn, checkfirst=True)
        conn.exec_driver_sql(f"ALTER TABLE app.{name} ENABLE ROW LEVEL SECURITY")
        conn.exec_driver_sql(f"ALTER TABLE app.{name} FORCE ROW LEVEL SECURITY")
        conn.exec_driver_sql(f"DROP POLICY IF EXISTS own_learning_read ON app.{name}")
        conn.exec_driver_sql(f"""CREATE POLICY own_learning_read ON app.{name}
            FOR SELECT TO tutoria_api USING (
                user_id = app.course_actor()
                AND app.has_course_role(course_id, ARRAY['student', 'coordinator'])
            )""")
        conn.exec_driver_sql(f"GRANT SELECT ON app.{name} TO tutoria_api")


def install_learning_plans(conn: Connection) -> None:
    install_private_learning_tables(conn, learning_goals, goal_concepts)
    conn.exec_driver_sql(
        """CREATE OR REPLACE FUNCTION app.lock_learning_course(cid uuid) RETURNS uuid
        LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $$
        DECLARE actor uuid := app.course_actor();
        BEGIN
            PERFORM FROM app.courses WHERE id = cid AND status = 'active' FOR SHARE;
            IF NOT FOUND OR NOT app.has_course_role(cid, ARRAY['student', 'coordinator']) THEN
                RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
            END IF;
            RETURN actor;
        END
        $$"""
    )
    conn.exec_driver_sql("REVOKE ALL ON FUNCTION app.lock_learning_course(uuid) FROM PUBLIC")
    _install_goal_writes(conn)
    # Retira la generación antigua y conserva los planes ya almacenados.
    conn.exec_driver_sql("DROP FUNCTION IF EXISTS app.build_learning_roadmap(uuid, uuid)")


def _install_goal_writes(conn: Connection) -> None:
    conn.exec_driver_sql(
        """CREATE OR REPLACE FUNCTION app.create_learning_goal(
            cid uuid, goal_title text, targets uuid[], due date
        ) RETURNS uuid
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
        DECLARE
            actor uuid := app.lock_learning_course(cid);
            gid uuid := gen_random_uuid();
        BEGIN
            IF coalesce(cardinality(targets), 0) = 0 OR EXISTS (
                SELECT FROM unnest(targets) AS target(id) WHERE NOT EXISTS (
                    SELECT FROM app.concepts AS c WHERE c.course_id = cid AND c.id = target.id
                )
            ) THEN
                RAISE EXCEPTION 'INVALID_GOAL_CONCEPTS' USING ERRCODE = '23514';
            END IF;
            INSERT INTO app.learning_goals (id, course_id, user_id, title, target_date)
            VALUES (gid, cid, actor, goal_title, due);
            INSERT INTO app.goal_concepts (goal_id, concept_id, course_id, user_id)
            SELECT DISTINCT gid, target.id, cid, actor FROM unnest(targets) AS target(id);
            RETURN gid;
        END
        $$"""
    )
    conn.exec_driver_sql(
        """CREATE OR REPLACE FUNCTION app.set_learning_goal_status(
            cid uuid, gid uuid, next_status text
        ) RETURNS uuid
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
        DECLARE
            actor uuid := app.lock_learning_course(cid);
            current_status text;
        BEGIN
            SELECT status INTO current_status FROM app.learning_goals
            WHERE id = gid AND course_id = cid AND user_id = actor FOR UPDATE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
            END IF;
            IF current_status = next_status THEN
                RETURN gid;
            END IF;
            IF next_status IS NULL OR NOT (
                (current_status = 'active' AND next_status IN ('completed', 'archived'))
                OR (current_status = 'completed' AND next_status = 'archived')
            ) THEN
                RAISE EXCEPTION 'INVALID_GOAL_TRANSITION' USING ERRCODE = '23514';
            END IF;
            UPDATE app.learning_goals SET status = next_status WHERE id = gid;
            RETURN gid;
        END
        $$"""
    )
    signatures = "app.create_learning_goal(uuid, text, uuid[], date), app.set_learning_goal_status(uuid, uuid, text)"
    conn.exec_driver_sql(f"REVOKE ALL ON FUNCTION {signatures} FROM PUBLIC")
    conn.exec_driver_sql(f"GRANT EXECUTE ON FUNCTION {signatures} TO tutoria_api")
