"""Rutas HTTP para consultar y administrar la integración LiteLLM."""

from datetime import date
from typing import Annotated, Any, Literal

import requests
from fastapi import APIRouter, Query, Response, status
from pydantic import BaseModel, Field, SecretStr, field_validator

from ...core.config import Config
from ...integrations.litellm.chat import chat_completion, generate_answer
from ...integrations.litellm.client import client as client_litellm
from ...integrations.litellm.fallbacks import delete_fallbacks, get_fallbacks, set_fallbacks
from ...integrations.litellm.models import (
    add_model,
    delete_model,
    info_models,
    rename_model,
    update_model_api_key,
)
from ...integrations.litellm.spend import get_model_token_usage
from .dependencies import AuthenticatedConnection, ErrorResponse, error_response

router = APIRouter(prefix="/litellm", tags=["LiteLLM"])
FallbackType = Literal["general", "context_window", "content_policy"]
_ERRORS = {code: {"model": ErrorResponse} for code in (401, 404, 422, 502, 503)}
_SECRET_FIELDS = {"api_key", "apikey", "authorization", "password", "secret", "token"}


class GatewayHealth(BaseModel):
    status: Literal["ok"]


class ModelListResponse(BaseModel):
    data: list[dict[str, Any]]


class ModelResponse(BaseModel):
    data: dict[str, Any]


class ModelCreatedData(BaseModel):
    modelName: str


class ModelCreatedResponse(BaseModel):
    data: ModelCreatedData


class ModelCreateRequest(BaseModel):
    internalName: str = Field(min_length=1, max_length=255)
    externalName: str = Field(min_length=1, max_length=255)
    apiKey: SecretStr = Field(min_length=1)

    @field_validator("internalName", "externalName", mode="before")
    @classmethod
    def trim_names(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class ModelRenameRequest(BaseModel):
    newName: str = Field(min_length=1, max_length=255)

    @field_validator("newName", mode="before")
    @classmethod
    def trim_name(cls, value: object) -> object:
        return value.strip() if isinstance(value, str) else value


class ModelApiKeyRequest(BaseModel):
    apiKey: SecretStr = Field(min_length=1)


class ChatRequest(BaseModel):
    prompt: str = Field(min_length=1, max_length=20000)
    model: str | None = Field(default=None, min_length=1, max_length=255)
    temperature: float = Field(default=0, ge=0, le=2)
    maxTokens: int = Field(default=500, ge=1)
    timeout: int = Field(default=180, ge=1, le=180)
    responseFormat: dict[str, Any] | None = None

    @field_validator("prompt", mode="before")
    @classmethod
    def normalize_prompt(cls, value: object) -> object:
        if isinstance(value, str):
            if "\x00" in value:
                raise ValueError("Prompt inválido")
            return value.strip()
        return value


class AnswerDocument(BaseModel):
    filename: str | None = None
    doc_id: str | None = None
    text: str = ""


class AnswerRequest(BaseModel):
    question: str = Field(min_length=1, max_length=20000)
    documents: list[AnswerDocument]

    @field_validator("question", mode="before")
    @classmethod
    def normalize_question(cls, value: object) -> object:
        if isinstance(value, str):
            if "\x00" in value:
                raise ValueError("Pregunta inválida")
            return value.strip()
        return value


class TextResponseData(BaseModel):
    content: str


class TextResponse(BaseModel):
    data: TextResponseData


class FallbackRequest(BaseModel):
    fallbackModels: list[str]
    fallbackType: FallbackType = "general"


class FallbackResponse(BaseModel):
    data: list[str]


class FallbackMutationResponse(BaseModel):
    data: dict[str, Any]


class SpendResponseData(BaseModel):
    model: str
    start_date: str
    end_date: str
    request_count: int
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int


class SpendResponse(BaseModel):
    data: SpendResponseData


def _redact_secrets(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: (
                "**********"
                if key.casefold() in _SECRET_FIELDS and item is not None
                else _redact_secrets(item)
            )
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_redact_secrets(item) for item in value]
    return value


def _litellm_error(error: requests.RequestException) -> Response:
    if isinstance(error, requests.HTTPError):
        upstream = error.response
        if upstream is not None and upstream.status_code == 404:
            return error_response(
                404,
                "LITELLM_RESOURCE_NOT_FOUND",
                "Recurso de LiteLLM no encontrado.",
            )
        if upstream is not None and upstream.status_code in (400, 422):
            return error_response(
                422,
                "LITELLM_REQUEST_REJECTED",
                "LiteLLM rechazó la solicitud.",
            )
        return error_response(
            502,
            "LITELLM_REQUEST_FAILED",
            "LiteLLM no pudo completar la solicitud.",
        )
    return error_response(
        503,
        "LITELLM_UNAVAILABLE",
        "El servicio LiteLLM no está disponible.",
    )


def _invalid_gateway_response() -> Response:
    return error_response(
        502,
        "INVALID_LITELLM_RESPONSE",
        "LiteLLM devolvió una respuesta inválida.",
    )


def _model_error(error: ValueError) -> Response:
    if str(error).startswith("Modelo no encontrado:"):
        return error_response(404, "LITELLM_MODEL_NOT_FOUND", "Modelo no encontrado.")
    return error_response(422, "INVALID_LITELLM_CONFIGURATION", str(error))


@router.get(
    "/health",
    response_model=GatewayHealth,
    responses={502: {"model": ErrorResponse}, 503: {"model": ErrorResponse}},
)
def litellm_health() -> GatewayHealth | Response:
    try:
        client_litellm.requests(method="GET", endpoint="/health/liveliness")
    except requests.RequestException as error:
        return _litellm_error(error)
    return GatewayHealth(status="ok")


@router.get("/models", response_model=ModelListResponse, responses=_ERRORS)
def litellm_models_index(
    _connection: AuthenticatedConnection,
) -> ModelListResponse | Response:
    try:
        models = info_models()
    except requests.RequestException as error:
        return _litellm_error(error)
    except TypeError:
        return _invalid_gateway_response()
    return ModelListResponse(data=[_redact_secrets(model) for model in models])


@router.post(
    "/models",
    status_code=status.HTTP_201_CREATED,
    response_model=ModelCreatedResponse,
    responses=_ERRORS,
)
def litellm_models_create(
    payload: ModelCreateRequest,
    _connection: AuthenticatedConnection,
) -> ModelCreatedResponse | Response:
    try:
        add_model(
            payload.internalName,
            payload.externalName,
            payload.apiKey.get_secret_value(),
        )
    except requests.RequestException as error:
        return _litellm_error(error)
    except TypeError:
        return _invalid_gateway_response()
    except ValueError as error:
        return _model_error(error)
    return ModelCreatedResponse(data=ModelCreatedData(modelName=payload.internalName))


@router.patch(
    "/models/{modelId}",
    response_model=ModelResponse,
    responses=_ERRORS,
)
def litellm_models_rename(
    modelId: str,
    payload: ModelRenameRequest,
    _connection: AuthenticatedConnection,
) -> ModelResponse | Response:
    try:
        result = rename_model(modelId, payload.newName)
    except requests.RequestException as error:
        return _litellm_error(error)
    except TypeError:
        return _invalid_gateway_response()
    except ValueError as error:
        return _model_error(error)
    if not isinstance(result, dict):
        return _invalid_gateway_response()
    return ModelResponse(data=_redact_secrets(result))


@router.patch(
    "/models/{modelId}/api-key",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        401: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
        502: {"model": ErrorResponse},
        503: {"model": ErrorResponse},
    },
)
def litellm_models_update_api_key(
    modelId: str,
    payload: ModelApiKeyRequest,
    _connection: AuthenticatedConnection,
) -> Response:
    try:
        update_model_api_key(modelId, payload.apiKey.get_secret_value())
    except requests.RequestException as error:
        return _litellm_error(error)
    except TypeError:
        return _invalid_gateway_response()
    except ValueError as error:
        return _model_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/models/{modelId}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        401: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
        502: {"model": ErrorResponse},
        503: {"model": ErrorResponse},
    },
)
def litellm_models_delete(
    modelId: str,
    _connection: AuthenticatedConnection,
) -> Response:
    try:
        delete_model(modelId)
    except requests.RequestException as error:
        return _litellm_error(error)
    except TypeError:
        return _invalid_gateway_response()
    except ValueError as error:
        return _model_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/chat/completions",
    response_model=TextResponse,
    responses=_ERRORS,
)
def litellm_chat(
    payload: ChatRequest,
    _connection: AuthenticatedConnection,
) -> TextResponse | Response:
    try:
        content = chat_completion(
            Config.from_env(),
            payload.prompt,
            model=payload.model,
            temperature=payload.temperature,
            max_tokens=payload.maxTokens,
            timeout=payload.timeout,
            response_format=payload.responseFormat,
        )
    except requests.RequestException as error:
        return _litellm_error(error)
    except ValueError:
        return _invalid_gateway_response()
    return TextResponse(data=TextResponseData(content=content))


@router.post("/answer", response_model=TextResponse, responses=_ERRORS)
def litellm_answer(
    payload: AnswerRequest,
    _connection: AuthenticatedConnection,
) -> TextResponse | Response:
    try:
        content = generate_answer(
            Config.from_env(),
            payload.question,
            [document.model_dump(exclude_none=True) for document in payload.documents],
        )
    except requests.RequestException as error:
        return _litellm_error(error)
    except ValueError:
        return _invalid_gateway_response()
    return TextResponse(data=TextResponseData(content=content))


@router.get(
    "/models/{model}/fallbacks",
    response_model=FallbackResponse,
    responses=_ERRORS,
)
def litellm_fallbacks_get(
    model: str,
    _connection: AuthenticatedConnection,
    fallbackType: Annotated[FallbackType, Query()] = "general",
) -> FallbackResponse | Response:
    try:
        fallbacks = get_fallbacks(model, fallback_type=fallbackType)
    except requests.RequestException as error:
        return _litellm_error(error)
    except TypeError:
        return _invalid_gateway_response()
    return FallbackResponse(data=fallbacks)


@router.put(
    "/models/{model}/fallbacks",
    response_model=FallbackMutationResponse,
    responses=_ERRORS,
)
def litellm_fallbacks_set(
    model: str,
    payload: FallbackRequest,
    _connection: AuthenticatedConnection,
) -> FallbackMutationResponse | Response:
    try:
        result = set_fallbacks(
            model,
            payload.fallbackModels,
            fallback_type=payload.fallbackType,
        )
    except requests.RequestException as error:
        return _litellm_error(error)
    except TypeError:
        return _invalid_gateway_response()
    except ValueError as error:
        return _model_error(error)
    if not isinstance(result, dict):
        return _invalid_gateway_response()
    return FallbackMutationResponse(data=_redact_secrets(result))


@router.delete(
    "/models/{model}/fallbacks",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        401: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
        502: {"model": ErrorResponse},
        503: {"model": ErrorResponse},
    },
)
def litellm_fallbacks_delete(
    model: str,
    _connection: AuthenticatedConnection,
    fallbackType: Annotated[FallbackType, Query()] = "general",
) -> Response:
    try:
        delete_fallbacks(model, fallback_type=fallbackType)
    except requests.RequestException as error:
        return _litellm_error(error)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/models/{model}/spend",
    response_model=SpendResponse,
    responses=_ERRORS,
)
def litellm_model_spend(
    model: str,
    _connection: AuthenticatedConnection,
    startDate: Annotated[date, Query(description="Fecha inicial del período, incluida.")],
    endDate: Annotated[
        date,
        Query(description="Fecha final exclusiva. Usa mañana para incluir todo el día de hoy."),
    ],
) -> SpendResponse | Response:
    if startDate >= endDate:
        return error_response(422, "INVALID_DATE_RANGE", "startDate debe ser anterior a endDate.")

    try:
        usage = get_model_token_usage(
            model,
            startDate.isoformat(),
            endDate.isoformat(),
        )
        result = SpendResponse(data=SpendResponseData(**usage))
    except requests.RequestException as error:
        return _litellm_error(error)
    except (TypeError, ValueError):
        return _invalid_gateway_response()
    return result
