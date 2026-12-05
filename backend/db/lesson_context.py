"""Lectura del nodo y sus prerrequisitos bajo la identidad del solicitante."""

from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.engine import Connection

from backend.core.lesson import LessonContext, LessonNode, NodeOrigin


def _lesson_context(data: dict) -> LessonContext:
    def node(row):
        return LessonNode(UUID(row["id"]), row["origin"], row["label"], row["description"])

    return LessonContext(node(data["node"]), tuple(map(node, data["prerequisites"])))


def load_lesson_context(
    conn: Connection, course_id: UUID, node_id: UUID, *, origin: NodeOrigin
) -> LessonContext | None:
    if origin not in ("course", "personal"):
        raise ValueError("INVALID_LESSON_NODE_ORIGIN")
    data = conn.scalar(select(func.app.read_lesson_context(course_id, node_id, origin)))
    return None if data is None else _lesson_context(data)


def load_lesson_job_context(
    conn: Connection, job_id: UUID, lease_token: UUID
) -> tuple[LessonContext, str] | None:
    data = conn.scalar(select(func.app.read_lesson_job_context(job_id, lease_token)))
    if data is None:
        return None
    return _lesson_context(data["context"]), data["model_name"]
