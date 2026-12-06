"""Prompt de generación y llamada al LLM con caché."""

from __future__ import annotations

import time
from typing import Any

from backend.core.config import Config
from backend.experiments.rag_quality.cache import DiskCache
from backend.integrations.llm import chat_completion

MAX_TOKENS = 2000  # límite de tokens de la respuesta del modelo
TIMEOUT_SECONDS = 360  # espera máxima por llamada al AI gateway
PROMPT_MODES = ("strict", "open")

_RULES = {
    # strict: mide fundamentación pura. Sin conocimiento externo.
    "strict": (
        "Responde en el idioma de la pregunta usando EXCLUSIVAMENTE el contexto documental; "
        "no uses conocimiento externo. Si el contexto no contiene lo necesario, responde: "
        "El corpus no contiene información sobre el tema consultado. "
        "Si los documentos se contradicen, señala la contradicción explícitamente. "
        "Si la pregunta es ambigua, indica las interpretaciones posibles. "
        "No agregues una lista de referencias."
    ),
    # open: el prompt original (permite conocimiento general).
    "open": (
        "Responde en el idioma de la pregunta. Puedes usar conocimiento general, pero "
        "prioriza el contexto documental y no inventes hechos atribuidos a él. "
        "Si el contexto no alcanza, dilo claramente, sigue como ejemplo: "
        "El corpus no contiene información sobre el tema consultado. "
        "No agregues una lista de referencias."
    ),
}


def build_prompt(
    question: str, hits: list[dict[str, Any]], mode: str
) -> tuple[str, list[str]]:
    contexts = [
        f"[{index}] {hit['title']}\n{hit['chunk_text']}" for index, hit in enumerate(hits, 1)
    ]
    context = "\n\n".join(contexts) or "(No se encontraron chunks relevantes.)"
    prompt = (
        f"{_RULES[mode]}\n\n"
        "Conversación previa:\n(Es el primer mensaje.)\n\n"
        f"Pregunta: {question}\n\nContexto documental:\n{context}"
    )
    return prompt, contexts


def generate(config: Config, prompt: str, cache: DiskCache) -> dict[str, Any]:
    """Devuelve {text, seconds, cache_hit}. `seconds` es la latencia real de la llamada original."""
    key = cache.key(config.model_llm, 0, MAX_TOKENS, prompt)
    cached = cache.get("generation", key)
    if cached is not None:
        return {**cached, "cache_hit": True}
    started = time.perf_counter()
    answer = chat_completion(
        config, prompt, temperature=0, max_tokens=MAX_TOKENS, timeout=TIMEOUT_SECONDS
    )
    value = {"text": answer, "seconds": time.perf_counter() - started}
    cache.set("generation", key, value)
    return {**value, "cache_hit": False}
