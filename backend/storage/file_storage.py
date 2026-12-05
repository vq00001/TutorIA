"""Almacenamiento de originales y conversiones en el volumen compartido."""

import os
import re
from pathlib import Path
from tempfile import NamedTemporaryFile
from uuid import UUID

PROJECT_ROOT = Path(__file__).resolve().parents[2]
FILES_DIR = Path(os.getenv("TUTORIA_FILES_DIR", PROJECT_ROOT / "archivos")).expanduser().resolve()
OBJECTS_DIR = "documents-v1"
_UUID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
_ORIGINAL = re.compile(rf"{OBJECTS_DIR}/{_UUID}/{_UUID}/{_UUID}/original")
_MARKDOWN = re.compile(rf"{OBJECTS_DIR}/{_UUID}/{_UUID}/{_UUID}/{_UUID}\.md")
_LEGACY = re.compile(rf"legacy/({_UUID})/({_UUID})")


def original_key(course_id: UUID, document_id: UUID, version_id: UUID) -> str:
    return f"{OBJECTS_DIR}/{course_id}/{document_id}/{version_id}/original"


def markdown_key(source_key: str, run_id: UUID) -> str:
    if not _ORIGINAL.fullmatch(source_key):
        raise ValueError("INVALID_ORIGINAL_STORAGE_KEY")
    return f"{source_key.removesuffix('original')}{run_id}.md"


def _path(key: str) -> Path:
    if not (_ORIGINAL.fullmatch(key) or _MARKDOWN.fullmatch(key)):
        raise ValueError("INVALID_DOCUMENT_STORAGE_KEY")
    return FILES_DIR / key


def write_file(key: str, content: bytes) -> None:
    target = _path(key)
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=target.parent, prefix=".upload-", delete=False) as output:
        temporary = Path(output.name)
        try:
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
            output.close()
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)


def read_file(key: str) -> bytes:
    return _path(key).read_bytes()


def delete_file(key: str) -> None:
    # Un volumen ausente debe dejar la solicitud pendiente.
    FILES_DIR.stat()
    legacy = _LEGACY.fullmatch(key)
    if legacy:
        course_id, document_id = (UUID(value).hex for value in legacy.groups())
        for folder in FILES_DIR.glob(f"*-{course_id}"):
            if not folder.is_symlink():
                for path in folder.glob(f"{document_id}_*"):
                    path.unlink(missing_ok=True)
        return
    _path(key).unlink(missing_ok=True)


def managed_files():
    """Recorre solo objetos del formato actual y temporales de escritura."""
    for path in (FILES_DIR / OBJECTS_DIR).glob("*/*/*/*"):
        if path.is_file():
            key = path.relative_to(FILES_DIR).as_posix()
            if _ORIGINAL.fullmatch(key) or _MARKDOWN.fullmatch(key) or (
                path.name.startswith(".upload-")
                and _ORIGINAL.fullmatch(path.with_name("original").relative_to(FILES_DIR).as_posix())
            ):
                yield key, path
