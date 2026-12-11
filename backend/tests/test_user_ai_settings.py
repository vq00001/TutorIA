"""Pruebas de persistencia y aislamiento con PostgreSQL real."""

from uuid import uuid4

import pytest
from cryptography.fernet import Fernet
from sqlalchemy import insert, select, update
from sqlalchemy.exc import DBAPIError

from db.connection import set_user_context
from db.user_ai_settings import (
    AISettings,
    get_current_ai_credentials,
    get_current_ai_settings,
    save_current_ai_settings,
    user_ai_settings,
)
from db.users import users


@pytest.fixture
def accounts(postgres, monkeypatch):
    monkeypatch.setenv("AI_SETTINGS_ENCRYPTION_KEY", Fernet.generate_key().decode())
    ids = (uuid4(), uuid4())
    postgres.execute(insert(users), [
        dict(id=uid, nickname=f"u_{uid.hex}", display_name="Test",
             email=f"{uid.hex}@example.test", password_hash="test-only")
        for uid in ids
    ])
    postgres.exec_driver_sql("SET LOCAL ROLE tutoria_api")
    set_user_context(postgres, ids[0])
    return ids


def test_default_and_save_replace_reset(postgres, accounts):
    assert get_current_ai_settings(postgres) == AISettings()
    assert get_current_ai_credentials(postgres).api_key is None
    saved = save_current_ai_settings(postgres, provider="openai", api_key="secret-a")
    assert saved.provider == "openai"
    assert saved.model == "chat-openai"
    assert saved.has_api_key
    assert get_current_ai_settings(postgres) == saved
    encrypted = postgres.scalar(select(user_ai_settings.c.encrypted_api_key))
    assert encrypted != "secret-a"
    assert get_current_ai_credentials(postgres).api_key == "secret-a"
    save_current_ai_settings(postgres, provider="gemini", api_key="secret-b")
    assert get_current_ai_credentials(postgres).api_key == "secret-b"
    saved = save_current_ai_settings(postgres, provider="local")
    assert not saved.has_api_key
    assert saved.model == "chat-principal"
    assert postgres.scalar(select(user_ai_settings.c.encrypted_api_key)) is None


def test_rls_isolates_accounts_and_worker(postgres, accounts):
    first, second = accounts
    save_current_ai_settings(postgres, provider="openai", api_key="secret-a")
    set_user_context(postgres, second)
    assert get_current_ai_settings(postgres) == AISettings()
    save_current_ai_settings(postgres, provider="anthropic", api_key="secret-b")
    assert postgres.scalars(select(user_ai_settings.c.user_id)).all() == [second]
    result = postgres.execute(update(user_ai_settings).where(
        user_ai_settings.c.user_id == first
    ).values(provider="local", model="chat-principal", encrypted_api_key=None))
    assert result.rowcount == 0
    with pytest.raises(DBAPIError), postgres.begin_nested():
        postgres.execute(insert(user_ai_settings).values(
            user_id=uuid4(), provider="local", model="chat-principal"
        ))
    postgres.exec_driver_sql("RESET ROLE")
    postgres.exec_driver_sql("SET LOCAL ROLE tutoria_worker")
    set_user_context(postgres, first)
    assert get_current_ai_credentials(postgres).api_key == "secret-a"
    assert postgres.scalars(select(user_ai_settings.c.user_id)).all() == [first]
    with pytest.raises(DBAPIError), postgres.begin_nested():
        save_current_ai_settings(postgres, provider="local")
    set_user_context(postgres, None)
    assert postgres.scalars(select(user_ai_settings.c.user_id)).all() == []


def test_invalid_settings_do_not_persist(postgres, accounts):
    for provider, key in (("unknown", None), ("openai", None), ("local", "secret")):
        with pytest.raises(ValueError):
            save_current_ai_settings(postgres, provider=provider, api_key=key)
    assert get_current_ai_settings(postgres) == AISettings()
