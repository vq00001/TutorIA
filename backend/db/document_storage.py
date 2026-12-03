"""Migración y limpieza transaccional de las referencias a archivos."""

import logging
from hashlib import sha256

from sqlalchemy import Column, DateTime, LargeBinary, MetaData, Table, Text, Uuid, func, inspect, select
from sqlalchemy.engine import Connection

from backend.storage.file_storage import (
    delete_file,
    managed_files,
    original_key,
    read_file,
    write_file,
)

logger = logging.getLogger(__name__)
STORAGE_LOCK = 0x54555453

metadata = MetaData(schema="app")
document_file_deletions = Table(
    "document_file_deletions",
    metadata,
    Column("storage_key", Text, primary_key=True),
    Column(
        "queued_at", DateTime(timezone=True), nullable=False, server_default=func.clock_timestamp()
    ),
)
legacy_file_contents = Table(
    "file_contents",
    metadata,
    Column("version_id", Uuid, primary_key=True),
    Column("bytes", LargeBinary, nullable=False),
)


def lock_file_writes(conn: Connection) -> None:
    conn.execute(select(func.pg_advisory_xact_lock_shared(STORAGE_LOCK)))


def install_storage_cleanup(conn: Connection) -> None:
    document_file_deletions.create(conn, checkfirst=True)
    conn.exec_driver_sql(
        "REVOKE ALL ON app.document_file_deletions FROM PUBLIC, tutoria_api, tutoria_worker"
    )
    conn.exec_driver_sql("""
        CREATE OR REPLACE FUNCTION app.queue_document_file_deletion() RETURNS trigger
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
        AS $$
        DECLARE file_key text;
        BEGIN
            IF TG_TABLE_NAME = 'documents' THEN
                file_key := 'legacy/' || OLD.course_id || '/' || OLD.id;
            ELSE
                file_key := to_jsonb(OLD)->>TG_ARGV[0];
            END IF;
            IF file_key IS NOT NULL THEN
                INSERT INTO app.document_file_deletions (storage_key) VALUES (file_key)
                ON CONFLICT (storage_key) DO NOTHING;
            END IF;
            RETURN NULL;
        END
        $$
    """)
    conn.exec_driver_sql(
        "REVOKE ALL ON FUNCTION app.queue_document_file_deletion() FROM PUBLIC"
    )
    for table, column in (
        ("documents", "id"),
        ("document_versions", "storage_key"),
        ("processing_runs", "markdown_key"),
    ):
        conn.exec_driver_sql(f"DROP TRIGGER IF EXISTS queue_document_file_deletion ON app.{table}")
        conn.exec_driver_sql(f"""
            CREATE TRIGGER queue_document_file_deletion AFTER DELETE ON app.{table}
            FOR EACH ROW EXECUTE FUNCTION app.queue_document_file_deletion('{column}')
        """)


def migrate_originals(conn: Connection) -> None:
    """Copia y verifica los originales antes de activar el esquema nuevo."""
    from .documents import document_versions

    versions = document_versions.c
    legacy = legacy_file_contents.c
    if conn.scalar(select(func.to_regclass("app.file_contents"))) is not None:
        lock_file_writes(conn)
        originals = (
            select(
                versions.course_id,
                versions.document_id,
                versions.id,
                versions.size_bytes,
                versions.sha256,
                legacy.bytes,
            )
            .join_from(document_versions, legacy_file_contents, legacy.version_id == versions.id)
            .where(versions.storage_key.is_(None))
            .execution_options(yield_per=1)
        )
        rows = conn.execute(originals)
        try:
            for row in rows:
                data = bytes(row.bytes)
                if len(data) != row.size_bytes or sha256(data).digest() != row.sha256:
                    raise ValueError(f"ORIGINAL_STORAGE_CHECKSUM_MISMATCH: {row.id}")
                key = original_key(row.course_id, row.document_id, row.id)
                write_file(key, data)
                if sha256(read_file(key)).digest() != row.sha256:
                    raise ValueError(f"MIGRATED_STORAGE_CHECKSUM_MISMATCH: {row.id}")
                conn.execute(
                    document_versions.update()
                    .where(versions.id == row.id)
                    .values(storage_key=key)
                )
        finally:
            rows.close()
    missing_original = select(versions.id).where(
        versions.storage_key.is_(None), versions.status != "purged"
    )
    if conn.scalar(select(missing_original.exists())):
        raise ValueError("DOCUMENTS_WITHOUT_ORIGINAL_STORAGE")
    constraints = inspect(conn).get_check_constraints(
        document_versions.name, schema=document_versions.schema
    )
    if not any(item["name"] == "document_original_storage" for item in constraints):
        conn.exec_driver_sql("""
            ALTER TABLE app.document_versions ADD CONSTRAINT document_original_storage
            CHECK (status = 'purged' OR storage_key IS NOT NULL)
        """)


def retire_legacy_originals(conn: Connection) -> None:
    """Retira los bytea antiguos tras verificar los originales en el volumen."""
    from .documents import document_versions

    if conn.scalar(select(func.to_regclass("app.file_contents"))) is None:
        return
    lock_file_writes(conn)
    versions = document_versions.c
    originals = (
        select(versions.id, versions.storage_key, versions.sha256)
        .join(legacy_file_contents, legacy_file_contents.c.version_id == versions.id)
        .where(versions.status != "purged")
        .with_for_update(of=document_versions)
    )
    rows = conn.execute(originals)
    for row in rows:
        if row.storage_key is None or sha256(read_file(row.storage_key)).digest() != row.sha256:
            raise ValueError(f"MIGRATED_STORAGE_CHECKSUM_MISMATCH: {row.id}")
    legacy_file_contents.drop(conn)


def cleanup_files(conn: Connection, *, limit: int = 100) -> int:
    deletion = document_file_deletions.c
    pending = (
        select(deletion.storage_key)
        .order_by(deletion.queued_at, deletion.storage_key)
        .limit(limit)
        .with_for_update(skip_locked=True)
    )
    keys = conn.scalars(pending).all()
    deleted = 0
    for key in keys:
        try:
            delete_file(key)
        except OSError:
            logger.exception("No se pudo retirar un archivo de documentos")
            # Rota los fallos para que no bloqueen el resto de la cola.
            conn.execute(
                document_file_deletions.update()
                .where(deletion.storage_key == key)
                .values(queued_at=func.clock_timestamp())
            )
        else:
            conn.execute(
                document_file_deletions.delete().where(deletion.storage_key == key)
            )
            deleted += 1
    return deleted


def cleanup_orphans(conn: Connection) -> int:
    """Evita retirar archivos de transacciones de carga o publicación en curso."""
    from .documents import document_versions
    from .processing import processing_runs

    if not conn.scalar(select(func.pg_try_advisory_xact_lock(STORAGE_LOCK))):
        return 0
    original = document_versions.c.storage_key
    markdown = processing_runs.c.markdown_key
    references = select(original).where(original.is_not(None)).union_all(
        select(markdown).where(markdown.is_not(None))
    )
    registered = set(conn.scalars(references))
    deleted = 0
    for key, path in managed_files():
        if key not in registered:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                logger.exception("No se pudo retirar un archivo huérfano")
            else:
                deleted += 1
    return deleted
