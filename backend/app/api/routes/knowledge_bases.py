from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.deps import MANAGER_ROLES, get_current_user, get_knowledge_base_access, get_workspace_access
from app.core.cache import cache_delete_prefix
from app.core.logging import get_logger
from app.database.session import get_db
from app.models import Document, KnowledgeBase, User
from app.schemas.knowledge_base import KnowledgeBaseCreate, KnowledgeBaseResponse, KnowledgeBaseUpdate
from app.services.ingestion.storage import get_storage
from app.services.retrieval.vector_store import get_vector_store

router = APIRouter(prefix="/knowledge-bases", tags=["knowledge-bases"])
logger = get_logger(__name__)


def _stats(db: Session, kb_ids: list[str]) -> dict[str, dict]:
    if not kb_ids:
        return {}
    rows = db.execute(
        select(
            Document.kb_id,
            func.count(Document.id),
            func.coalesce(func.sum(Document.size_bytes), 0),
            func.coalesce(func.sum(Document.chunk_count), 0),
        ).where(Document.kb_id.in_(kb_ids)).group_by(Document.kb_id)
    ).all()
    stats = {
        kb_id: {"document_count": int(count), "total_size_bytes": int(size), "chunk_count": int(chunks)}
        for kb_id, count, size, chunks in rows
    }
    for kb_id in kb_ids:
        stats.setdefault(kb_id, {"document_count": 0, "total_size_bytes": 0, "chunk_count": 0})
    status_rows = db.execute(
        select(Document.kb_id, Document.status, func.count(Document.id))
        .where(Document.kb_id.in_(kb_ids))
        .group_by(Document.kb_id, Document.status)
    ).all()
    for kb_id, doc_status, count in status_rows:
        stats[kb_id][f"{doc_status}_document_count"] = int(count)
    return stats


def _to_response(kb: KnowledgeBase, stats: dict) -> KnowledgeBaseResponse:
    return KnowledgeBaseResponse(
        id=kb.id,
        workspace_id=kb.workspace_id,
        name=kb.name,
        description=kb.description,
        created_by_id=kb.created_by_id,
        created_at=kb.created_at,
        updated_at=kb.updated_at,
        document_count=stats.get("document_count", 0),
        completed_document_count=stats.get("completed_document_count", 0),
        failed_document_count=stats.get("failed_document_count", 0),
        processing_document_count=stats.get("processing_document_count", 0) + stats.get("pending_document_count", 0),
        chunk_count=stats.get("chunk_count", 0),
        total_size_bytes=stats.get("total_size_bytes", 0),
    )


@router.get("", response_model=list[KnowledgeBaseResponse])
def list_knowledge_bases(
    workspace_id: str,
    q: str | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, workspace_id, user)
    stmt = select(KnowledgeBase).where(KnowledgeBase.workspace_id == workspace_id)
    if q and q.strip():
        pattern = f"%{q.strip()}%"
        stmt = stmt.where(KnowledgeBase.name.ilike(pattern) | KnowledgeBase.description.ilike(pattern))
    kbs = db.scalars(stmt.order_by(KnowledgeBase.updated_at.desc())).all()
    stats = _stats(db, [kb.id for kb in kbs])
    return [_to_response(kb, stats.get(kb.id, {})) for kb in kbs]


@router.post("", response_model=KnowledgeBaseResponse, status_code=status.HTTP_201_CREATED)
def create_knowledge_base(
    payload: KnowledgeBaseCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, payload.workspace_id, user)
    duplicate = db.scalar(
        select(KnowledgeBase.id).where(
            KnowledgeBase.workspace_id == payload.workspace_id,
            func.lower(KnowledgeBase.name) == payload.name.lower(),
        )
    )
    if duplicate is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "kb_name_taken", "message": "A knowledge base with this name already exists in the workspace."},
        )
    kb = KnowledgeBase(
        workspace_id=payload.workspace_id,
        name=payload.name,
        description=payload.description,
        created_by_id=user.id,
    )
    db.add(kb)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "kb_name_taken", "message": "A knowledge base with this name already exists in the workspace."},
        ) from exc
    db.refresh(kb)
    cache_delete_prefix(f"analytics:{payload.workspace_id}:")
    return _to_response(kb, {})


@router.get("/{kb_id}", response_model=KnowledgeBaseResponse)
def get_knowledge_base(kb_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    kb, _, _ = get_knowledge_base_access(db, kb_id, user.id)
    return _to_response(kb, _stats(db, [kb.id]).get(kb.id, {}))


@router.patch("/{kb_id}", response_model=KnowledgeBaseResponse)
def update_knowledge_base(
    kb_id: str,
    payload: KnowledgeBaseUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    kb, _, _ = get_knowledge_base_access(db, kb_id, user.id)
    if payload.name is not None:
        duplicate = db.scalar(
            select(KnowledgeBase.id).where(
                KnowledgeBase.workspace_id == kb.workspace_id,
                func.lower(KnowledgeBase.name) == payload.name.lower(),
                KnowledgeBase.id != kb.id,
            )
        )
        if duplicate is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={"code": "kb_name_taken", "message": "A knowledge base with this name already exists in the workspace."},
            )
        kb.name = payload.name
    if payload.description is not None:
        kb.description = payload.description
    db.add(kb)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "kb_name_taken", "message": "A knowledge base with this name already exists in the workspace."},
        ) from exc
    db.refresh(kb)
    cache_delete_prefix(f"analytics:{kb.workspace_id}:")
    return _to_response(kb, _stats(db, [kb.id]).get(kb.id, {}))


@router.delete("/{kb_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_knowledge_base(kb_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    kb, _, role = get_knowledge_base_access(db, kb_id, user.id)
    if role not in MANAGER_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "forbidden", "message": "Workspace owner or admin access is required to delete a knowledge base."},
        )
    storage = get_storage()
    documents = db.scalars(select(Document).where(Document.kb_id == kb_id)).all()
    for document in documents:
        storage.delete(document.stored_path)
    try:
        get_vector_store().delete_kb(kb_id)
    except Exception as exc:
        logger.warning("kb_vector_cleanup_failed", extra={"kb_id": kb_id, "error": str(exc)})
    workspace_id = kb.workspace_id
    db.delete(kb)
    db.commit()
    cache_delete_prefix(f"analytics:{workspace_id}:")
    return None
