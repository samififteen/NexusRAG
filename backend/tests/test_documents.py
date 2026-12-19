import fitz

from app.core.config import get_settings
from app.database.session import SessionLocal
from app.models import Document, DocumentChunk
from app.services.ingestion.storage import resolve_stored_path
from app.services.retrieval.vector_store import get_vector_store


def _headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_upload_ingestion_end_to_end_with_chunks_and_vectors(client, workspace, create_kb, upload_file):
    token = workspace["token"]
    kb = create_kb(token, workspace["workspace"]["id"])
    content = (
        "NexusRAG onboarding guide. New employees receive a laptop on their first day. "
        "The information security team provides access to the knowledge platform. "
        * 12
    )
    response = upload_file(token, kb["id"], "onboarding.txt", content)
    assert response.status_code == 201, response.text
    body = response.json()
    assert len(body["documents"]) == 1
    assert body["rejected"] == []
    created = body["documents"][0]
    assert created["status"] == "pending"  # response is built before the background job completes

    document = client.get(f"/api/documents/{created['id']}", headers=_headers(token)).json()
    assert document["status"] == "completed"
    assert document["chunk_count"] >= 2
    assert document["error_message"] is None
    assert document["processing_started_at"] and document["processing_completed_at"]

    chunks = client.get(f"/api/documents/{created['id']}/chunks", headers=_headers(token))
    assert chunks.status_code == 200
    chunk_list = chunks.json()
    assert len(chunk_list) == document["chunk_count"]
    assert any("laptop on their first day" in chunk["content"] for chunk in chunk_list)
    assert all(chunk["token_count"] > 0 for chunk in chunk_list)
    assert get_vector_store().count(kb["id"]) == len(chunk_list)

    # The stored file is downloadable through an authenticated endpoint.
    download = client.get(f"/api/documents/{created['id']}/file", headers=_headers(token))
    assert download.status_code == 200
    assert download.content.decode("utf-8") == content
    assert "attachment" in download.headers["content-disposition"]

    listed = client.get(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token)).json()
    assert listed["document_count"] == 1
    assert listed["completed_document_count"] == 1
    assert listed["chunk_count"] == len(chunk_list)


def test_duplicate_detection_by_content_hash(client, workspace, create_kb, upload_file):
    token = workspace["token"]
    kb = create_kb(token, workspace["workspace"]["id"])
    first = upload_file(token, kb["id"], "policy.txt", "Identical policy content.")
    assert first.status_code == 201 and first.json()["documents"]

    second = upload_file(token, kb["id"], "policy-copy.txt", "Identical policy content.")
    assert second.status_code == 201
    assert second.json()["documents"] == []
    rejected = second.json()["rejected"]
    assert len(rejected) == 1
    assert rejected[0]["code"] == "duplicate"
    assert "policy.txt" in rejected[0]["message"]

    # Identical content in a different knowledge base is allowed.
    other_kb = create_kb(token, workspace["workspace"]["id"], name="Other KB")
    third = upload_file(token, other_kb["id"], "policy.txt", "Identical policy content.")
    assert third.status_code == 201
    assert len(third.json()["documents"]) == 1


def test_upload_validation_rejects_bad_types_empty_and_multiple_errors(client, workspace, create_kb):
    token = workspace["token"]
    kb = create_kb(token, workspace["workspace"]["id"])
    response = client.post(
        f"/api/documents/upload?kb_id={kb['id']}",
        headers=_headers(token),
        files=[
            ("files", ("good.txt", b"Valid text content for indexing.", "text/plain")),
            ("files", ("malware.exe", b"MZ binary", "application/octet-stream")),
            ("files", ("empty.txt", b"", "text/plain")),
        ],
    )
    assert response.status_code == 201
    body = response.json()
    assert len(body["documents"]) == 1 and body["documents"][0]["file_name"] == "good.txt"
    codes = {item["file_name"]: item["code"] for item in body["rejected"]}
    assert codes["malware.exe"] == "unsupported_file"
    assert codes["empty.txt"] == "validation_error"

    no_kb = client.post(
        "/api/documents/upload?kb_id=does-not-exist",
        headers=_headers(token),
        files=[("files", ("a.txt", b"text", "text/plain"))],
    )
    assert no_kb.status_code == 404


def test_file_size_limit(client, workspace, create_kb, upload_file, monkeypatch):
    token = workspace["token"]
    kb = create_kb(token, workspace["workspace"]["id"])
    monkeypatch.setattr(get_settings(), "MAX_UPLOAD_SIZE_MB", 0)
    response = upload_file(token, kb["id"], "small.txt", "small file")
    assert response.status_code == 201
    assert response.json()["documents"] == []
    assert response.json()["rejected"][0]["code"] == "file_too_large"


def test_failed_processing_and_reprocess(client, workspace, create_kb, upload_file):
    token = workspace["token"]
    kb = create_kb(token, workspace["workspace"]["id"])
    response = upload_file(token, kb["id"], "broken.pdf", b"this is definitely not a pdf", "application/pdf")
    assert response.status_code == 201
    document_id = response.json()["documents"][0]["id"]

    failed = client.get(f"/api/documents/{document_id}", headers=_headers(token)).json()
    assert failed["status"] == "failed"
    assert "Could not open PDF" in failed["error_message"]
    assert failed["chunk_count"] == 0
    assert get_vector_store().count(kb["id"]) == 0

    # Replace the stored file with a valid PDF and reprocess it.
    db = SessionLocal()
    try:
        row = db.get(Document, document_id)
        path = resolve_stored_path(row.stored_path)
    finally:
        db.close()
    pdf = fitz.open()
    page = pdf.new_page()
    page.insert_text((72, 72), "Recovered document: the support team answers questions within one business day.")
    path.write_bytes(pdf.tobytes())
    pdf.close()

    reprocessed = client.post(f"/api/documents/{document_id}/reprocess", headers=_headers(token))
    assert reprocessed.status_code == 200, reprocessed.text
    recovered = client.get(f"/api/documents/{document_id}", headers=_headers(token)).json()
    assert recovered["status"] == "completed"
    assert recovered["error_message"] is None
    assert recovered["chunk_count"] >= 1
    assert recovered["page_count"] == 1
    assert get_vector_store().count(kb["id"]) == recovered["chunk_count"]

    db = SessionLocal()
    try:
        chunks = db.query(DocumentChunk).filter(DocumentChunk.document_id == document_id).all()
        assert all(chunk.page_number == 1 for chunk in chunks)
        assert all(chunk.source_location == "page 1" for chunk in chunks)
        assert all(chunk.embedding_model == "test-hash-embeddings" for chunk in chunks)
    finally:
        db.close()


def test_delete_document_and_list_filters(client, workspace, create_kb, upload_file):
    token = workspace["token"]
    kb = create_kb(token, workspace["workspace"]["id"])
    first = upload_file(token, kb["id"], "alpha-notes.txt", "Alpha project notes about budgets.").json()["documents"][0]
    second = upload_file(token, kb["id"], "beta-report.txt", "Beta report about hiring plans.").json()["documents"][0]

    listed = client.get(f"/api/documents?kb_id={kb['id']}", headers=_headers(token)).json()
    assert {doc["id"] for doc in listed} == {first["id"], second["id"]}
    assert all(doc["kb_name"] == kb["name"] for doc in listed)

    searched = client.get(f"/api/documents?workspace_id={workspace['workspace']['id']}&q=alpha", headers=_headers(token)).json()
    assert [doc["id"] for doc in searched] == [first["id"]]

    completed = client.get(f"/api/documents?workspace_id={workspace['workspace']['id']}&status=completed", headers=_headers(token)).json()
    assert len(completed) == 2
    none_pending = client.get(f"/api/documents?workspace_id={workspace['workspace']['id']}&status=failed", headers=_headers(token)).json()
    assert none_pending == []

    deleted = client.delete(f"/api/documents/{first['id']}", headers=_headers(token))
    assert deleted.status_code == 204
    assert client.get(f"/api/documents/{first['id']}", headers=_headers(token)).status_code == 404
    assert client.get(f"/api/documents/{second['id']}", headers=_headers(token)).status_code == 200
    assert get_vector_store().count(kb["id"]) > 0


def test_delete_kb_removes_documents_and_vectors(client, workspace, create_kb, upload_file):
    token = workspace["token"]
    kb = create_kb(token, workspace["workspace"]["id"])
    upload_file(token, kb["id"], "a.txt", "Knowledge base content to remove.")
    assert get_vector_store().count(kb["id"]) > 0

    deleted = client.delete(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token))
    assert deleted.status_code == 204
    assert client.get(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token)).status_code == 404
    assert get_vector_store().count(kb["id"]) == 0


def test_kb_name_conflict_and_search(client, workspace, create_kb):
    token = workspace["token"]
    ws_id = workspace["workspace"]["id"]
    first = create_kb(token, ws_id, name="HR Policies")
    second = create_kb(token, ws_id, name="Engineering")
    conflict = client.post(
        "/api/knowledge-bases", headers=_headers(token), json={"workspace_id": ws_id, "name": "hr policies"}
    )
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["code"] == "kb_name_taken"
    found = client.get(f"/api/knowledge-bases?workspace_id={ws_id}&q=HR", headers=_headers(token)).json()
    assert [kb["id"] for kb in found] == [first["id"]]
    updated = client.patch(
        f"/api/knowledge-bases/{second['id']}", headers=_headers(token), json={"name": "HR Policies"}
    )
    assert updated.status_code == 409
