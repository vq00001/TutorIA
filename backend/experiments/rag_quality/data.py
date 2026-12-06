"""Carga y validación del corpus (chunks.json) y de los casos (cases.json)."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

DATA_DIR = Path(__file__).resolve().parent / "data"
CHUNKS_FILE = DATA_DIR / "chunks.json"
CASES_FILE = DATA_DIR / "cases.json"
CASE_CATEGORIES = {
    "single_document",
    "multi_document",
    "ambiguous",
    "unanswerable",
    "contradictory",
}


def load_chunks(path: Path = CHUNKS_FILE) -> tuple[list[dict[str, Any]], str]:
    raw = path.read_bytes()
    documents = json.loads(raw)
    if not isinstance(documents, list) or not documents:
        raise ValueError(f"{path} debe contener al menos un documento.")

    document_ids: set[str] = set()
    filenames: set[str] = set()
    chunk_ids: set[str] = set()
    chunks = []
    for index, document in enumerate(documents):
        prefix = f"{path.name}[{index}]"
        if not isinstance(document, dict):
            raise TypeError(f"{prefix} debe ser un objeto.")
        for field in ("id", "filename", "title"):
            if not isinstance(document.get(field), str) or not document[field].strip():
                raise ValueError(f"{prefix}.{field} debe ser un texto no vacío.")
        document_id = document["id"].strip()
        filename = document["filename"].strip()
        if document_id in document_ids or filename in filenames:
            raise ValueError(f"{prefix}: id de documento o filename duplicado.")
        document_ids.add(document_id)
        filenames.add(filename)
        if not isinstance(document.get("chunks"), list) or not document["chunks"]:
            raise ValueError(f"{prefix}.chunks debe contener al menos un texto.")
        for chunk_index, chunk_text in enumerate(document["chunks"]):
            if not isinstance(chunk_text, str) or not chunk_text.strip():
                raise ValueError(f"{prefix}.chunks[{chunk_index}] debe ser un texto no vacío.")
            chunk_id = f"{document_id}:{chunk_index + 1}"
            if chunk_id in chunk_ids:
                raise ValueError(f"El id de chunk {chunk_id!r} está duplicado.")
            chunk_ids.add(chunk_id)
            chunks.append(
                {
                    "chunk_id": chunk_id,
                    "document_id": document_id,
                    "filename": filename,
                    "title": document["title"].strip(),
                    "ordinal": chunk_index,
                    "text": chunk_text.strip(),
                }
            )
    return chunks, hashlib.sha256(raw).hexdigest()


def load_cases(
    path: Path = CASES_FILE, *, filenames: set[str], document_ids: set[str]
) -> tuple[list[dict[str, Any]], str]:
    raw = path.read_bytes()
    cases = json.loads(raw)
    if not isinstance(cases, list) or not cases:
        raise ValueError(f"{path} debe contener al menos un caso de prueba.")

    seen_ids: set[str] = set()
    known_sources = filenames | document_ids
    for index, case in enumerate(cases):
        prefix = f"{path.name}[{index}]"
        if not isinstance(case, dict):
            raise TypeError(f"{prefix} debe ser un objeto.")
        for field in ("id", "category", "question", "reference_answer"):
            if not isinstance(case.get(field), str) or not case[field].strip():
                raise ValueError(f"{prefix}.{field} debe ser un texto no vacío.")
        if case["id"] in seen_ids:
            raise ValueError(f"El id de caso {case['id']!r} está duplicado.")
        seen_ids.add(case["id"])
        if case["category"] not in CASE_CATEGORIES:
            raise ValueError(
                f"{prefix}.category debe ser una de: {', '.join(sorted(CASE_CATEGORIES))}."
            )
        sources = case.get("relevant_files")
        if not isinstance(sources, list) or not all(
            isinstance(source, str) and source.strip() for source in sources
        ):
            raise ValueError(f"{prefix}.relevant_files debe ser un arreglo de textos.")
        unknown = set(sources) - known_sources
        if unknown:
            raise ValueError(
                f"{prefix} referencia fuentes que no están en chunks.json: {sorted(unknown)}"
            )
        if case["category"] == "unanswerable" and sources:
            raise ValueError(f"{prefix}: un caso unanswerable no puede tener archivos relevantes.")
    return cases, hashlib.sha256(raw).hexdigest()
