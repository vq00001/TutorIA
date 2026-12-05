import json

import pytest

from backend.experiments.rag_quality.evaluate import (
    load_cases,
    load_chunks,
    retrieval_metrics,
)


def test_load_chunks_creates_stable_ids_and_preserves_document_metadata(tmp_path):
    source = tmp_path / "chunks.json"
    source.write_text(
        json.dumps(
            [
                {
                    "id": "doc-a",
                    "filename": "a.md",
                    "title": "Documento A",
                    "chunks": ["Primer fragmento", "Segundo fragmento"],
                }
            ]
        ),
        encoding="utf-8",
    )

    chunks, digest = load_chunks(source)

    assert [chunk["chunk_id"] for chunk in chunks] == ["doc-a:1", "doc-a:2"]
    assert chunks[1]["filename"] == "a.md"
    assert len(digest) == 64


def test_load_cases_rejects_references_to_files_missing_from_the_corpus(tmp_path):
    source = tmp_path / "cases.json"
    source.write_text(
        json.dumps(
            [
                {
                    "id": "case-a",
                    "category": "single_document",
                    "question": "Pregunta",
                    "relevant_files": ["missing.md"],
                    "reference_answer": "Respuesta",
                }
            ]
        ),
        encoding="utf-8",
    )

    with pytest.raises(ValueError, match="no están en chunks.json"):
        load_cases(source, filenames={"known.md"}, document_ids={"known"})


def test_retrieval_metrics_measure_file_recall_and_rank():
    case = {"relevant_files": ["a.md", "doc-b"]}
    hits = [
        {"filename": "noise.md", "document_id": "noise"},
        {"filename": "a.md", "document_id": "doc-a"},
        {"filename": "b.md", "document_id": "doc-b"},
    ]

    metrics = retrieval_metrics(case, hits, 3)

    assert metrics == pytest.approx(
        {
            "precision_at_k": 2 / 3,
            "recall_at_k": 1.0,
            "mrr": 0.5,
            "context_precision": 7 / 12,
        }
    )


def test_unanswerable_cases_have_no_recall_or_mrr():
    metrics = retrieval_metrics(
        {"relevant_files": []},
        [{"filename": "a.md", "document_id": "doc-a"}],
        2,
    )

    assert metrics == {
        "precision_at_k": 0.0,
        "recall_at_k": None,
        "mrr": None,
        "context_precision": 0.0,
    }
