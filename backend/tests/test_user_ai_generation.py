from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from unittest.mock import Mock, patch

import requests

from backend.core.config import Config
from backend.db.user_ai_settings import AICredentials, AISettings
from backend.integrations import llm, user_ai
from backend.integrations.personal_completion import personal_completion


def test_concurrent_configs_are_isolated():
    base = Config("http://ollama", "all-minilm", "chat-principal")
    accounts = {
        "a": AICredentials(AISettings("openai", "chat-openai", True), "key-a"),
        "b": AICredentials(AISettings("gemini", "chat-gemini", True), "key-b"),
    }

    def resolve(account):
        selected = user_ai.resolve_user_config(account, base)
        with user_ai.user_ai_scope(selected):
            active = user_ai.active_ai_config()
            return active.model_llm, active.provider_api_key

    with patch.object(user_ai, "get_current_ai_credentials", side_effect=accounts.__getitem__):
        with ThreadPoolExecutor(max_workers=2) as pool:
            result = list(pool.map(resolve, ("a", "b")))
    assert result == [("chat-openai", "key-a"), ("chat-gemini", "key-b")]
    assert base.provider_api_key is None
    assert base.model_llm == "chat-principal"
    assert base.model_embed == "all-minilm"


def test_queued_model_does_not_use_new_provider_key():
    base = Config("http://ollama", "all-minilm", "chat-principal")
    with patch.object(user_ai, "get_current_ai_credentials", return_value=AICredentials(
        AISettings("gemini", "chat-gemini", True), "new-key"
    )):
        selected = user_ai.resolve_user_config(Mock(), base, model="chat-openai")
    assert selected.model_llm == "chat-principal"
    assert selected.provider_api_key is None


def test_personal_key_is_not_sent_to_gateway_on_failure():
    base = Config("http://ollama", "all-minilm", "chat-principal", gateway_api_key="gateway-key")
    selected = replace(base, model_llm="chat-openai", provider_api_key="personal-key")
    response = Mock()
    response.json.return_value = {"choices": [{"message": {"content": "local"}}]}
    with patch.object(llm, "personal_completion", side_effect=requests.Timeout) as external:
        with patch("requests.post", return_value=response) as gateway:
            assert llm.chat_completion(selected, "hello") == "local"
    assert external.call_args.args[:2] == ("chat-openai", "personal-key")
    assert gateway.call_args.kwargs["json"]["model"] == "chat-principal"
    assert gateway.call_args.kwargs["headers"]["Authorization"] == "Bearer gateway-key"
    assert "personal-key" not in str(gateway.call_args)


def test_external_requests_use_fixed_provider_and_personal_key():
    for alias, expected_host, body in (
        ("chat-openai", "https://api.openai.com/", {"choices": [{"message": {"content": "ok"}}]}),
        ("chat-gemini", "https://generativelanguage.googleapis.com/", {"choices": [{"message": {"content": "ok"}}]}),
        ("chat-anthropic", "https://api.anthropic.com/", {"content": [{"type": "text", "text": "ok"}]}),
    ):
        response = Mock(status_code=200)
        response.json.return_value = body
        with patch("requests.post", return_value=response) as post:
            assert personal_completion(
                alias, "personal-key", "hello", temperature=0, max_tokens=100,
                timeout=10, response_format=None,
            ) == "ok"
        assert post.call_args.args[0].startswith(expected_host)
        assert "personal-key" in str(post.call_args.kwargs["headers"])
        assert post.call_args.kwargs["allow_redirects"] is False
