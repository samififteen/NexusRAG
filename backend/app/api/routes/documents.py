
from fastapi import APIRouter, BackgroundTasks, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_user,
    get_document_access,
    get_knowledge_base_access,
    get_workspace_access,
)
from app.core.cache import cache_delete_prefix
from app.core.config import get_settings
from app.core.exceptions import FileTooLargeError, NexusError
from app.core.logging import get_logger
from app.database.session import get_db
from app.models import Document, DocumentChunk, KnowledgeBase, User
from app.models.user import new_id
from app.schemas.document import DocumentResponse, DocumentUploadResponse
from app.services.ingestion.storage import get_storage, resolve_stored_path
from app.services.ingestion.validation import clean_file_name, validate_upload
from app.services.retrieval.vector_store import get_vector_store
from app.workers.dispatch import enqueue_document_processing

router = APIRouter(prefix="/documents", tags=["documents"])
logger = get_logger(__name__)


def _to_response(document: Document, kb_name: str | None = None) -> DocumentResponse:
    data = DocumentResponse.model_validate(document)
    data.kb_name = kb_name
    return data


@router.get("", response_model=list[DocumentResponse])
def list_documents(
    workspace_id: str | None = None,
    kb_id: str | None = None,
    q: str | None = None,
    doc_status: str | None = Query(default=None, alias="status"),
    limit: int = Query(default=200, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    kb_names: dict[str, str] = {}
    if kb_id:
        kb, workspace, _ = get_knowledge_base_access(db, kb_id, user.id)
        if workspace_id and workspace_id != workspace.id:
            raise HTTPException(status_code=400, detail={"code": "invalid_workspace", "message": "Document filter does not match."})
        workspace_id = workspace.id
        kb_names[kb.id] = kb.name
    elif workspace_id:
        get_workspace_access(db, workspace_id, user)
    else:
        raise HTTPException(status_code=422, detail={"code": "workspace_required", "message": "workspace_id or kb_id is required."})

    stmt = select(Document).where(Document.workspace_id == workspace_id)
    if kb_id:
        stmt = stmt.where(Document.kb_id == kb_id)
    if doc_status:
        if doc_status not in {"pending", "processing", "completed", "failed"}:
            raise HTTPException(status_code=422, detail={"code": "invalid_status", "message": "Invalid document status filter."})
        stmt = stmt.where(Document.status == doc_status)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(Document.file_name.ilike(pattern))
    documents = db.scalars(stmt.order_by(Document.created_at.desc()).limit(limit)).all()

    missing_kb_ids = {doc.kb_id for doc in documents} - set(kb_names)
    if missing_kb_ids:
        for kb in db.scalars(select(KnowledgeBase).where(KnowledgeBase.id.in_(missing_kb_ids))).all():
            kb_names[kb.id] = kb.name
    return [_to_response(doc, kb_names.get(doc.kb_id)) for doc in documents]


async def _read_limited(file: UploadFile, max_bytes: int) -> bytes:
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(1024 * 1024)
        if not chunk:
            break
        total += len(chunk)
        if total > max_bytes:
            raise FileTooLargeError(f"File is too large. The maximum upload size is {max_bytes // (1024 * 1024)} MB.")
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("/upload", response_model=DocumentUploadResponse, status_code=status.HTTP_201_CREATED)
async def upload_documents(
    background_tasks: BackgroundTasks,
    kb_id: str = Query(...),
    files: list[UploadFile] = File(...),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    from app.services.ingestion.storage import LocalStorage

    kb, workspace, _ = get_knowledge_base_access(db, kb_id, user.id)
    settings = get_settings()
    storage = LocalStorage(settings)
    accepted: list[DocumentResponse] = []
    rejected: list[dict] = []

    for upload in files:
        original_name = upload.filename or "unnamed"
        try:
            try:
                clean_name = clean_file_name(original_name)
                # Validate the extension before reading the body.
                validate_upload(clean_name, 1, settings)
            except NexusError as exc:
                rejected.append({"file_name": original_name, "code": exc.code, "message": exc.message})
                continue
            try:
                data = await _read_limited(upload, settings.max_upload_bytes)
            except FileTooLargeError as exc:
                rejected.append({"file_name": clean_name, "code": exc.code, "message": exc.message})
                continue
            try:
                clean_name, ext, mime_type = validate_upload(upload.filename, len(data), settings)
            except NexusError as exc:
                rejected.append({"file_name": original_name, "code": exc.code, "message": exc.message})
                continue

            import hashlib

            digest = hashlib.sha256(data).hexdigest()
            duplicate = db.scalar(
                select(Document).where(Document.kb_id == kb.id, Document.content_hash == digest)
            )
            if duplicate is not None:
                rejected.append(
                    {
                        "file_name": clean_name,
                        "code": "duplicate",
                        "message": f"This file is identical to '{duplicate.file_name}', which already exists in this knowledge base.",
                    }
                )
                continue

            document_id = new_id()
            stored_path = storage.save_bytes(workspace.id, document_id, ext, data)
            document = Document(
                id=document_id,
                kb_id=kb.id,
                workspace_id=workspace.id,
                uploaded_by_id=user.id,
                file_name=clean_name,
                stored_path=stored_path,
                file_ext=ext,
                mime_type=mime_type,
                size_bytes=len(data),
                content_hash=digest,
                status="pending",
            )
            db.add(document)
            try:
                db.commit()
            except IntegrityError:
                db.rollback()
                storage.delete(stored_path)
                rejected.append(
                    {"file_name": clean_name, "code": "duplicate", "message": "This file already exists in this knowledge base."}
                )
                continue
            db.refresh(document)
            enqueue_document_processing(document.id, background_tasks)
            accepted.append(_to_response(document, kb.name))
            logger.info(
                "document_uploaded",
                extra={"document_id": document.id, "kb_id": kb.id, "file_name": clean_name, "size_bytes": len(data)},
            )
        except Exception:
            logger.exception("document_upload_failed", extra={"kb_id": kb.id, "file_name": original_name})
            rejected.append({"file_name": original_name, "code": "upload_failed", "message": "The file could not be stored."})
        finally:
            await upload.close()

    if accepted:
        cache_delete_prefix(f"analytics:{workspace.id}:")
    return DocumentUploadResponse(documents=accepted, rejected=rejected)


@router.get("/{document_id}", response_model=DocumentResponse)
def get_document(document_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    document, _, _ = get_document_access(db, document_id, user.id)
    kb = db.get(KnowledgeBase, document.kb_id)
    return _to_response(document, kb.name if kb else None)


@router.get("/{document_id}/file")
def download_document(document_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    document, _, _ = get_document_access(db, document_id, user.id)
    try:
        path = resolve_stored_path(document.stored_path)
    except NexusError as exc:
        raise HTTPException(
            status_code=404, detail={"code": "file_missing", "message": "The stored file is not available."}
        ) from exc
    if not path.is_file():
        raise HTTPException(status_code=404, detail={"code": "file_missing", "message": "The stored file is not available."})
    disposition = "inline" if document.file_ext == "pdf" else "attachment"
    return FileResponse(
        path,
        media_type=document.mime_type,
        filename=document.file_name,
        content_disposition_type=disposition,
    )


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_document(document_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    document, workspace, _ = get_document_access(db, document_id, user.id)
    kb_id = document.kb_id
    stored_path = document.stored_path
    try:
        get_vector_store().delete_document(kb_id, document_id)
    except Exception as exc:
        logger.warning("document_vector_cleanup_failed", extra={"document_id": document_id, "error": str(exc)})
    db.delete(document)
    db.commit()
    get_storage().delete(stored_path)
    cache_delete_prefix(f"analytics:{workspace.id}:")
    return None


@router.post("/{document_id}/reprocess", response_model=DocumentResponse)
def reprocess_document(
    document_id: str,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    document, workspace, _ = get_document_access(db, document_id, user.id)
    if document.status == "processing":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "already_processing", "message": "This document is already being processed."},
        )
    document.status = "pending"
    document.error_message = None
    document.processing_started_at = None
    document.processing_completed_at = None
    db.add(document)
    db.commit()
    db.refresh(document)
    enqueue_document_processing(document.id, background_tasks)
    cache_delete_prefix(f"analytics:{workspace.id}:")
    kb = db.get(KnowledgeBase, document.kb_id)
    return _to_response(document, kb.name if kb else None)


@router.get("/{document_id}/chunks")
def list_document_chunks(
    document_id: str,
    limit: int = Query(default=100, ge=1, le=500),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    document, _, _ = get_document_access(db, document_id, user.id)
    chunks = db.scalars(
        select(DocumentChunk)
        .where(DocumentChunk.document_id == document_id)
        .order_by(DocumentChunk.chunk_index.asc())
        .limit(limit)
    ).all()
    return [
        {
            "id": chunk.id,
            "chunk_index": chunk.chunk_index,
            "content": chunk.content,
            "page_number": chunk.page_number,
            "source_location": chunk.source_location,
            "token_count": chunk.token_count,
        }
        for chunk in chunks
    ]
