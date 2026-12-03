from typing import Any

from .client import client as client_litellm


def _parse_logs_page(body: Any) -> tuple[list[dict[str, Any]], int]:
    if not isinstance(body, dict):
        raise TypeError(f"El AI gateway retornó una respuesta inválida: {body}")

    data = body.get("data")
    total_pages = body.get("total_pages")
    if not isinstance(data, list) or not all(isinstance(item, dict) for item in data):
        raise TypeError(f"El AI gateway retornó una lista de registros inválida: {body}")
    if not isinstance(total_pages, int) or isinstance(total_pages, bool) or total_pages < 0:
        raise TypeError(f"El AI gateway retornó un total de páginas inválido: {body}")
    if body.get("total_is_capped") is True:
        raise ValueError("LiteLLM limitó los registros; no se puede calcular el consumo total.")

    return data, total_pages


def _token_count(log: dict[str, Any], field: str) -> int:
    value = log.get(field)
    if not isinstance(value, int) or isinstance(value, bool) or value < 0:
        raise TypeError(f"El registro de LiteLLM tiene un valor inválido para {field}: {value!r}")
    return value


def get_model_token_usage(
    model: str,
    start_date: str,
    end_date: str,
    params: dict[str, Any] | None = None,
) -> dict[str, int | str]:
    """
    Resume el consumo de tokens de un grupo de modelos en un período.

    Args:
        model: Alias del modelo registrado en LiteLLM.
        start_date: Fecha inicial obligatoria (YYYY-MM-DD).
        end_date: Fecha final exclusiva obligatoria (YYYY-MM-DD).
        params: Filtros adicionales, por ejemplo page_size.

    Returns:
        Cantidades de solicitudes y tokens de entrada, salida y totales.
    """
    query_params = {
        **(params or {}),
        "start_date": start_date,
        "end_date": end_date,
        "model_group": model,
        "page": 1,
    }

    response = client_litellm.requests(
        method="GET",
        endpoint="/spend/logs/v2",
        params=query_params,
    )
    first_page = response.json()
    logs, total_pages = _parse_logs_page(first_page)

    for page in range(2, total_pages + 1):
        page_response = client_litellm.requests(
            method="GET",
            endpoint="/spend/logs/v2",
            params={**query_params, "page": page},
        )
        page_logs, _ = _parse_logs_page(page_response.json())
        logs.extend(page_logs)

    return {
        "model": model,
        "start_date": start_date,
        "end_date": end_date,
        "request_count": len(logs),
        "prompt_tokens": sum(_token_count(log, "prompt_tokens") for log in logs),
        "completion_tokens": sum(_token_count(log, "completion_tokens") for log in logs),
        "total_tokens": sum(_token_count(log, "total_tokens") for log in logs),
    }
