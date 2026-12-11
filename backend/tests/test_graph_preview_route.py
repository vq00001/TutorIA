from contextlib import contextmanager
from types import SimpleNamespace
from uuid import uuid4

import pymupdf
import requests
from fastapi.testclient import TestClient

from backend.api import app as http_api
from backend.api.routes import graph_preview
from backend.utilities.pdf_to_md import pdf_to_md


def _pdf_with_text_and_large_image_page():
    document = pymupdf.open()
    text_page = document.new_page()
    text_page.insert_text(
        (72, 72),
        "Este PDF sintético aporta texto seleccionable para proponer el grafo del curso.",
    )
    image_page = document.new_page(width=3456, height=2592)
    pixmap = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, 256, 192), 0)
    pixmap.clear_with(255)
    for y in range(0, 192, 24):
        for x in range(0, 256, 32):
            pixmap.set_pixel(x, y, (0, 0, 0))
    image_page.insert_image(image_page.rect, pixmap=pixmap)
    data = document.tobytes()
    document.close()
    return data


def test_preview_requires_coordinator_and_closes_transaction_before_model(monkeypatch):
    course_id = uuid4()
    token = "A" * 43
    state = {"open": False, "role": "coordinator", "status": "active", "calls": 0}

    @contextmanager
    def fake_transaction():
        state["open"] = True
        try:
            yield object()
        finally:
            state["open"] = False

    monkeypatch.setattr(graph_preview, "transaction", fake_transaction)
    monkeypatch.setattr(graph_preview, "resolve_user_config", lambda _, base: base)
    monkeypatch.setattr(graph_preview, "get_session_user", lambda _connection, _token: uuid4())
    monkeypatch.setattr(graph_preview, "set_user_context", lambda *_: None)
    monkeypatch.setattr(
        graph_preview,
        "get_member_course",
        lambda *_: SimpleNamespace(my_role=state["role"], status=state["status"]),
    )
    monkeypatch.setattr(graph_preview.Config, "from_env", lambda: SimpleNamespace(model_llm="test"))

    def fake_generate(sources, _config, *, target_concepts, include_prerequisites, remaining):
        assert not state["open"]
        assert remaining() > 0
        assert [source.source_id for source in sources] == ["apunte-1"]
        assert target_concepts == 5
        assert include_prerequisites is True
        state["calls"] += 1
        return graph_preview.GraphPreview.model_validate(
            {
                "model": "test",
                "inputs": [{"sourceId": "apunte-1", "title": "Apunte", "fragmentCount": 1}],
                "parameters": {"targetConcepts": 5, "includePrerequisites": True},
                "stages": {"consolidation": "completed", "prerequisites": "completed"},
                "nodes": [
                    {
                        "ref": "N1",
                        "label": "Integral doble",
                        "description": "Definición",
                        "sources": [],
                    }
                ],
                "edges": [],
                "merges": [],
            }
        )

    monkeypatch.setattr(graph_preview, "generate_graph_preview", fake_generate)
    client = TestClient(http_api.app)
    url = f"/api/v1/courses/{course_id}/knowledge-graph/preview"
    body = {
        "sources": [{"sourceId": "apunte-1", "title": "Apunte", "text": "Integral doble"}],
        "targetConcepts": 5,
        "includePrerequisites": True,
    }
    headers = {"Authorization": f"Bearer {token}"}

    assert client.post(url, json=body).status_code == 401
    state["role"] = "student"
    assert client.post(url, json=body, headers=headers).status_code == 403
    state["role"] = "coordinator"
    state["status"] = "archived"
    assert client.post(url, json=body, headers=headers).status_code == 403
    assert state["calls"] == 0

    state["status"] = "active"
    response = client.post(url, json=body, headers=headers)
    assert response.status_code == 200
    assert response.json()["data"]["nodes"][0]["label"] == "Integral doble"
    assert response.json()["data"]["parameters"] == {
        "targetConcepts": 5,
        "includePrerequisites": True,
    }
    assert state["calls"] == 1


def test_preview_rejects_large_or_duplicate_sources_before_generation(monkeypatch):
    monkeypatch.setattr(graph_preview, "transaction", lambda: None)
    client = TestClient(http_api.app)
    url = f"/api/v1/courses/{uuid4()}/knowledge-graph/preview"
    headers = {"Authorization": f"Bearer {'A' * 43}"}
    source = {"sourceId": "same", "title": "Apunte", "text": "Texto"}
    assert client.post(url, json={"sources": [source, source]}, headers=headers).status_code == 422
    oversized = {**source, "text": "x" * (graph_preview._MAX_TEXT_CHARS + 1)}
    assert client.post(url, json={"sources": [oversized]}, headers=headers).status_code == 422


def test_preview_maps_model_failures_without_exposing_text(monkeypatch):
    @contextmanager
    def fake_transaction():
        yield object()

    monkeypatch.setattr(graph_preview, "transaction", fake_transaction)
    monkeypatch.setattr(graph_preview, "resolve_user_config", lambda _, base: base)
    monkeypatch.setattr(graph_preview, "get_session_user", lambda *_: uuid4())
    monkeypatch.setattr(graph_preview, "set_user_context", lambda *_: None)
    monkeypatch.setattr(
        graph_preview,
        "get_member_course",
        lambda *_: SimpleNamespace(my_role="coordinator", status="active"),
    )
    monkeypatch.setattr(graph_preview.Config, "from_env", lambda: SimpleNamespace(model_llm="test"))
    client = TestClient(http_api.app)
    url = f"/api/v1/courses/{uuid4()}/knowledge-graph/preview"
    body = {"sources": [{"sourceId": "x", "title": "x", "text": "material privado"}]}
    headers = {"Authorization": f"Bearer {'A' * 43}"}

    for error, expected_status in [
        (requests.exceptions.ConnectionError("material privado"), 503),
        (requests.exceptions.Timeout("material privado"), 504),
        (ValueError("material privado"), 502),
    ]:

        def fail(*_args, error=error, **_kwargs):
            raise error

        monkeypatch.setattr(graph_preview, "generate_graph_preview", fail)
        response = client.post(url, json=body, headers=headers)
        assert response.status_code == expected_status
        assert "material privado" not in response.text


def test_preview_accepts_pdf_and_passes_converted_text_to_graph_generator(monkeypatch):
    course_id = uuid4()
    token = "A" * 43

    @contextmanager
    def fake_transaction():
        yield object()

    monkeypatch.setattr(graph_preview, "transaction", fake_transaction)
    monkeypatch.setattr(graph_preview, "resolve_user_config", lambda _, base: base)
    monkeypatch.setattr(graph_preview, "get_session_user", lambda *_: uuid4())
    monkeypatch.setattr(graph_preview, "set_user_context", lambda *_: None)
    monkeypatch.setattr(
        graph_preview,
        "get_member_course",
        lambda *_: SimpleNamespace(my_role="coordinator", status="active"),
    )
    monkeypatch.setattr(graph_preview.Config, "from_env", lambda: SimpleNamespace(model_llm="test"))

    def fake_convert(data):
        assert data.startswith(b"%PDF-")
        return "Este texto convertido contiene texto seleccionable para proponer el grafo."

    monkeypatch.setattr(pdf_to_md, "pdf_bytes_to_markdown", fake_convert)

    def fake_generate(sources, _config, *, target_concepts, include_prerequisites, remaining):
        assert sources[0].title == "apuntes.pdf"
        assert "texto seleccionable" in sources[0].text
        assert target_concepts == 5
        assert include_prerequisites is True
        assert remaining() > 0
        return graph_preview.GraphPreview.model_validate(
            {
                "model": "test",
                "inputs": [
                    {"sourceId": "uploaded-pdf", "title": "apuntes.pdf", "fragmentCount": 1}
                ],
                "parameters": {"targetConcepts": 5, "includePrerequisites": True},
                "stages": {"consolidation": "completed", "prerequisites": "completed"},
                "nodes": [],
                "edges": [],
                "merges": [],
            }
        )

    monkeypatch.setattr(graph_preview, "generate_graph_preview", fake_generate)
    client = TestClient(http_api.app)
    response = client.post(
        f"/api/v1/courses/{course_id}/knowledge-graph/preview-pdf",
        files={"file": ("apuntes.pdf", _pdf_with_text_and_large_image_page(), "application/pdf")},
        data={"targetConcepts": "5"},
        headers={"Authorization": f"Bearer {token}"},
    )

    assert response.status_code == 200
    assert response.json()["data"]["inputs"][0]["title"] == "apuntes.pdf"


def test_preview_uses_active_document_chunks_and_checks_real_length(monkeypatch):
    course_id, document_id = uuid4(), uuid4()
    state = {"open": False, "length": 20, "ready": True, "calls": 0}

    @contextmanager
    def fake_transaction():
        state["open"] = True
        try:
            yield object()
        finally:
            state["open"] = False

    monkeypatch.setattr(graph_preview, "transaction", fake_transaction)
    monkeypatch.setattr(graph_preview, "resolve_user_config", lambda _, base: base)
    monkeypatch.setattr(graph_preview, "get_session_user", lambda *_: uuid4())
    monkeypatch.setattr(graph_preview, "set_user_context", lambda *_: None)
    monkeypatch.setattr(graph_preview, "get_member_course",
                        lambda *_: SimpleNamespace(my_role="coordinator", status="active"))

    def chunks(connection, cid, did):
        assert state["open"]
        assert (cid, did) == (course_id, document_id)
        return [{"title": "apuntes.pdf", "text_length": state["length"],
                 "ordinal": 0, "section_path": ["Tema"], "text": "Texto procesado",
                 "token_estimate": 4}] if state["ready"] else []

    def generate(sources, **kwargs):
        assert not state["open"]
        assert sources[0].source_id == str(document_id)
        assert sources[0].fragments[0].text == "Texto procesado"
        state["calls"] += 1
        return graph_preview.PreviewResponse(data=graph_preview.GraphPreview.model_validate({
            "model": "test", "inputs": [], "nodes": [], "edges": [], "merges": [],
            "parameters": {"targetConcepts": None, "includePrerequisites": False},
            "stages": {"consolidation": "skipped", "prerequisites": "skipped"},
        }))

    monkeypatch.setattr(graph_preview, "get_graph_document_chunks", chunks)
    monkeypatch.setattr(graph_preview, "_generate_preview", generate)
    client = TestClient(http_api.app)
    url = f"/api/v1/courses/{course_id}/knowledge-graph/preview"
    headers = {"Authorization": f"Bearer {'A' * 43}"}
    body = {"documentIds": [str(document_id)]}
    assert client.post(url, json=body, headers=headers).status_code == 200
    state["length"] = graph_preview._MAX_TEXT_CHARS + 1
    assert client.post(url, json=body, headers=headers).status_code == 422
    state["ready"] = False
    assert client.post(url, json=body, headers=headers).status_code == 422
    assert state["calls"] == 1
