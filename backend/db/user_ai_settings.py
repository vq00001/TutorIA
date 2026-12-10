"""Preferencias privadas de IA, con acceso limitado al usuario de la transacción."""

from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import (
    CheckConstraint, Column, DateTime, ForeignKey, MetaData, Table, Text, Uuid,
    func, select,
)
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection

from .ai_credentials import decrypt_api_key, encrypt_api_key
from .users import users

PROVIDER_MODELS = {
    "local": "chat-principal",
    "openai": "chat-openai",
    "gemini": "chat-gemini",
    "anthropic": "chat-anthropic",
}

user_ai_settings = Table(
    "user_ai_settings",
    MetaData(schema="app"),
    Column("user_id", Uuid, ForeignKey(users.c.id, ondelete="CASCADE"), primary_key=True),
    Column("provider", Text, nullable=False),
    Column("model", Text, nullable=False),
    Column("encrypted_api_key", Text),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    CheckConstraint(
        " OR ".join(
            f"(provider = '{provider}' AND model = '{model}')"
            for provider, model in PROVIDER_MODELS.items()
        ),
        name="user_ai_settings_provider_model",
    ),
    CheckConstraint(
        "(provider = 'local' AND encrypted_api_key IS NULL) OR "
        "(provider <> 'local' AND encrypted_api_key IS NOT NULL "
        "AND length(encrypted_api_key) > 0)",
        name="user_ai_settings_requires_key",
    ),
)

_current_user_id = func.nullif(func.current_setting("app.user_id", True), "").cast(Uuid)


@dataclass(frozen=True)
class AISettings:
    provider: str = "local"
    model: str = "chat-principal"
    has_api_key: bool = False
    updated_at: datetime | None = None


@dataclass(frozen=True)
class AICredentials:
    settings: AISettings
    api_key: str | None = field(default=None, repr=False)


def install_user_ai_settings(conn: Connection) -> None:
    user_ai_settings.create(conn, checkfirst=True)
    conn.exec_driver_sql("ALTER TABLE app.user_ai_settings ENABLE ROW LEVEL SECURITY")
    conn.exec_driver_sql("ALTER TABLE app.user_ai_settings FORCE ROW LEVEL SECURITY")
    conn.exec_driver_sql("DROP POLICY IF EXISTS own_ai_settings ON app.user_ai_settings")
    conn.exec_driver_sql("""
        CREATE POLICY own_ai_settings ON app.user_ai_settings
        FOR ALL TO tutoria_api
        USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
        WITH CHECK (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    """)
    conn.exec_driver_sql("DROP POLICY IF EXISTS worker_ai_settings ON app.user_ai_settings")
    conn.exec_driver_sql("""
        CREATE POLICY worker_ai_settings ON app.user_ai_settings
        FOR SELECT TO tutoria_worker
        USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid)
    """)
    conn.exec_driver_sql("REVOKE ALL ON app.user_ai_settings FROM PUBLIC")
    conn.exec_driver_sql("GRANT SELECT, INSERT ON app.user_ai_settings TO tutoria_api")
    conn.exec_driver_sql("""
        GRANT UPDATE (provider, model, encrypted_api_key, updated_at)
        ON app.user_ai_settings TO tutoria_api
    """)
    conn.exec_driver_sql("GRANT SELECT ON app.user_ai_settings TO tutoria_worker")


def _settings(row) -> AISettings:
    if row is None:
        return AISettings()
    return AISettings(row.provider, row.model, row.has_api_key, row.updated_at)


def _public_columns():
    return (
        user_ai_settings.c.provider,
        user_ai_settings.c.model,
        user_ai_settings.c.encrypted_api_key.is_not(None).label("has_api_key"),
        user_ai_settings.c.updated_at,
    )


def get_current_ai_settings(conn: Connection) -> AISettings:
    """Devuelve metadatos, nunca la clave cifrada ni descifrada."""
    row = conn.execute(
        select(*_public_columns()).where(user_ai_settings.c.user_id == _current_user_id)
    ).one_or_none()
    return _settings(row)


def save_current_ai_settings(
    conn: Connection, *, provider: str, api_key: str | None = None
) -> AISettings:
    """Reemplaza la configuración; los proveedores externos requieren una clave."""
    if provider not in PROVIDER_MODELS:
        raise ValueError("Proveedor de IA no admitido")
    if provider == "local":
        if api_key is not None:
            raise ValueError("El modelo local no requiere API key")
        encrypted = None
    else:
        if not api_key or not api_key.strip():
            raise ValueError("El proveedor externo requiere una API key")
        encrypted = encrypt_api_key(api_key.strip())

    values = {
        "provider": provider,
        "model": PROVIDER_MODELS[provider],
        "encrypted_api_key": encrypted,
        "updated_at": func.now(),
    }
    statement = (
        insert(user_ai_settings)
        .values(user_id=_current_user_id, **values)
        .on_conflict_do_update(index_elements=[user_ai_settings.c.user_id], set_=values)
        .returning(*_public_columns())
    )
    return _settings(conn.execute(statement).one())


def get_current_ai_credentials(conn: Connection) -> AICredentials:
    """Uso interno de la API y workers; no serializar en respuestas ni jobs."""
    row = conn.execute(
        select(*_public_columns(), user_ai_settings.c.encrypted_api_key)
        .where(user_ai_settings.c.user_id == _current_user_id)
    ).one_or_none()
    key = decrypt_api_key(row.encrypted_api_key) if row and row.has_api_key else None
    return AICredentials(_settings(row), key)
