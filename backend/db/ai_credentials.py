"""Cifrado reversible de credenciales personales; la clave maestra no vive en PostgreSQL."""

import os
from pathlib import Path

from cryptography.fernet import Fernet, InvalidToken


def _cipher() -> Fernet:
    key = os.environ.get("AI_SETTINGS_ENCRYPTION_KEY", "")
    if not key:
        key_file = os.environ.get("AI_SETTINGS_ENCRYPTION_KEY_FILE")
        if key_file:
            try:
                key = Path(key_file).read_text(encoding="ascii").strip()
            except (OSError, UnicodeError) as exc:
                raise ValueError("No se pudo leer la clave de cifrado de IA") from exc
    if not key:
        raise ValueError("AI_SETTINGS_ENCRYPTION_KEY no está configurada")
    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, UnicodeError) as exc:
        raise ValueError("AI_SETTINGS_ENCRYPTION_KEY no es una clave Fernet válida") from exc


def encrypt_api_key(api_key: str) -> str:
    if not api_key.strip():
        raise ValueError("La API key no puede estar vacía")
    return _cipher().encrypt(api_key.encode("utf-8")).decode("ascii")


def decrypt_api_key(ciphertext: str) -> str:
    try:
        return _cipher().decrypt(ciphertext.encode("ascii")).decode("utf-8")
    except (InvalidToken, UnicodeError) as exc:
        raise ValueError("No se pudo descifrar la API key") from exc
