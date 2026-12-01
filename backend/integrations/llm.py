"""Generación de respuestas fundamentadas en documentos recuperados."""

from __future__ import annotations

import re
from typing import Any

import requests

from ..core.config import Config


def chat_completion(
    config: Config,
    prompt: str,
    *,
    model: str | None = None,
    temperature: float = 0,
    max_tokens: int = 500,
    timeout: int = 180,
    response_format: dict[str, str] | None = None,
) -> str:
    headers = {"Content-Type": "application/json"}
    if config.gateway_api_key:
        headers["Authorization"] = f"Bearer {config.gateway_api_key}"

    response = requests.post(
        f"{config.gateway_url}/v1/chat/completions",
        headers=headers,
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



# TODO: Es necesario registrar el modelo al usuario, con tal de saber que modelo son de que usuario
def add_model(config: Config, model_internal_name: str, model_external_name: str, api_key: str) -> None:
    """Agrega un modelo a la lista de modelos disponibles en LiteLLM."""
    headers = {"Content-Type": "application/json"}
    if config.gateway_api_key:
        headers["Authorization"] = f"Bearer {config.gateway_api_key}"

    response = requests.post(
        f"{config.gateway_url}/model/new",
        headers=headers,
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
    headers = {"Content-Type": "application/json"}
    if config.gateway_api_key:
        headers["Authorization"] = f"Bearer {config.gateway_api_key}"

    response = requests.get(
        f"{config.gateway_url}/model/info",
        headers=headers,
        timeout=30,
    )
    response.raise_for_status()

    data = response.json().get("data", [])

    if not isinstance(data, list):
        raise ValueError(f"El AI gateway retornó una respuesta inválida: {response.json()}")

    return data


# TODO: Es necesario validar que el modelo a eliminar sea uno que haya sido agregado por el usuario y no un modelo predeterminado del sistema o de otro usuario
def delete_model(config: Config, model_id: str) -> None:
    """Elimina un modelo de la lista de modelos disponibles en LiteLLM."""
    headers = {"Content-Type": "application/json"}
    if config.gateway_api_key:
        headers["Authorization"] = f"Bearer {config.gateway_api_key}"

    response = requests.post(
        f"{config.gateway_url}/model/delete",
        headers=headers,
        json={"id": model_id},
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
