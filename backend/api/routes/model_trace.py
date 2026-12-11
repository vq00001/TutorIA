"""Read trace metadata using the same user-scoped generation RLS."""

from sqlalchemy import select

from ...core.ai_trace import ModelTrace
from ...db.generations import generation_runs


def read_model_trace(connection, generation_id) -> list[ModelTrace]:
    if generation_id is None:
        return []
    trace = connection.scalar(
        select(generation_runs.c.model_trace).where(generation_runs.c.id == generation_id)
    )
    return [ModelTrace.model_validate(item) for item in trace or []]
