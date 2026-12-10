"""Personal provider calls: fixed endpoints and request-local credentials."""

import requests

_MODELS = {
    "chat-openai": ("https://api.openai.com/v1/chat/completions", "gpt-4o-mini"),
    "chat-gemini": (
        "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        "gemini-2.0-flash",
    ),
    "chat-anthropic": ("https://api.anthropic.com/v1/messages", "claude-sonnet-4-5"),
}


class PersonalAnswer(str):
    """String-compatible answer carrying the model reported by the provider."""

    def __new__(cls, content, model):
        result = super().__new__(cls, content)
        result.model = model
        return result


def personal_completion(model, api_key, prompt, *, temperature, max_tokens, timeout, response_format):
    url, upstream_model = _MODELS[model]
    headers = {"Authorization": f"Bearer {api_key}"}
    payload = {
        "model": upstream_model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    if model == "chat-anthropic":
        headers = {"x-api-key": api_key, "anthropic-version": "2023-06-01"}
        if response_format:
            payload["messages"][0]["content"] += "\nDevuelve únicamente un objeto JSON válido."
    elif response_format:
        payload["response_format"] = response_format
    response = requests.post(
        url, headers=headers, json=payload, timeout=timeout, allow_redirects=False
    )
    response.raise_for_status()
    if response.status_code != 200:
        raise ValueError("Respuesta inesperada del proveedor")
    body = response.json()
    try:
        if model == "chat-anthropic":
            if body.get("stop_reason") == "max_tokens":
                raise ValueError("Respuesta incompleta")
            content = "".join(
                block["text"] for block in body["content"] if block["type"] == "text"
            )
        else:
            choice = body["choices"][0]
            if choice.get("finish_reason") == "length":
                raise ValueError("Respuesta incompleta")
            content = choice["message"]["content"]
    except (KeyError, IndexError, TypeError) as exc:
        raise ValueError("Respuesta inválida del proveedor") from exc
    if not isinstance(content, str) or not content.strip():
        raise ValueError("Respuesta vacía del proveedor")
    actual = body.get("model")
    return PersonalAnswer(content, actual if isinstance(actual, str) and actual else upstream_model)
