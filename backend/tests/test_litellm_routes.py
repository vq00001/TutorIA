from unittest.mock import Mock

import pytest
from fastapi.testclient import TestClient

from backend.api import app as http_api
from backend.api.routes import dependencies, litellm

TOKEN = "a" * 43
HEADERS = {"Authorization": f"Bearer {TOKEN}"}


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setitem(
        http_api.app.dependency_overrides,
        dependencies.authenticated_connection,
        lambda: None,
    )
    return TestClient(http_api.app)


def test_litellm_routes_are_registered_in_openapi(client):
    paths = client.get("/openapi.json").json()["paths"]

    expected = {
        "/api/v1/litellm/health": {"get"},
        "/api/v1/litellm/models": {"get", "post"},
        "/api/v1/litellm/models/{modelId}": {"patch", "delete"},
        "/api/v1/litellm/models/{modelId}/api-key": {"patch"},
        "/api/v1/litellm/chat/completions": {"post"},
        "/api/v1/litellm/answer": {"post"},
        "/api/v1/litellm/models/{model}/fallbacks": {"get", "put", "delete"},
        "/api/v1/litellm/models/{model}/spend": {"get"},
    }

    for path, methods in expected.items():
        assert methods <= paths[path].keys()


def test_litellm_management_requires_session(monkeypatch):
    transaction = Mock()
    monkeypatch.setattr(dependencies, "transaction", transaction)

    response = TestClient(http_api.app).get("/api/v1/litellm/models")

    assert response.status_code == 401
    transaction.assert_not_called()


def test_models_list_redacts_api_keys(client, monkeypatch):
    monkeypatch.setattr(
        litellm,
        "info_models",
        lambda: [{"model_name": "demo", "litellm_params": {"api_key": "test-provider-key"}}],
    )

    response = client.get("/api/v1/litellm/models", headers=HEADERS)

    assert response.status_code == 200
    assert response.json()["data"][0]["litellm_params"]["api_key"] == "**********"
    assert "test-provider-key" not in response.text


def test_add_model_passes_secret_key_without_returning_it(client, monkeypatch):
    add_model = Mock()
    monkeypatch.setattr(litellm, "add_model", add_model)

    response = client.post(
        "/api/v1/litellm/models",
        headers=HEADERS,
        json={
            "internalName": "demo",
            "externalName": "openai/gpt-4o-mini",
            "apiKey": "test-provider-key",
        },
    )

    assert response.status_code == 201
    assert response.json() == {"data": {"modelName": "demo"}}
    assert "test-provider-key" not in response.text
    add_model.assert_called_once_with("demo", "openai/gpt-4o-mini", "test-provider-key")


def test_spend_route_passes_model_and_dates(client, monkeypatch):
    get_usage = Mock(
        return_value={
            "model": "local-llama",
            "start_date": "2026-11-26",
            "end_date": "2026-12-04",
            "request_count": 1,
            "prompt_tokens": 20,
            "completion_tokens": 500,
            "total_tokens": 520,
        }
    )
    monkeypatch.setattr(litellm, "get_model_token_usage", get_usage)

    response = client.get(
        "/api/v1/litellm/models/local-llama/spend?startDate=2026-11-26&endDate=2026-12-04",
        headers=HEADERS,
    )

    assert response.status_code == 200
    assert response.json()["data"]["total_tokens"] == 520
    get_usage.assert_called_once_with("local-llama", "2026-11-26", "2026-12-04")
