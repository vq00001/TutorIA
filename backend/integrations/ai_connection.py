"""Comprueba credenciales personales sin generar texto ni activar fallbacks externos."""

import requests

from ..core.config import Config
from .llm import chat_completion


def test_provider_connection(config: Config, provider: str, api_key: str | None) -> None:
    if provider == "local":
        chat_completion(config, "Responde solo: OK", model="chat-principal",
                        max_tokens=64, timeout=30)
        return

    if not api_key:
        raise ValueError("Falta la API key")

    # Consultar el modelo directamente evita que un fallback o una clave global
    # del gateway haga pasar una prueba de credenciales incorrecta.
    if provider == "openai":
        url = "https://api.openai.com/v1/models/gpt-4o-mini"
        headers = {"Authorization": f"Bearer {api_key}"}
    elif provider == "gemini":
        url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash"
        headers = {"x-goog-api-key": api_key}
    elif provider == "anthropic":
        url = "https://api.anthropic.com/v1/models/claude-sonnet-4-5"
        headers = {"x-api-key": api_key, "anthropic-version": "2023-06-01"}
    else:
        raise ValueError("Proveedor no admitido")

    response = requests.get(url, headers=headers, timeout=15, allow_redirects=False)
    response.raise_for_status()
    if response.status_code != 200:
        raise ValueError("Respuesta inesperada del proveedor")
