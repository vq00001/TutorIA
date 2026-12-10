from unittest.mock import Mock, patch

import pytest

from backend.core.config import Config
from backend.integrations import ai_connection


@pytest.mark.parametrize(("provider", "url", "header", "expected"), [
    ("openai", "https://api.openai.com/v1/models/gpt-4o-mini",
     "Authorization", "Bearer fake-secret"),
    ("gemini", "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash",
     "x-goog-api-key", "fake-secret"),
    ("anthropic", "https://api.anthropic.com/v1/models/claude-sonnet-4-5",
     "x-api-key", "fake-secret"),
])
def test_external_probe_uses_only_selected_provider(provider, url, header, expected):
    config = Config("http://ollama", "all-minilm", "chat-principal")
    with patch("requests.get", return_value=Mock(status_code=200)) as get, \
         patch.object(ai_connection, "chat_completion") as completion:
        ai_connection.test_provider_connection(config, provider, "fake-secret")
    assert get.call_args.args == (url,)
    assert get.call_args.kwargs["headers"][header] == expected
    assert get.call_args.kwargs["allow_redirects"] is False
    completion.assert_not_called()


def test_local_probe_uses_gateway():
    config = Config("http://ollama", "all-minilm", "chat-gemini")
    with patch.object(ai_connection, "chat_completion") as completion:
        ai_connection.test_provider_connection(config, "local", None)
    assert completion.call_args.kwargs["model"] == "chat-principal"
