"""Persistencia de documentos independientes, adaptada del ZIP de TutorIA."""

import warnings
from datetime import datetime
from hashlib import sha256
from uuid import UUID

from sqlalchemy import (
    ARRAY,
    BigInteger,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    LargeBinary,
    String,
    Table,
    Text,
    UniqueConstraint,
    Uuid,
    cast,
    func,
    select,
    text,
    tuple_,
)
from sqlalchemy.engine import Connection, RowMapping

from backend.storage.file_storage import write_file

from .courses import courses
from .document_storage import lock_file_writes

documents = Table(
    "documents",
    courses.metadata,
    Column("id", Uuid, primary_key=True),
    Column("course_id", Uuid, ForeignKey("app.courses.id", ondelete="RESTRICT"), nullable=False),
    Column("uploaded_by", Uuid, ForeignKey("app.users.id", ondelete="RESTRICT"), nullable=False),
    Column("title", String(255), nullable=False),
    Column("description", Text, nullable=False, server_default=""),
    Column("authors", ARRAY(Text), nullable=False, server_default=text("'{}'")),
    Column("subject", String(150), nullable=False, server_default=""),
    Column("upload_sha256", LargeBinary(32), nullable=False),
    Column("active_run_id", Uuid),
    Column("status", Text, nullable=False, server_default="active"),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("updated_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("row_version", BigInteger, nullable=False, server_default=text("1")),
    CheckConstraint("length(btrim(title)) > 0", name="documents_title_present"),
    CheckConstraint("octet_length(upload_sha256) = 32", name="documents_upload_sha256_length"),
    CheckConstraint("status IN ('active', 'deletion_pending')", name="documents_valid_status"),
    UniqueConstraint("course_id", "id", name="documents_course_id_key"),
    UniqueConstraint("course_id", "upload_sha256", name="documents_course_upload_sha256"),
)
Index("documents_course_listing_idx", documents.c.course_id, documents.c.created_at, documents.c.id)

document_versions = Table(
    "document_versions",
    courses.metadata,
    Column("id", Uuid, primary_key=True),
    Column("course_id", Uuid, nullable=False),
    Column("document_id", Uuid, nullable=False),
    Column("version_no", Integer, nullable=False),
    Column("original_name", String(255), nullable=False),
    Column("mime_type", String(120), nullable=False),
    Column("size_bytes", BigInteger, nullable=False),
    Column("sha256", LargeBinary(32), nullable=False),
    Column("storage_key", Text),
    Column("uploaded_by", Uuid, ForeignKey("app.users.id", ondelete="RESTRICT"), nullable=False),
    Column("created_at", DateTime(timezone=True), nullable=False, server_default=func.now()),
    Column("status", Text, nullable=False, server_default="uploaded"),
    Column("error_code", Text),
    ForeignKeyConstraint(
        ["course_id", "document_id"],
        ["app.documents.course_id", "app.documents.id"],
        ondelete="RESTRICT",
    ),
    UniqueConstraint("document_id", "version_no"),
    UniqueConstraint("course_id", "document_id", "id"),
    CheckConstraint("version_no > 0", name="document_versions_positive_version"),
    CheckConstraint("length(btrim(original_name)) > 0", name="document_versions_name_present"),
    CheckConstraint("length(btrim(mime_type)) > 0", name="document_versions_mime_present"),
    CheckConstraint("size_bytes BETWEEN 1 AND 30000000", name="document_versions_valid_size"),
    CheckConstraint("octet_length(sha256) = 32", name="document_versions_sha256_length"),
    CheckConstraint(
        "status IN ('uploaded', 'processing', 'ready', 'failed', 'purged')",
        name="document_versions_valid_status",
    ),
)

class DuplicateDocumentWarning(UserWarning):
    """Se descartó una carga porque los mismos bytes ya existen en la clase."""


def install_documents(conn: Connection) -> None:
    """Instala el almacenamiento y las operaciones autorizadas de documentos."""
    documents.create(conn, checkfirst=True)
    document_versions.create(conn, checkfirst=True)
    conn.exec_driver_sql(
        "ALTER TABLE app.document_versions ADD COLUMN IF NOT EXISTS storage_key text"
    )
    conn.exec_driver_sql(
        "DROP FUNCTION IF EXISTS app.register_document(uuid, text, text, bytea, text, text, text, text[])"
    )

    for table in (documents, document_versions):
        conn.exec_driver_sql(f"ALTER TABLE app.{table.name} ENABLE ROW LEVEL SECURITY")
        conn.exec_driver_sql(f"ALTER TABLE app.{table.name} FORCE ROW LEVEL SECURITY")

    conn.exec_driver_sql("DROP POLICY IF EXISTS visible_documents ON app.documents")
    conn.exec_driver_sql(
        """CREATE POLICY visible_documents ON app.documents FOR SELECT TO tutoria_api
        USING (status = 'active' AND app.has_course_role(course_id, ARRAY['student', 'coordinator']))"""
    )
    conn.exec_driver_sql("DROP POLICY IF EXISTS visible_document_versions ON app.document_versions")
    conn.exec_driver_sql(
        """CREATE POLICY visible_document_versions ON app.document_versions FOR SELECT TO tutoria_api
        USING (
            EXISTS (
                SELECT FROM app.documents AS d
                WHERE d.course_id = document_versions.course_id AND d.id = document_versions.document_id
            )
        )"""
    )
    conn.exec_driver_sql("GRANT SELECT ON app.documents, app.document_versions TO tutoria_api")

    conn.exec_driver_sql(
        """CREATE OR REPLACE FUNCTION app.register_document(
            cid uuid, filename text, content_type text, file_size bigint, digest bytea,
            document_title text, document_subject text, document_description text, document_authors text[]
        ) RETURNS TABLE (document_id uuid, storage_key text)
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
        AS $$
        DECLARE
            actor uuid := app.course_actor();
            doc_id uuid;
            file_id uuid := gen_random_uuid();
            file_key text;
        BEGIN
            PERFORM 1 FROM app.courses WHERE id = cid AND status = 'active' FOR SHARE;
            IF NOT FOUND OR NOT app.has_course_role(cid, ARRAY['student', 'coordinator']) THEN
                RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
            END IF;
            PERFORM 1 FROM app.users WHERE id = actor AND status = 'active' FOR SHARE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
            END IF;

            INSERT INTO app.documents (
                id, course_id, uploaded_by, title, subject, description, authors, upload_sha256
            ) VALUES (
                gen_random_uuid(), cid, actor, document_title, document_subject,
                document_description, document_authors, digest
            )
            ON CONFLICT (course_id, upload_sha256) DO NOTHING
            RETURNING id INTO doc_id;
            IF NOT FOUND THEN
                RETURN;
            END IF;

            file_key := 'documents-v1/' || cid || '/' || doc_id || '/' || file_id || '/original';
            INSERT INTO app.document_versions (
                id, course_id, document_id, version_no, original_name, mime_type,
                size_bytes, sha256, uploaded_by, storage_key
            ) VALUES (file_id, cid, doc_id, 1, filename, content_type, file_size, digest, actor, file_key);
            RETURN QUERY SELECT doc_id, file_key;
        END
        $$"""
    )
    conn.exec_driver_sql("DROP FUNCTION IF EXISTS app.download_document(uuid, uuid)")
    conn.exec_driver_sql(
        """CREATE OR REPLACE FUNCTION app.download_document(cid uuid, did uuid)
        RETURNS TABLE (original_name varchar, mime_type varchar, size_bytes bigint, storage_key text)
        LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
        AS $$
            SELECT v.original_name, v.mime_type, v.size_bytes, v.storage_key
            FROM app.documents AS d
            JOIN app.document_versions AS v
              ON v.course_id = d.course_id AND v.document_id = d.id
            WHERE d.course_id = cid AND d.id = did AND d.status = 'active'
              AND v.version_no = 1 AND v.status <> 'purged'
              AND v.storage_key IS NOT NULL
              AND app.has_course_role(cid, ARRAY['student', 'coordinator'])
        $$"""
    )
    conn.exec_driver_sql(
        """CREATE OR REPLACE FUNCTION app.delete_document(cid uuid, did uuid)
        RETURNS boolean
        LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
        AS $$
        DECLARE
            actor uuid := app.course_actor();
            uploader uuid;
        BEGIN
            PERFORM 1 FROM app.courses WHERE id = cid AND status = 'active' FOR UPDATE;
            IF NOT FOUND OR NOT app.has_course_role(cid, ARRAY['student', 'coordinator']) THEN
                RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
            END IF;

            PERFORM 1 FROM app.users WHERE id = actor AND status = 'active' FOR SHARE;
            IF NOT FOUND THEN
                RAISE EXCEPTION 'NOT_AUTHORIZED' USING ERRCODE = '42501';
            END IF;

            SELECT d.uploaded_by INTO uploader
            FROM app.documents AS d
            WHERE d.course_id = cid AND d.id = did
              AND NOT EXISTS (
                  SELECT FROM app.deletion_requests AS r
                  WHERE r.completed_at IS NULL AND (
                      (r.scope = 'document' AND r.subject_id = d.id)
                      OR (r.scope = 'account' AND r.subject_id = d.uploaded_by)
                  )
              )
            FOR UPDATE;
            IF NOT FOUND THEN
                RETURN false;
            END IF;
            IF uploader IS DISTINCT FROM actor AND NOT app.has_course_role(cid, ARRAY['coordinator']) THEN
                RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
            END IF;

            WITH receipt AS (
                INSERT INTO app.deletion_requests
                    (id, scope, subject_id, requested_at, completed_at)
                VALUES (gen_random_uuid(), 'document', did, clock_timestamp(), clock_timestamp())
                ON CONFLICT (scope, subject_id) DO NOTHING RETURNING id
            )
            INSERT INTO app.deletion_ledger (id) SELECT id FROM receipt;
            UPDATE app.documents SET active_run_id = NULL WHERE course_id = cid AND id = did;
            -- Las FK eliminan contenido y derivados al borrar la fila de archivo.
            DELETE FROM app.document_versions WHERE course_id = cid AND document_id = did;
            DELETE FROM app.documents WHERE course_id = cid AND id = did;
            UPDATE app.courses SET corpus_revision = corpus_revision + 1 WHERE id = cid;
            RETURN true;
        END
        $$"""
    )
    signatures = (
        "app.register_document(uuid, text, text, bigint, bytea, text, text, text, text[]), "
        "app.download_document(uuid, uuid), app.delete_document(uuid, uuid)"
    )
    conn.exec_driver_sql(f"REVOKE ALL ON FUNCTION {signatures} FROM PUBLIC")
    conn.exec_driver_sql(f"GRANT EXECUTE ON FUNCTION {signatures} TO tutoria_api")


def register_upload(
    conn: Connection,
    *,
    course_id: UUID,
    filename: str,
    data: bytes,
    mime_type: str,
    subject: str = "",
    title: str | None = None,
    description: str = "",
    authors: list[str] | None = None,
    warn_on_duplicate: bool = True,
) -> UUID | None:
    """Crea un documento independiente o avisa y devuelve None ante un duplicado."""
    lock_file_writes(conn)
    original = func.app.register_document(
        course_id,
        filename,
        mime_type,
        len(data),
        sha256(data).digest(),
        title or filename,
        subject,
        description,
        cast(authors or [], ARRAY(Text)),
    ).table_valued("document_id", "storage_key")
    row = conn.execute(select(original)).one_or_none()
    if row is None:
        if warn_on_duplicate:
            warnings.warn(
                f"Archivo duplicado descartado: {filename!r}",
                DuplicateDocumentWarning,
                stacklevel=2,
            )
        return None
    write_file(row.storage_key, data)
    return row.document_id


def _document_metadata(course_id: UUID):
    return (
        select(
            documents,
            document_versions.c.original_name,
            document_versions.c.mime_type,
            document_versions.c.size_bytes,
            document_versions.c.status.label("processing_status"),
            document_versions.c.error_code,
        )
        .join(
            document_versions,
            (document_versions.c.document_id == documents.c.id)
            & (document_versions.c.course_id == documents.c.course_id)
            & (document_versions.c.version_no == 1),
        )
        .where(documents.c.course_id == course_id, document_versions.c.status != "purged")
    )


def get_document_metadata(
    conn: Connection, course_id: UUID, document_id: UUID
) -> RowMapping | None:
    statement = _document_metadata(course_id).where(documents.c.id == document_id)
    return conn.execute(statement).mappings().one_or_none()


def find_document_id_by_upload_hash(
    conn: Connection, course_id: UUID, digest: bytes
) -> UUID | None:
    statement = (
        _document_metadata(course_id)
        .with_only_columns(documents.c.id)
        .where(documents.c.status == "active", documents.c.upload_sha256 == digest)
    )
    return conn.execute(statement).scalar_one_or_none()


def list_documents(
    conn: Connection,
    course_id: UUID,
    *,
    limit: int,
    after: tuple[datetime, UUID] | None = None,
    lookahead: bool = False,
) -> list[RowMapping]:
    """Lista metadatos de documentos visibles, con cursor por fecha e identificador."""
    if not 1 <= limit <= 100:
        raise ValueError("limit debe estar entre 1 y 100")
    statement = (
        _document_metadata(course_id)
        .order_by(documents.c.created_at, documents.c.id)
        .limit(limit + int(lookahead))
    )
    if after is not None:
        statement = statement.where(tuple_(documents.c.created_at, documents.c.id) > tuple_(*after))
    return list(conn.execute(statement).mappings())


def download_document(
    conn: Connection,
    course_id: UUID,
    document_id: UUID,
) -> RowMapping | None:
    """Devuelve la referencia autorizada al archivo original."""
    original = func.app.download_document(course_id, document_id).table_valued(
        "original_name",
        "mime_type",
        "size_bytes",
        "storage_key",
    )
    return conn.execute(select(original)).mappings().one_or_none()


def delete_document(conn: Connection, course_id: UUID, document_id: UUID) -> bool:
    """Retira el documento y registra el borrado físico de sus archivos."""
    return conn.scalar(select(func.app.delete_document(course_id, document_id))) is True
