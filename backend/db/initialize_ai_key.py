"""Inicializa la clave Fernet compartida de forma persistente e idempotente."""

import os
import tempfile
from pathlib import Path

from cryptography.fernet import Fernet


def initialize_key(path: Path, explicit_key: str = "") -> None:
    if explicit_key:
        Fernet(explicit_key.encode("ascii"))
        return

    if not path.exists():
        # Publicar el archivo completo atómicamente, sin sobrescribir otra clave.
        with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temporary:
            temporary_path = Path(temporary.name)
            try:
                temporary.write(Fernet.generate_key() + b"\n")
                temporary.flush()
                os.fsync(temporary.fileno())
                try:
                    os.link(temporary_path, path)
                except FileExistsError:
                    pass
            finally:
                temporary_path.unlink()

    Fernet(path.read_bytes().strip())


if __name__ == "__main__":
    initialize_key(
        Path(os.environ["AI_SETTINGS_ENCRYPTION_KEY_FILE"]),
        os.environ.get("AI_SETTINGS_ENCRYPTION_KEY", ""),
    )
