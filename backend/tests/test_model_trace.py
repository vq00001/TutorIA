from dataclasses import replace
from unittest.mock import Mock, patch

import requests

from backend.core.ai_trace import capture_model_trace
from backend.core.config import Config
from backend.db.user_ai_settings import AICredentials, AISettings
from backend.integrations import llm, user_ai
from backend.integrations.personal_completion import PersonalAnswer


def _config():
    return Config("http://ollama", "all-minilm", "chat-principal")


def _gateway():
    response = Mock()
    response.headers = {}
    response.json.return_value = {
        "model": "qwen3:1.7b", "choices": [{"message": {"content": "local"}}]
    }
    return response


def test_trace_external_success_and_fallback_does_not_change_configuration():
    config = replace(_config(), model_llm="chat-openai", provider_api_key="secret")
    with capture_model_trace() as trace:
        with patch.object(llm, "personal_completion", return_value=PersonalAnswer("ok", "gpt-4o-mini")):
            assert llm.chat_completion(config, "question") == "ok"
        with patch.object(llm, "personal_completion", side_effect=requests.Timeout):
            with patch("requests.post", return_value=_gateway()):
                assert llm.chat_completion(config, "question") == "local"
    assert [entry.model_dump() for entry in trace] == [
        {"requestedModel": "chat-openai", "effectiveModel": "gpt-4o-mini",
         "fallbackUsed": False, "fallbackReason": None},
        {"requestedModel": "chat-openai", "effectiveModel": "qwen3:1.7b",
         "fallbackUsed": True, "fallbackReason": "provider_failed"},
    ]
    assert config.model_llm == "chat-openai"
    assert "secret" not in str(trace)


def test_trace_queued_provider_changed_and_scope_isolated():
    with patch.object(user_ai, "get_current_ai_credentials", return_value=AICredentials(
        AISettings("gemini", "chat-gemini", True), "new-key"
    )):
        config = user_ai.resolve_user_config(Mock(), _config(), model="chat-openai")
    with capture_model_trace() as first:
        with patch("requests.post", return_value=_gateway()):
            llm.chat_completion(config, "question")
            with capture_model_trace() as second:
                llm.chat_completion(_config(), "question")
    assert len(first) == len(second) == 1
    assert first[0].requestedModel == "chat-openai"
    assert first[0].fallbackReason == "provider_changed"
    assert second[0].fallbackUsed is False


def test_job_trace_requires_current_lease_and_is_private(postgres):
    import pytest
    from uuid import uuid4

    from sqlalchemy import cast, func, select
    from sqlalchemy.dialects.postgresql import JSONB
    from sqlalchemy.exc import ProgrammingError

    from backend.api.routes.model_trace import read_model_trace
    from backend.db.courses import create_course
    from backend.db.jobs import claim_job
    from .test_courses import _user
    from .test_exams import _role
    from .test_job_integration import _generation

    owner, peer = _user(postgres), _user(postgres)
    _role(postgres, owner)
    course = create_course(postgres, name="Trace")
    _generation(postgres, course, "chat", "trace", model_name="chat-openai")
    _role(postgres, None, worker=True)
    job = claim_job(postgres, "trace", kinds=["generate_chat"])
    trace = [{"requestedModel": "chat-openai", "effectiveModel": "qwen3:1.7b",
              "fallbackUsed": True, "fallbackReason": "provider_failed"}]
    with pytest.raises(ProgrammingError, match="JOB_LEASE_LOST"), postgres.begin_nested():
        postgres.execute(select(func.app.record_job_model_trace(
            job.id, uuid4(), cast(trace, JSONB)
        )))
    postgres.execute(select(func.app.record_job_model_trace(
        job.id, job.lease_token, cast(trace, JSONB)
    )))
    _role(postgres, owner)
    assert [item.model_dump() for item in read_model_trace(postgres, job.target_id)] == trace
    _role(postgres, peer)
    assert read_model_trace(postgres, job.target_id) == []


def test_http_provider_error_is_diagnostic_without_secret(caplog):
    config = replace(_config(), model_llm="chat-openai", provider_api_key="secret")
    response = requests.Response()
    response.status_code = 404
    response._content = b'{"error":{"code":"model_not_found","message":"secret"}}'
    error = requests.HTTPError("secret", response=response)
    with capture_model_trace() as trace:
        with patch.object(llm, "personal_completion", side_effect=error):
            with patch("requests.post", return_value=_gateway()):
                assert llm.chat_completion(config, "question") == "local"
    assert trace[0].fallbackReason == "model_not_found"
    assert "http_status=404" in caplog.text
    assert "secret" not in caplog.text
