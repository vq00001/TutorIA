"""Shared PostgreSQL fixture. Test writes are rolled back."""

import os

import pytest
from sqlalchemy import create_engine

from backend.storage import file_storage
from db.connection import compose_database_url


@pytest.fixture
def postgres(tmp_path, monkeypatch):
    url = os.environ.get("TUTORIA_TEST_ADMIN_URL")
    if not url and os.environ.get("POSTGRES_HOST"):
        url = compose_database_url()
    if not url:
        pytest.skip("Set TUTORIA_TEST_ADMIN_URL to a local initialized PostgreSQL database")
    monkeypatch.setattr(file_storage, "FILES_DIR", tmp_path)
    engine = create_engine(url, hide_parameters=True)
    try:
        with engine.connect() as connection, connection.begin() as transaction:
            try:
                yield connection
            finally:
                transaction.rollback()
    finally:
        engine.dispose()
