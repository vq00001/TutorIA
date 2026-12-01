"""El worker conserva texto y offsets antes de publicar en PostgreSQL."""

import pymupdf
import pytest

from backend.core.config import Config
from backend.utilities.pdf_to_md.pdf_to_md import NotConvertible
from backend.workers import document_worker


def test_chunks_for_publication_keep_source_offsets(monkeypatch):
    config = Config(
        ollama_url="http://ollama:11434", model_embed="all-minilm", model_llm="qwen3:1.7b"
    )
    text = (
        "# Integrales\n\nUna integral doble calcula áreas.\n\nFubini permite integrar por etapas."
    )
    monkeypatch.setattr(
        document_worker, "embed", lambda _config, texts, batch_size: [[1.0, 0.0] for _ in texts]
    )
    extracted_text, parents, children = document_worker.chunks_for_publication(
        text, "guia.md", config
    )
    assert parents and children
    for child in children:
        assert extracted_text[child["start_offset"] : child["end_offset"]] == child["text"]
        assert child["embedding"] == "[1.0,0.0]"
        assert 0 <= child["parent_index"] < len(parents)


def test_extract_document_text_converts_and_validates_pdf():
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 72), "Este documento PDF contiene texto suficiente para su validacion.")
    pdf_bytes = doc.tobytes()
    doc.close()

    text = document_worker.extract_document_text("GUIA.PDF", pdf_bytes)

    assert "Este documento PDF contiene texto suficiente para su validacion." in text
    with pytest.raises(NotConvertible, match="PDF"):
        document_worker.extract_document_text("guia.pdf", b"%PDF-archivo incompleto")


def test_extract_document_text_decodes_utf8_documents():
    assert document_worker.extract_document_text("guia.md", b"Apuntes") == "Apuntes"


def test_model_revision_accepts_ollama_latest_tag(monkeypatch):
    config = Config(
        ollama_url="http://ollama:11434", model_embed="all-minilm", model_llm="qwen3:1.7b"
    )

    class Response:
        def raise_for_status(self):
            pass

        def json(self):
            return {"models": [{"name": "all-minilm:latest", "digest": "sha256:actual"}]}

    monkeypatch.setattr(document_worker.requests, "get", lambda *_args, **_kwargs: Response())
    assert document_worker.model_revision(config) == "sha256:actual"


def test_pdf_ingestion_registers_markdown_and_deletion_cleans_it(postgres, monkeypatch):
    from contextlib import nullcontext
    from datetime import UTC, datetime, timedelta
    from types import SimpleNamespace
    from uuid import uuid4

    from sqlalchemy import select

    from backend.db.document_storage import cleanup_files
    from backend.db.documents import delete_document, document_versions
    from backend.db.jobs import claim_job
    from backend.db.processing import processing_runs, register_embedding_space
    from backend.db.submissions import enqueue_upload
    from backend.storage.file_storage import read_file

    from .test_courses import _user
    from .test_document_routes import _pdf_bytes
    from .test_exams import _role
    from db.courses import create_course

    owner = _user(postgres)
    space = register_embedding_space(
        postgres, provider="ollama", model_name="test", model_revision=uuid4().hex, dimension=2
    )
    _role(postgres, owner)
    course = create_course(postgres, name="Ingesta PDF")
    queued = enqueue_upload(
        postgres,
        course,
        filename="guia.pdf",
        mime_type="application/pdf",
        data=_pdf_bytes(),
        deadline_at=datetime.now(UTC) + timedelta(minutes=15),
    )
    _role(postgres, owner, worker=True)
    job = claim_job(postgres, "document-worker-test", kinds=["ingest_document"])
    assert str(job.id) == queued["job_id"]
    monkeypatch.setattr(
        document_worker, "embed", lambda _config, texts, batch_size: [[1.0, 0.0] for _ in texts]
    )

    document_worker.process_job(
        SimpleNamespace(begin=lambda: nullcontext(postgres)),
        job,
        Config(ollama_url="http://ollama:11434", model_embed="test", model_llm="unused"),
        space,
    )
    postgres.exec_driver_sql("RESET ROLE")
    original = postgres.scalar(
        select(document_versions.c.storage_key)
        .where(document_versions.c.document_id == job.target_id)
    )
    markdown = postgres.scalar(
        select(processing_runs.c.markdown_key).where(processing_runs.c.document_id == job.target_id)
    )
    assert read_file(original).startswith(b"%PDF-")
    assert b"texto extraible" in read_file(markdown)
    _role(postgres, owner)
    assert delete_document(postgres, course, job.target_id)
    postgres.exec_driver_sql("RESET ROLE")
    assert cleanup_files(postgres) == 3
    for key in (original, markdown):
        with pytest.raises(FileNotFoundError):
            read_file(key)
