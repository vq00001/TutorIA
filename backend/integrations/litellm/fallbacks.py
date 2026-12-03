from typing import Any

import requests

from .client import client as client_litellm
from .models import info_models


# TODO: Es necesario validar que los modelos de respaldo sean modelos que hayan sido agregados por el usuario, ademas, que no se generen dependencias circulares entre modelos
def set_fallbacks(
    model: str,
    fallback_models: list[str],
    fallback_type: str = "general",
) -> dict[str, Any]:
    """
    Establece modelos de respaldo para un modelo específico en LiteLLM.
    Deben de ir en orden de prioridad, el primero es el de mayor prioridad y el último el de menor prioridad.

    Los tipos de fallback pueden ser:
    - "general": Standard fallbacks for any error
    - "context_window": Fallbacks for context window exceeded errors
    - "content_policy": Fallbacks for content policy violations
    """
    for fallback_model in fallback_models:
        if fallback_model == model:
            raise ValueError(f"El modelo '{model}' no puede ser su propio modelo de respaldo")

        if not any(model.get("model_name") == fallback_model for model in info_models()):
            raise ValueError(f"El modelo de respaldo '{fallback_model}' no existe en LiteLLM")

    response = client_litellm.requests(
        method="POST",
        endpoint="/fallback",
        json={
            "model": model,
            "fallback_models": fallback_models,
            "fallback_type": fallback_type,
        },
    )

    return response.json()


def get_fallbacks(model: str, fallback_type: str = "general") -> list[str]:
    """Obtiene los modelos de respaldo para un modelo específico en LiteLLM."""
    try:
        response = client_litellm.requests(
            method="GET",
            endpoint=f"/fallback/{model}",
            params={"fallback_type": fallback_type},
        )
    except requests.HTTPError as error:
        error_response = error.response
        if error_response is None or error_response.status_code != 404:
            raise

        try:
            error_body = error_response.json()
        except ValueError:
            raise error

        detail = error_body.get("detail") if isinstance(error_body, dict) else None
        error_message = detail.get("error") if isinstance(detail, dict) else None
        if error_message == f"No {fallback_type} fallbacks configured for model '{model}'":
            return []

        raise

    fallback_models = response.json().get("fallback_models", [])

    if not isinstance(fallback_models, list):
        raise TypeError(f"El AI gateway retornó una respuesta inválida: {response.json()}")

    return fallback_models


def delete_fallbacks(model: str, fallback_type: str = "general") -> None:
    """Elimina los modelos de respaldo para un modelo específico en LiteLLM."""

    client_litellm.requests(
        method="DELETE",
        endpoint=f"/fallback/{model}",
        params={"fallback_type": fallback_type},
    )
