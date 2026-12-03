from typing import Any

from .client import client as client_litellm


def _ensure_dynamic_model(
    model_id: str,
) -> dict[str, Any]:
    model = _get_model_by_id(model_id)

    if not model.get("model_info", {}).get("db_model", False):
        raise ValueError("No se pueden modificar modelos estáticos definidos en YAML")

    return model


def _get_model_by_id(
    model_id: str,
) -> dict[str, Any]:
    models = info_models()

    target = next(
        (model for model in models if model.get("model_info", {}).get("id") == model_id),
        None,
    )

    if target is None:
        raise ValueError(f"Modelo no encontrado: {model_id}")

    return target


# TODO: Es necesario registrar el modelo al usuario, con tal de saber que modelo son de que usuario
def add_model(model_internal_name: str, model_external_name: str, api_key: str) -> None:
    """Agrega un modelo a la lista de modelos disponibles en LiteLLM."""
    if any(model.get("model_name") == model_internal_name for model in info_models()):
        raise ValueError(f"Ya existe un modelo con el nombre interno '{model_internal_name}'")

    client_litellm.requests(
        method="POST",
        endpoint="/model/new",
        json={
            "model_name": model_internal_name,
            "litellm_params": {
                "model": model_external_name,
                "api_key": api_key,
            },
        },
    )


# TODO: Es necesario filtrar esto para solo mostrarle al usuario solo los modelos que el haya agregado
def info_models() -> list[dict[str, Any]]:
    """Obtiene la lista de modelos disponibles en LiteLLM y sus configuraciones."""
    response = client_litellm.requests(
        method="GET",
        endpoint="/model/info",
    )

    data = response.json().get("data", [])

    if not isinstance(data, list):
        raise ValueError(f"El AI gateway retornó una respuesta inválida: {response.json()}")

    return data


def _update_model(model_id: str, body: dict[str, Any]) -> dict[str, Any]:
    """Actualiza el nombre de un modelo en la lista de modelos disponibles en LiteLLM."""
    _ensure_dynamic_model(model_id)

    response = client_litellm.requests(
        method="PATCH",
        endpoint=f"/model/{model_id}/update",
        json=body,
    )

    return response.json()


def rename_model(model_id: str, new_name: str) -> dict[str, Any]:
    """Renombra un modelo en la lista de modelos disponibles en LiteLLM."""
    return _update_model(model_id, {"model_name": new_name})


def update_model_api_key(
    model_id: str,
    new_api_key: str,
) -> dict[str, Any]:
    """Actualiza la API key de un modelo en la lista de modelos disponibles en LiteLLM."""
    return _update_model(model_id, {"litellm_params": {"api_key": new_api_key}})


# TODO: Es necesario validar que el modelo a eliminar sea uno que haya sido agregado por el usuario y no un modelo predeterminado del sistema o de otro usuario
def delete_model(model_id: str) -> None:
    """Elimina un modelo de la lista de modelos disponibles en LiteLLM."""
    _ensure_dynamic_model(model_id)

    client_litellm.requests(
        method="POST",
        endpoint="/model/delete",
        json={"id": model_id},
    )
