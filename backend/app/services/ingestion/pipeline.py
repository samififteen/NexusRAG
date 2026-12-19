"""Document ingestion pipeline: extract -> normalize -> chunk -> embed -> index."""
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.logging import get_logger
from app.database.session import SessionLocal
from app.models import Document, DocumentChunk
from app.services.chunking import chunk_sections
from app.services.embeddings import get_embedder
from app.services.extraction import extract_sections
from app.services.ingestion.storage import resolve_stored_path
from app.services.retrieval.vector_store import get_vector_store
from app.utils.text import truncate

logger = get_logger(__name__)


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _mark_failed(db: Session, document_id: str, message: str) -> None:
    db.rollback()
    document = db.get(Document, document_id)
    if document is None:
        return
    document.status = "failed"
    document.error_message = truncate(message, 900)
    document.chunk_count = 0
    document.processing_completed_at = _utcnow()
    db.commit()


def process_document_record(db: Session, document_id: str) -> bool:
    """Process one document synchronously. Returns True on success."""
    settings = get_settings()
    document = db.get(Document, document_id)
    if document is None:
        logger.warning("ingestion_document_missing", extra={"document_id": document_id})
        return False

    document.status = "processing"
    document.error_message = None
    document.processing_started_at = _utcnow()
    document.processing_completed_at = None
    db.commit()

    kb_id = document.kb_id
    workspace_id = document.workspace_id
    file_ext = document.file_ext
    stored_path = document.stored_path
    started = _utcnow()
    logger.info(
        "ingestion_started",
        extra={"document_id": document_id, "kb_id": kb_id, "ext": file_ext},
    )

    try:
        store = get_vector_store()
        # Remove previous chunks/vectors first so reprocessing is idempotent.
        store.delete_document(kb_id, document_id)
        old_chunks = db.scalars(select(DocumentChunk).where(DocumentChunk.document_id == document_id)).all()
        for chunk in old_chunks:
            db.delete(chunk)
        db.commit()

        path = resolve_stored_path(stored_path, settings)
        sections = extract_sections(path, file_ext)
        chunks = chunk_sections(sections, settings.CHUNK_SIZE_WORDS, settings.CHUNK_OVERLAP_WORDS)
        if not chunks:
            raise RuntimeError("The document produced no chunks.")

        embedder = get_embedder(settings)
        vectors = embedder.embed_documents([chunk.content for chunk in chunks])
        if len(vectors) != len(chunks):
            raise RuntimeError("Embedding count does not match chunk count.")

        created_at = _utcnow()
        models = [
            DocumentChunk(
                document_id=document_id,
                kb_id=kb_id,
                workspace_id=workspace_id,
                chunk_index=chunk.chunk_index,
                content=chunk.content,
                token_count=chunk.token_count,
                page_number=chunk.page_number,
                source_location=chunk.source_location,
                embedding_model=embedder.model_name,
                created_at=created_at,
            )
            for chunk in chunks
        ]
        db.add_all(models)
        db.flush()

        metadatas = []
        for chunk, model in zip(chunks, models, strict=True):
            # `model.id` is generated during flush and used as the vector id.
            _ = model.id
            metadata: dict = {
                "document_id": document_id,
                "kb_id": kb_id,
                "workspace_id": workspace_id,
                "file_name": document.file_name,
                "chunk_index": chunk.chunk_index,
                "created_at": created_at.isoformat(),
                "embedding_model": embedder.model_name,
            }
            if chunk.page_number is not None:
                metadata["page_number"] = int(chunk.page_number)
            if chunk.source_location:
                metadata["source_location"] = chunk.source_location
            metadatas.append(metadata)

        store.upsert(
            kb_id,
            [model.id for model in models],
            vectors,
            [chunk.content for chunk in chunks],
            metadatas,
        )

        document = db.get(Document, document_id)
        if document is None:
            raise RuntimeError("Document was deleted during processing.")
        pages = [section.page_number for section in sections if section.page_number is not None]
        document.page_count = max(pages) if pages else None
        document.chunk_count = len(models)
        document.status = "completed"
        document.error_message = None
        document.processing_completed_at = _utcnow()
        db.commit()
        logger.info(
            "ingestion_completed",
            extra={
                "document_id": document_id,
                "kb_id": kb_id,
                "chunks": len(models),
                "duration_ms": round((_utcnow() - started).total_seconds() * 1000, 2),
            },
        )
        return True
    except Exception as exc:
        logger.exception("ingestion_failed", extra={"document_id": document_id, "kb_id": kb_id})
        try:
            get_vector_store().delete_document(kb_id, document_id)
        except Exception as cleanup_exc:
            logger.warning("ingestion_vector_cleanup_failed", extra={"document_id": document_id, "error": str(cleanup_exc)})
        _mark_failed(db, document_id, str(exc) or "Document processing failed.")
        return False


def process_document_job(document_id: str) -> bool:
    """Entry point for background workers. Opens and closes its own DB session."""
    db = SessionLocal()
    try:
        return process_document_record(db, document_id)
    finally:
        db.close()
