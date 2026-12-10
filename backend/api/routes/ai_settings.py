"""Consulta, reemplazo y prueba de preferencias privadas de IA."""

from datetime import datetime
from typing import Literal

import requests
from fastapi import APIRouter, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, SecretStr, model_validator

from ...core.config import Config
from ...db.user_ai_settings import (
    AISettings,
    PROVIDER_MODELS,
    get_current_ai_credentials,
    get_current_ai_settings,
    save_current_ai_settings,
)
from ...integrations.ai_connection import test_provider_connection
from .dependencies import AuthenticatedConnection, ErrorResponse, error_response

router = APIRouter(prefix="/users/me/ai-settings", tags=["AI Settings"])
_ERRORS = {code: {"model": ErrorResponse} for code in (401, 422, 503)}
Provider = Literal["local", "openai", "gemini", "anthropic"]


class AISettingsInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider: Provider
    apiKey: SecretStr | None = Field(default=None, max_length=4096)

    @model_validator(mode="after")
    def validate_key(self):
        if self.apiKey is not None:
            value = self.apiKey.get_secret_value()
            if self.provider == "local" or not value.strip() or any(
                not 33 <= ord(char) <= 126 for char in value.strip()
            ):
                raise ValueError("API key inválida para el proveedor")
        return self


class AISettingsData(BaseModel):
    provider: Provider
    model: str
    hasApiKey: bool
    updatedAt: datetime | None


class AISettingsResponse(BaseModel):
    data: AISettingsData


class ConnectionData(BaseModel):
    connected: Literal[True] = True
    provider: Provider
    model: str


class ConnectionResponse(BaseModel):
    data: ConnectionData


def _response(settings: AISettings) -> AISettingsResponse:
    return AISettingsResponse(data=AISettingsData(
        provider=settings.provider, model=settings.model,
        hasApiKey=settings.has_api_key, updatedAt=settings.updated_at,
    ))


def _key(connection, payload: AISettingsInput) -> str | None:
    if payload.provider == "local":
        return None
    if payload.apiKey is not None:
        return payload.apiKey.get_secret_value().strip()
    settings = get_current_ai_settings(connection)
    if settings.provider == payload.provider and settings.has_api_key:
        credentials = get_current_ai_credentials(connection)
        if credentials.settings.provider == payload.provider:
            return credentials.api_key
    return None


def _error(code: int, name: str, message: str) -> JSONResponse:
    response = error_response(code, name, message)
    response.headers["Cache-Control"] = "no-store"
    return response


@router.get("", response_model=AISettingsResponse, responses=_ERRORS)
def read_settings(connection: AuthenticatedConnection, response: Response):
    response.headers["Cache-Control"] = "no-store"
    return _response(get_current_ai_settings(connection))


@router.put("", response_model=AISettingsResponse, responses=_ERRORS)
def update_settings(payload: AISettingsInput, connection: AuthenticatedConnection, response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        key = _key(connection, payload)
        if payload.provider != "local" and not key:
            return _error(422, "API_KEY_REQUIRED", "Ingresa la API key del proveedor.")
        settings = save_current_ai_settings(connection, provider=payload.provider, api_key=key)
    except ValueError:
        return _error(503, "AI_SETTINGS_UNAVAILABLE", "No se pudo guardar la configuración de IA.")
    return _response(settings)


@router.post("/test", response_model=ConnectionResponse, responses=_ERRORS)
def check_connection(payload: AISettingsInput, connection: AuthenticatedConnection, response: Response):
    response.headers["Cache-Control"] = "no-store"
    try:
        key = _key(connection, payload)
    except ValueError:
        return _error(503, "AI_SETTINGS_UNAVAILABLE", "No se pudo recuperar la configuración.")
    if payload.provider != "local" and not key:
        return _error(422, "API_KEY_REQUIRED", "Ingresa la API key del proveedor.")
    try:
        test_provider_connection(Config.from_env(), payload.provider, key)
    except requests.HTTPError as exc:
        code = exc.response.status_code if exc.response is not None else None
        if payload.provider != "local" and code in (400, 401, 403, 404):
            return _error(422, "AI_CONNECTION_REJECTED", "El proveedor rechazó la clave o el modelo.")
        return _error(503, "AI_PROVIDER_UNAVAILABLE", "El proveedor no está disponible.")
    except (requests.RequestException, ValueError):
        return _error(503, "AI_PROVIDER_UNAVAILABLE", "El proveedor no está disponible.")
    return ConnectionResponse(data=ConnectionData(
        provider=payload.provider, model=PROVIDER_MODELS[payload.provider],
    ))
