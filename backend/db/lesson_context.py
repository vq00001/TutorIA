"""Lectura del contexto de una lección con la identidad del solicitante."""

from uuid import UUID

import sqlalchemy as sa
from sqlalchemy.engine import Connection

from backend.core.lesson import LessonContext, LessonNode, NodeOrigin

from .learning_catalog import concept_edges, concepts
from .personal_graph import personal_nodes, personal_recommendations


def load_lesson_context(
    conn: Connection, course_id: UUID, node_id: UUID, *, origin: NodeOrigin
) -> LessonContext | None:
    """Lee el nodo y sus prerrequisitos con una conexión de API autenticada."""
    if origin == "personal":
        node = conn.execute(
            sa.select(personal_nodes.c.label, personal_nodes.c.description).where(
                personal_nodes.c.course_id == course_id,
                personal_nodes.c.id == node_id,
                personal_nodes.c.user_id == sa.func.app.course_actor(),
            )
        ).one_or_none()
        if node is None:
            return None
        # El grafo personal actual solo admite aristas hacia conceptos del curso.
        return LessonContext(LessonNode(node_id, origin, node.label, node.description), ())
    if origin != "course":
        raise ValueError("INVALID_LESSON_NODE_ORIGIN")

    node = conn.execute(
        sa.select(concepts.c.label, concepts.c.description).where(
            concepts.c.course_id == course_id, concepts.c.id == node_id
        )
    ).one_or_none()
    if node is None:
        return None

    recommendations = sa.select(
        personal_recommendations.c.existing_concept_id,
        personal_recommendations.c.personal_node_id,
    ).where(
        personal_recommendations.c.course_id == course_id,
        personal_recommendations.c.target_concept_id == node_id,
        personal_recommendations.c.user_id == sa.func.app.course_actor(),
    ).cte("lesson_recommendations")
    catalog_edges = sa.select(concept_edges.c.source_id).where(
        concept_edges.c.course_id == course_id, concept_edges.c.target_id == node_id
    )
    catalog_ids = catalog_edges.union(sa.select(recommendations.c.existing_concept_id))
    catalog = sa.select(
        concepts.c.id, concepts.c.label, concepts.c.description, sa.literal("course").label("origin")
    ).where(concepts.c.course_id == course_id, concepts.c.id.in_(catalog_ids))
    personal = sa.select(
        personal_nodes.c.id,
        personal_nodes.c.label,
        personal_nodes.c.description,
        sa.literal("personal").label("origin"),
    ).where(
        personal_nodes.c.course_id == course_id,
        personal_nodes.c.user_id == sa.func.app.course_actor(),
        personal_nodes.c.id.in_(sa.select(recommendations.c.personal_node_id)),
    )
    prerequisites = catalog.union_all(personal).subquery()
    rows = conn.execute(
        sa.select(prerequisites).order_by(prerequisites.c.label, prerequisites.c.id)
    )
    return LessonContext(
        LessonNode(node_id, origin, node.label, node.description),
        tuple(LessonNode(row.id, row.origin, row.label, row.description) for row in rows),
    )
