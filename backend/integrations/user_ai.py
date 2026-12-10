"""Resolve the authenticated user's model without mutating shared configuration."""

from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import replace

from ..core.config import Config
from ..db.user_ai_settings import get_current_ai_credentials, get_current_ai_settings

_active_config: ContextVar[Config | None] = ContextVar("user_ai_config", default=None)


def requested_model(connection) -> str:
    return get_current_ai_settings(connection).model


def resolve_user_config(connection, config: Config, *, model: str | None = None) -> Config:
    try:
        credentials = get_current_ai_credentials(connection)
    except ValueError:
        requested = model or requested_model(connection)
        return replace(config, model_llm="chat-principal", provider_api_key=None,
                       requested_model=requested, fallback_reason="credential_unavailable")
    selected = credentials.settings.model
    # A queued job keeps its requested provider. If the user changed provider
    # or removed its key in the meantime, never use the new provider's key.
    if model is not None and model != selected:
        return replace(config, model_llm="chat-principal", provider_api_key=None,
                       requested_model=model, fallback_reason="provider_changed")
    return replace(config, model_llm=selected, provider_api_key=credentials.api_key,
                   requested_model=selected, fallback_reason=None)


@contextmanager
def user_ai_scope(config: Config):
    token = _active_config.set(config)
    try:
        yield
    finally:
        _active_config.reset(token)


def active_ai_config() -> Config:
    return _active_config.get() or Config.from_env()
