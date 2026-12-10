"""Generación de respuestas fundamentadas en documentos recuperados."""

from __future__ import annotations

import re
from typing import Any

import requests

from ..core.config import Config
from ..core.ai_trace import record_model_call
from .personal_completion import personal_completion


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
    selected = model or config.model_llm
    requested = config.requested_model or selected
    reason = config.fallback_reason
    if config.provider_api_key:
        if selected != config.model_llm:
            raise ValueError("Modelo incompatible con la credencial seleccionada")
        try:
            content = personal_completion(
                selected, config.provider_api_key, prompt, temperature=temperature,
                max_tokens=max_tokens, timeout=timeout, response_format=response_format,
            )
            answer = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
            if not answer:
                raise ValueError("Respuesta vacía del proveedor")
            record_model_call(requested, getattr(content, "model", selected), reason)
            return answer
        except (requests.RequestException, ValueError, KeyError):
            # Never forward the personal credential to the local gateway.
            selected = "chat-principal"
            reason = "provider_failed"
    headers = {"Content-Type": "application/json"}
    if config.gateway_api_key:
        headers["Authorization"] = f"Bearer {config.gateway_api_key}"

    response = requests.post(
        f"{config.gateway_url}/v1/chat/completions",
        headers=headers,
        json={
            "model": selected,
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
        raise ValueError("El AI gateway retornó una respuesta inválida")
    if body["choices"][0].get("finish_reason") == "length":
        raise ValueError("La respuesta del AI gateway quedó incompleta por límite de tokens.")
    answer = re.sub(r"<think>.*?</think>", "", content, flags=re.DOTALL).strip()
    if not answer:
        raise ValueError("Respuesta vacía del gateway")
    actual = body.get("model")
    if not isinstance(actual, str) or not actual:
        actual = selected
    headers = getattr(response, "headers", {})
    fallback_count = headers.get("x-litellm-attempted-fallbacks", "0")
    if selected != "chat-principal" and (
        "qwen" in actual.lower() or "ollama" in actual.lower()
        or str(fallback_count).isdigit() and int(fallback_count) > 0
    ):
        reason = reason or "gateway_fallback"
        if actual == selected:
            actual = "chat-principal"
    record_model_call(requested, actual, reason)
    return answer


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
