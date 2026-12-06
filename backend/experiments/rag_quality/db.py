"""DB pgvector aislada: esquema, indexado y búsqueda."""

from __future__ import annotations

import math
import os
import time
from typing import Any

from sqlalchemy import URL, create_engine, text
from sqlalchemy.engine import Connection, Engine

from backend.core.config import Config
from backend.experiments.rag_quality.cache import DiskCache
from backend.integrations.embeddings import embed


def database_engine() -> Engine:
    url = URL.create(
        "postgresql+psycopg",
        host=os.environ.get("EXPERIMENT_DB_HOST", "experiment-db"),
        port=int(os.environ.get("EXPERIMENT_DB_PORT", "5432")),
        database=os.environ.get("EXPERIMENT_DB_NAME", "rag_experiments"),
        username=os.environ.get("EXPERIMENT_DB_USER", "rag_experiments"),
        password=os.environ.get("EXPERIMENT_DB_PASSWORD", "rag_experiments_local"),
    )
    return create_engine(url, pool_pre_ping=True, hide_parameters=True)


def initialize_database(engine: Engine) -> None:
    with engine.begin() as connection:
        connection.exec_driver_sql("CREATE EXTENSION IF NOT EXISTS vector")
        connection.exec_driver_sql(
            """
            CREATE TABLE IF NOT EXISTS evaluation_documents (
                document_id text PRIMARY KEY,
                filename text NOT NULL UNIQUE,
                title text NOT NULL
            )
            """
        )
        connection.exec_driver_sql(
            """
            CREATE TABLE IF NOT EXISTS evaluation_chunks (
                chunk_id text PRIMARY KEY,
                document_id text NOT NULL REFERENCES evaluation_documents(document_id)
                    ON DELETE CASCADE,
                ordinal integer NOT NULL,
                chunk_text text NOT NULL,
                embedding vector NOT NULL,
                UNIQUE (document_id, ordinal)
            )
            """
        )


def vector_literal(vector: list[float]) -> str:
    if not vector or any(not math.isfinite(value) for value in vector):
        raise ValueError("El embedding contiene valores vacíos o no finitos.")
    return f"[{','.join(format(value, '.9g') for value in vector)}]"


def cached_embed(config: Config, texts: list[str], cache: DiskCache) -> list[list[float]]:
    """Embeddings con caché por (modelo, texto). Solo se piden al proveedor los que faltan."""
    keys = [cache.key(config.model_embed, item) for item in texts]
    found: list[list[float] | None] = [cache.get("embed", key) for key in keys]
    missing = [index for index, value in enumerate(found) if value is None]
    if missing:
        fresh = embed(config, [texts[index] for index in missing])
        if len(fresh) != len(missing):
            raise ValueError("El proveedor no devolvió un embedding por cada texto.")
        for index, vector in zip(missing, fresh, strict=True):
            vector = [float(value) for value in vector]
            found[index] = vector
            cache.set("embed", keys[index], vector)
    return found  # type: ignore[return-value]


def index_chunks(
    engine: Engine, chunks: list[dict[str, Any]], config: Config, cache: DiskCache
) -> float:
    """Reemplaza el índice del contenedor con los embeddings del corpus."""
    started = time.perf_counter()
    vectors = cached_embed(config, [chunk["text"] for chunk in chunks], cache)

    documents = {
        chunk["document_id"]: {
            "document_id": chunk["document_id"],
            "filename": chunk["filename"],
            "title": chunk["title"],
        }
        for chunk in chunks
    }
    with engine.begin() as connection:
        connection.execute(text("TRUNCATE TABLE evaluation_chunks, evaluation_documents CASCADE"))
        connection.execute(
            text(
                "INSERT INTO evaluation_documents (document_id, filename, title) "
                "VALUES (:document_id, :filename, :title)"
            ),
            list(documents.values()),
        )
        connection.execute(
            text(
                "INSERT INTO evaluation_chunks "
                "(chunk_id, document_id, ordinal, chunk_text, embedding) "
                "VALUES (:chunk_id, :document_id, :ordinal, :chunk_text, "
                "CAST(:embedding AS vector))"
            ),
            [
                {
                    "chunk_id": chunk["chunk_id"],
                    "document_id": chunk["document_id"],
                    "ordinal": chunk["ordinal"],
                    "chunk_text": chunk["text"],
                    "embedding": vector_literal(vector),
                }
                for chunk, vector in zip(chunks, vectors, strict=True)
            ],
        )
    return time.perf_counter() - started


def search_chunks(
    connection: Connection, vector: list[float], *, top_k: int, threshold: float
) -> list[dict[str, Any]]:
    """Mejor chunk por archivo, ordenado por similitud coseno. top_k cuenta ARCHIVOS."""
    result = connection.execute(
        text(
            """
            WITH best_per_file AS (
                SELECT DISTINCT ON (document.filename)
                    chunk.chunk_id,
                    chunk.document_id,
                    document.filename,
                    document.title,
                    chunk.chunk_text,
                    chunk.ordinal,
                    1 - (chunk.embedding <=> CAST(:vector AS vector)) AS score
                FROM evaluation_chunks AS chunk
                JOIN evaluation_documents AS document USING (document_id)
                WHERE 1 - (chunk.embedding <=> CAST(:vector AS vector)) >= :threshold
                ORDER BY document.filename, chunk.embedding <=> CAST(:vector AS vector),
                    chunk.ordinal
            )
            SELECT chunk_id, document_id, filename, title, chunk_text, score
            FROM best_per_file
            ORDER BY score DESC, filename
            LIMIT :top_k
            """
        ),
        {"vector": vector_literal(vector), "threshold": threshold, "top_k": top_k},
    )
    return [dict(row) for row in result.mappings()]
