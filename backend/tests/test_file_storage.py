from uuid import uuid4

import pytest

from backend.storage import file_storage


def test_original_and_markdown_are_separate_objects(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage, "FILES_DIR", tmp_path)
    original = file_storage.original_key(uuid4(), uuid4(), uuid4())
    conversion = file_storage.markdown_key(original, uuid4())

    file_storage.write_file(original, b"%PDF-original")
    file_storage.write_file(conversion, b"# Conversion")
    file_storage.write_file(conversion, b"# Conversion actualizada")

    assert file_storage.read_file(original) == b"%PDF-original"
    assert file_storage.read_file(conversion) == b"# Conversion actualizada"
    assert set(key for key, _ in file_storage.managed_files()) == {original, conversion}
    file_storage.delete_file(original)
    file_storage.delete_file(original)
    assert file_storage.read_file(conversion) == b"# Conversion actualizada"


def test_storage_rejects_arbitrary_paths(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage, "FILES_DIR", tmp_path)
    with pytest.raises(ValueError, match="INVALID_DOCUMENT_STORAGE_KEY"):
        file_storage.write_file("../original", b"content")
    assert not list(tmp_path.iterdir())


def test_legacy_cleanup_finds_copies_after_course_rename(tmp_path, monkeypatch):
    monkeypatch.setattr(file_storage, "FILES_DIR", tmp_path)
    course, document = uuid4(), uuid4()
    for label, extension in (("antes", "pdf"), ("despues", "md")):
        folder = tmp_path / f"{label}-{course.hex}"
        folder.mkdir()
        (folder / f"{document.hex}_guia.{extension}").write_bytes(b"contenido")
        (folder / "another-document.pdf").write_bytes(b"conservar")

    file_storage.delete_file(f"legacy/{course}/{document}")

    assert sorted(path.name for path in tmp_path.glob("*/*")) == ["another-document.pdf"] * 2
