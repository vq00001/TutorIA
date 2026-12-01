"""Generación de respuestas fundamentadas en documentos recuperados."""

from __future__ import annotations

import re
from typing import Any

import requests

from ..core.config import Config

def _get_headers(config: Config) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if config.gateway_api_key:
        headers["Authorization"] = f"Bearer {config.gateway_api_key}"
    return headers


def _get_model_by_id(
    config: Config,
    model_id: str,
) -> dict[str, Any]:
    models = info_models(config)

    target = next(
        (
            model for model in models
            if model.get("model_info", {}).get("id") == model_id
        ),
        None,
    )

    if target is None:
        raise ValueError(f"Modelo no encontrado: {model_id}")

    return target


def _get_model_by_name(
    config: Config,
    model_name: str,
) -> dict[str, Any]:
    models = info_models(config)

    target = next(
        (
            model for model in models
            if model.get("model_name") == model_name
        ),
        None,
    )

    if target is None:
        raise ValueError(f"Modelo no encontrado: {model_name}")

    return target


def _ensure_dynamic_model(
    config: Config,
    model_id: str,
) -> dict[str, Any]:
    model = _get_model_by_id(config, model_id)

    if not model.get("model_info", {}).get("db_model", False):
        raise ValueError(
            "No se pueden modificar modelos estáticos definidos en YAML"
        )

    return model

# ----------------------------------------------------------------------------
# Funciones para hablar con el modelo
# ----------------------------------------------------------------------------
def chat_completion(
    config: Config,
    prompt: str,
    *,
    model: str | None = None,
    temperature: float = 0,
    max_tokens: int = 500,
    timeout: int = 180,
    response_format: dict[str, Any] | None = None,
) -> str:
    response = requests.post(
        f"{config.gateway_url}/v1/chat/completions",
        headers=_get_headers(config),
        json={
            "model": model or config.model_llm,
            "messages": [{"role": "user", "content": prompt}],
            "stream": False,
            "temperature": temperature,
            "max_tokens": max_tokens,
            **({"response_format": response_format} if response_format else {}),
        },
        timeout=timeout,
    )
    response.raise_for_status()
    body: Any = response.json()
    try:
        content = body["choices"][0]["message"]["content"]
    except (KeyError, IndexError, TypeError):
        content = None
    if not isinstance(content, str) or not content.strip():
        raise ValueError(f"El AI gateway retornó una respuesta inválida: {body}")
    return re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()


def generate_answer(config: Config, question: str, documents: list[dict[str, Any]]) -> str:
    """Responde usando exclusivamente los documentos recuperados como contexto."""
    if not question.strip():
        raise ValueError("La pregunta no puede estar vacía")
    if not documents:
        return "No encontré documentos relevantes para responder la consulta."
    context = "\n\n".join(
        f"[{index}] {document.get('filename', document.get('doc_id', 'documento'))}\n"
        f"{document.get('text', '')}"
        for index, document in enumerate(documents, 1)
    )
    prompt = (
        "Responde la pregunta usando únicamente el contexto. Si el contexto no alcanza, "
        "indícalo claramente. Cita las fuentes como [1], [2].\n\n"
        f"Pregunta: {question}\n\nContexto:\n{context}"
    )
    return chat_completion(config, prompt, temperature=0, max_tokens=500, timeout=180)


# ----------------------------------------------------------------------------
# Funciones para administrar modelos en LiteLLM
# ----------------------------------------------------------------------------

# TODO: Es necesario registrar el modelo al usuario, con tal de saber que modelo son de que usuario
def add_model(config: Config, model_internal_name: str, model_external_name: str, api_key: str) -> None:
    """Agrega un modelo a la lista de modelos disponibles en LiteLLM."""
    try:
        _get_model_by_name(config, model_internal_name)
        raise ValueError(f"Ya existe un modelo con el nombre interno '{model_internal_name}'")
    except ValueError:
        pass  # El modelo no existe, podemos agregarlo

    response = requests.post(
        f"{config.gateway_url}/model/new",
        headers=_get_headers(config),
        json={
            "model_name": model_internal_name,
            "litellm_params": {
                "model": model_external_name,
                "api_key": api_key,
            }
        },
        timeout=30,
    )
    response.raise_for_status()


# TODO: Es necesario filtrar esto para solo mostrarle al usuario solo los modelos que el haya agregado
def info_models(config: Config) -> list[dict[str, Any]]:
    """Obtiene la lista de modelos disponibles en LiteLLM y sus configuraciones."""
    response = requests.get(
        f"{config.gateway_url}/model/info",
        headers=_get_headers(config),
        timeout=30,
    )
    response.raise_for_status()

    data = response.json().get("data", [])

    if not isinstance(data, list):
        raise ValueError(f"El AI gateway retornó una respuesta inválida: {response.json()}")

    return data


def _update_model(config: Config, model_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Actualiza el nombre de un modelo en la lista de modelos disponibles en LiteLLM."""
    _ensure_dynamic_model(config, model_id)
    response = requests.patch(
        f"{config.gateway_url}/model/{model_id}/update",
        headers=_get_headers(config),
        json=body,
        timeout=30,
    )
    response.raise_for_status()

    return response.json()


def rename_model(config: Config, model_id: str, new_name: str) -> dict[str, Any]:
    """Renombra un modelo en la lista de modelos disponibles en LiteLLM."""
    return _update_model(config, model_id, {"model_name": new_name})


def update_model_api_key(
    config: Config,
    model_id: str,
    new_api_key: str,
) -> dict[str, Any]:
    """Actualiza la API key de un modelo en la lista de modelos disponibles en LiteLLM."""
    return _update_model(config, model_id, {"litellm_params": {"api_key": new_api_key}})


# TODO: Es necesario validar que el modelo a eliminar sea uno que haya sido agregado por el usuario y no un modelo predeterminado del sistema o de otro usuario
def delete_model(config: Config, model_id: str) -> None:
    """Elimina un modelo de la lista de modelos disponibles en LiteLLM."""
    _ensure_dynamic_model(config, model_id)
    response = requests.post(
        f"{config.gateway_url}/model/delete",
        headers=_get_headers(config),
        json={"id": model_id},
        timeout=30,
    )
    response.raise_for_status()

# ----------------------------------------------------------------------------
# Funciones para administrar modelos de respaldo (fallbacks) en LiteLLM
# ----------------------------------------------------------------------------
# TODO: Es necesario validar que los modelos de respaldo sean modelos que hayan sido agregados por el usuario, ademas, que no se generen dependencias circulares entre modelos
def set_fallbacks(
    config: Config,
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

        try:
            _get_model_by_name(config, fallback_model)
        except ValueError:
            raise ValueError(f"El modelo de respaldo '{fallback_model}' no existe en LiteLLM")

    response = requests.post(
        f"{config.gateway_url}/fallback",
        headers=_get_headers(config),
        json={
            "model": model,
            "fallback_models": fallback_models,
            "fallback_type": fallback_type,
        },
        timeout=30,
    )

    response.raise_for_status()
    return response.json()


def get_fallbacks(config: Config, model: str, fallback_type: str = "general") -> list[str]:
    """Obtiene los modelos de respaldo para un modelo específico en LiteLLM."""
    response = requests.get(
        f"{config.gateway_url}/fallback/{model}",
        headers=_get_headers(config),
        params={"fallback_type": fallback_type},
        timeout=30,
    )

    response.raise_for_status()
    fallback_models = response.json().get("fallback_models", [])

    if not isinstance(fallback_models, list):
        raise ValueError(f"El AI gateway retornó una respuesta inválida: {response.json()}")

    return fallback_models


def delete_fallbacks(config: Config, model: str, fallback_type: str = "general") -> None:
    """Elimina los modelos de respaldo para un modelo específico en LiteLLM."""
    response = requests.delete(
        f"{config.gateway_url}/fallback/{model}",
        headers=_get_headers(config),
        params={"fallback_type": fallback_type},
        timeout=30,
    )

    response.raise_for_status()


if __name__ == "__main__":
    option = input("Seleccione una opción:\n1. Agregar modelo\n2. Listar modelos\n3. Eliminar modelo\nIngrese el número de la opción: ")
    if option not in {"1", "2", "3"}:
        print("Opción inválida. Por favor, ingrese 1, 2 o 3.")
        exit(1)

    config = Config.from_env()

    match option:
        case "1":
            internal_name = input("Ingrese el nombre interno del modelo: ")
            external_name = input("Ingrese el nombre externo del modelo: ")
            api_key = input("Ingrese la API key del modelo: ")
            add_model(config, internal_name, external_name, api_key)
            print(f"Modelo '{internal_name}' agregado exitosamente.")
        case "2":
            models = info_models(config)
            if not models:
                print("No hay modelos disponibles.")
            else:
                print("Modelos disponibles:", "-" * 40, sep="\n")
                for model in models:
                    print("\tNombre:", model["model_name"])
                    print("\tProveedor:", model["model_info"].get("litellm_provider"))
                    print("\tModelo externo:", model["litellm_params"].get("model"))
                    print("\tID:", model["model_info"].get("id"))
                    print("\tDinámico:", model["model_info"].get("db_model"))
                    print("-" * 40)
        case "3":
            model_id = input("Ingrese el ID del modelo a eliminar: ")
            delete_model(config, model_id)
            print(f"Modelo con ID '{model_id}' eliminado exitosamente.")
