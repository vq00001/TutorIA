from unittest.mock import Mock

import pytest
import requests
from fastapi.testclient import TestClient

from backend.api.app import app
from backend.api.routes import ai_settings, dependencies
from backend.db.user_ai_settings import AICredentials, AISettings

PATH = "/api/v1/users/me/ai-settings"


@pytest.fixture
def client(monkeypatch):
    conn = Mock()
    monkeypatch.setitem(app.dependency_overrides, dependencies.authenticated_connection, lambda: conn)
    monkeypatch.setattr(ai_settings, "get_current_ai_settings", Mock(return_value=AISettings()))
    monkeypatch.setattr(ai_settings, "save_current_ai_settings", Mock(
        return_value=AISettings("openai", "chat-openai", True)
    ))
    monkeypatch.setattr(ai_settings, "test_provider_connection", Mock())
    return TestClient(app)


def test_requires_authentication():
    client = TestClient(app)
    for method, path in (("GET", PATH), ("PUT", PATH), ("POST", PATH + "/test")):
        assert client.request(method, path, json={"provider": "local"}).status_code == 401


def test_read_default(client):
    response = client.get(PATH)
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json()["data"] == {
        "provider": "local", "model": "chat-principal", "hasApiKey": False, "updatedAt": None
    }


def test_save_only_exposes_metadata(client):
    response = client.put(PATH, json={"provider": "openai", "apiKey": "fake-secret"})
    assert response.status_code == 200
    assert response.json()["data"]["hasApiKey"]
    assert "fake-secret" not in response.text
    assert ai_settings.save_current_ai_settings.call_args.kwargs == {
        "provider": "openai", "api_key": "fake-secret"
    }


def test_validate_and_reuse_saved_key(client, monkeypatch):
    assert client.put(PATH, json={"provider": "gemini"}).status_code == 422
    assert client.put(PATH, json={"provider": "local", "apiKey": "secret"}).status_code == 422
    assert client.put(PATH, json={"provider": "unknown"}).status_code == 422
    stored = AISettings("openai", "chat-openai", True)
    ai_settings.get_current_ai_settings.return_value = stored
    monkeypatch.setattr(ai_settings, "get_current_ai_credentials", Mock(
        return_value=AICredentials(stored, "stored-secret")
    ))
    assert client.put(PATH, json={"provider": "openai"}).status_code == 200
    assert ai_settings.save_current_ai_settings.call_args.kwargs["api_key"] == "stored-secret"
    assert client.post(PATH + "/test", json={"provider": "gemini"}).status_code == 422


def test_connection_does_not_save_and_sanitizes_errors(client):
    payload = {"provider": "openai", "apiKey": "fake-secret"}
    response = client.post(PATH + "/test", json=payload)
    assert response.status_code == 200
    assert response.json()["data"]["connected"]
    ai_settings.save_current_ai_settings.assert_not_called()
    upstream = requests.Response()
    upstream.status_code = 401
    ai_settings.test_provider_connection.side_effect = requests.HTTPError(
        "fake-secret", response=upstream
    )
    response = client.post(PATH + "/test", json=payload)
    assert response.status_code == 422
    assert response.json()["error"] == "AI_CONNECTION_REJECTED"
    assert "fake-secret" not in response.text
