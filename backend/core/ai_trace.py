"""Request-local trace of completed model calls. Never contains credentials or prompts."""

from contextlib import contextmanager
from contextvars import ContextVar

from pydantic import BaseModel


class ModelTrace(BaseModel):
    requestedModel: str
    effectiveModel: str
    fallbackUsed: bool
    fallbackReason: str | None = None


_calls: ContextVar[list[ModelTrace] | None] = ContextVar("model_calls", default=None)


@contextmanager
def capture_model_trace():
    calls: list[ModelTrace] = []
    token = _calls.set(calls)
    try:
        yield calls
    finally:
        _calls.reset(token)


def record_model_call(requested: str, effective: str, reason: str | None = None) -> None:
    calls = _calls.get()
    if calls is not None:
        calls.append(ModelTrace(
            requestedModel=requested, effectiveModel=effective,
            fallbackUsed=reason is not None, fallbackReason=reason,
        ))
