"""Solicitud y reutilización de lecciones privadas por nodo."""

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from .generations import generation_runs
from .learning_catalog import concepts
from .learning_plans import install_private_learning_tables
from .personal_graph import personal_nodes

lesson_requests = sa.Table(
    "lesson_requests",
    generation_runs.metadata,
    sa.Column("generation_id", sa.Uuid, primary_key=True),
    sa.Column("course_id", sa.Uuid, nullable=False),
    sa.Column("user_id", sa.Uuid, nullable=False),
    sa.Column("concept_id", sa.Uuid),
    sa.Column("personal_node_id", sa.Uuid),
    # La generación y el nodo personal deben pertenecer al mismo estudiante y curso.
    sa.ForeignKeyConstraint(
        ["course_id", "user_id", "generation_id"],
        [generation_runs.c.course_id, generation_runs.c.user_id, generation_runs.c.id],
        ondelete="CASCADE",
    ),
    sa.ForeignKeyConstraint(
        ["course_id", "concept_id"],
        [concepts.c.course_id, concepts.c.id],
        ondelete="CASCADE",
    ),
    sa.ForeignKeyConstraint(
        ["course_id", "user_id", "personal_node_id"],
        [
            personal_nodes.c.course_id,
            personal_nodes.c.user_id,
            personal_nodes.c.id,
        ],
        ondelete="CASCADE",
    ),
    sa.CheckConstraint(
        "(concept_id IS NOT NULL) <> (personal_node_id IS NOT NULL)",
        name="lesson_requests_one_node",
    ),
    sa.UniqueConstraint(
        "course_id",
        "user_id",
        "concept_id",
        "personal_node_id",
        name="lesson_requests_node",
        postgresql_nulls_not_distinct=True,
    ),
)


@dataclass(frozen=True)
class LessonRequest:
    generation_id: UUID
    job_id: UUID | None
    material_id: UUID | None


def request_lesson(
    conn: Connection,
    course_id: UUID,
    node_id: UUID,
    *,
    origin: str,
    deadline_at: datetime,
    provider: str,
    model_name: str,
    model_revision: str,
    prompt_version: str,
) -> LessonRequest:
    """Devuelve la lección lista o el trabajo que la prepara."""
    request = sa.func.app.request_lesson(
        course_id, node_id, origin, deadline_at, provider, model_name, model_revision, prompt_version
    ).table_valued("generation_id", "job_id", "material_id")
    return LessonRequest(*conn.execute(sa.select(request)).one())


def install_lessons(conn: Connection) -> None:
    install_private_learning_tables(conn, lesson_requests)
    conn.exec_driver_sql("""
        CREATE OR REPLACE FUNCTION app.request_lesson(
            cid uuid, node_id uuid, node_origin text, deadline timestamptz,
            model_provider text, model_name text, model_revision text, prompt_version text
        ) RETURNS TABLE (generation_id uuid, job_id uuid, material_id uuid)
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
        AS $$
        DECLARE
            actor uuid := app.lock_learning_course(cid);
            catalog_id uuid;
            personal_id uuid;
            gid uuid;
            jid uuid;
            mid uuid;
        BEGIN
            IF node_origin = 'course' THEN
                SELECT c.id INTO catalog_id FROM app.concepts c
                WHERE c.course_id = cid AND c.id = node_id;
            ELSIF node_origin = 'personal' THEN
                SELECT p.id INTO personal_id FROM app.personal_graph_nodes p
                WHERE p.course_id = cid AND p.user_id = actor AND p.id = node_id
                  AND app.has_course_role(cid, ARRAY['student']);
            END IF;
            IF catalog_id IS NULL AND personal_id IS NULL THEN
                RAISE EXCEPTION 'LESSON_NODE_NOT_FOUND' USING ERRCODE = '22023';
            END IF;

            -- Serializa solamente las peticiones de la misma lección.
            PERFORM pg_advisory_xact_lock(hashtextextended(
                concat_ws(':', 'lesson', cid, actor, node_origin, node_id), 0
            ));
            SELECT g.id, j.id, material.id INTO gid, jid, mid
            FROM app.lesson_requests l
            JOIN app.generation_runs g ON g.id = l.generation_id
            LEFT JOIN app.jobs j ON j.target_id = g.id AND j.kind = 'generate_lesson'
                AND j.state IN ('queued', 'running') AND g.status IN ('queued', 'running')
            LEFT JOIN LATERAL (
                SELECT a.id FROM app.generated_artifacts a
                WHERE a.generation_id = g.id AND a.kind = 'explanation' AND a.status = 'active'
                ORDER BY a.created_at DESC, a.id DESC LIMIT 1
            ) material ON g.status = 'completed'
            WHERE l.course_id = cid AND l.user_id = actor
              AND l.concept_id IS NOT DISTINCT FROM catalog_id
              AND l.personal_node_id IS NOT DISTINCT FROM personal_id;
            IF jid IS NOT NULL OR mid IS NOT NULL THEN
                RETURN QUERY SELECT gid, jid, mid;
                RETURN;
            END IF;

            gid := app.start_generation(
                cid, 'lesson', model_provider, model_name, model_revision, prompt_version
            );
            jid := app.enqueue_job(
                cid, 'generate_lesson', gid, gid::text,
                jsonb_build_object('node_id', node_id, 'origin', node_origin), NULL, deadline, 3
            );
            INSERT INTO app.lesson_requests (generation_id, course_id, user_id, concept_id, personal_node_id)
            VALUES (gid, cid, actor, catalog_id, personal_id)
            ON CONFLICT ON CONSTRAINT lesson_requests_node
            DO UPDATE SET generation_id = EXCLUDED.generation_id;
            RETURN QUERY SELECT gid, jid, NULL::uuid;
        END
        $$
    """)
    signature = "app.request_lesson(uuid, uuid, text, timestamptz, text, text, text, text)"
    conn.exec_driver_sql(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    conn.exec_driver_sql(f"GRANT EXECUTE ON FUNCTION {signature} TO tutoria_api")
    _install_lesson_context(conn)


def _install_lesson_context(conn: Connection) -> None:
    conn.exec_driver_sql("""
        CREATE OR REPLACE FUNCTION app.read_lesson_context(cid uuid, nid uuid, node_origin text)
        RETURNS jsonb LANGUAGE sql STABLE SET search_path = pg_catalog, pg_temp
        AS $$
            WITH personal AS (
                SELECT id, label, description FROM app.personal_graph_nodes
                WHERE course_id = cid AND user_id = app.course_actor()
                  AND app.has_course_role(cid, ARRAY['student'])
            ),
            catalog AS (
                SELECT id, label, description FROM app.concepts
                WHERE course_id = cid AND app.has_course_role(cid, ARRAY['student', 'coordinator'])
            ),
            recommendations AS (
                SELECT existing_concept_id, personal_node_id
                FROM app.personal_graph_recommendations
                WHERE course_id = cid AND target_concept_id = nid
                  AND user_id = app.course_actor() AND app.has_course_role(cid, ARRAY['student'])
            ),
            node AS (
                SELECT *, 'course' AS origin FROM catalog WHERE node_origin = 'course' AND id = nid
                UNION ALL
                SELECT *, 'personal' AS origin FROM personal WHERE node_origin = 'personal' AND id = nid
            ),
            prerequisites AS (
                SELECT *, 'course' AS origin FROM catalog WHERE id IN (
                    SELECT source_id FROM app.concept_edges WHERE course_id = cid AND target_id = nid
                    UNION
                    SELECT existing_concept_id FROM recommendations
                )
                UNION ALL
                SELECT *, 'personal' AS origin FROM personal
                WHERE id IN (SELECT personal_node_id FROM recommendations)
            )
            SELECT jsonb_build_object('node', to_jsonb(node), 'prerequisites', CASE
                WHEN node_origin = 'course' THEN coalesce((
                    SELECT jsonb_agg(to_jsonb(p) ORDER BY p.label, p.id) FROM prerequisites p
                ), '[]'::jsonb)
                ELSE '[]'::jsonb
            END)
            FROM node
        $$
    """)
    signature = "app.read_lesson_context(uuid, uuid, text)"
    conn.exec_driver_sql(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")
    conn.exec_driver_sql(f"GRANT EXECUTE ON FUNCTION {signature} TO tutoria_api")
