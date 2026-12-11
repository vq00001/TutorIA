"""Generación de respuestas fundamentadas en documentos recuperados."""

from __future__ import annotations

import logging
import re
from typing import Any

import requests

from ..core.ai_trace import record_model_call
from ..core.config import Config
from .personal_completion import personal_completion

logger = logging.getLogger(__name__)


def chat_completion(
    config: Config,
    prompt: str,
    *,
    model: str | None = None,
    temperature: float = 0,
    max_tokens: int = 500,
    timeout: int = 180,
    response_format: dict[str, str] | None = None,
    truncated_notice: str | None = None,
) -> str:
    """Pide una respuesta al gateway.

    Una respuesta cortada por max_tokens lanza ValueError, salvo que se pase
    truncated_notice: entonces se devuelve el texto con ese aviso al final, para que
    el corte quede señalado sin perder la respuesta.
    """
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
        except (requests.RequestException, ValueError, KeyError) as exc:
            # Do not log the exception text, response body, headers or credentials.
            status = exc.response.status_code if isinstance(exc, requests.HTTPError) and exc.response is not None else None
            code = None
            if status is not None:
                try:
                    error = exc.response.json().get("error", {})
                    candidate = error.get("code") if isinstance(error, dict) else None
                    if isinstance(candidate, str) and candidate in {
                        "model_not_found", "insufficient_quota", "invalid_api_key",
                        "rate_limit_exceeded", "unsupported_parameter", "invalid_request_error",
                    }:
                        code = candidate
                except (ValueError, AttributeError):
                    pass
            logger.warning(
                "AI fallback: model=%s exception=%s http_status=%s provider_code=%s",
                requested, type(exc).__name__, status, code,
            )
            # Never forward the personal credential to the local gateway.
            selected = "chat-principal"
            reason = f"provider_http_{status}" if status is not None else "provider_failed"
            if code is not None:
                reason = code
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
    truncated = body["choices"][0].get("finish_reason") == "length"
    if truncated and truncated_notice is None:
        raise ValueError("La respuesta del AI gateway quedó incompleta por límite de tokens.")
    # Un razonamiento sin cerrar (respuesta cortada) también se descarta.
    answer = re.sub(r"<think>.*?(?:</think>|$)", "", content, flags=re.DOTALL).strip()
    if not answer:
        if truncated:
            raise ValueError("La respuesta del AI gateway quedó incompleta por límite de tokens.")
        raise ValueError("Respuesta vacía del gateway")
    if truncated:
        answer = f"{answer}…\n\n{truncated_notice}"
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
    if reason and not config.provider_api_key:
        logger.warning("AI fallback: model=%s reason=%s", requested, reason)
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
