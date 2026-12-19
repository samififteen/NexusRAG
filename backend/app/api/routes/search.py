from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_workspace_access, validate_document_ids, validate_kb_ids
from app.core.exceptions import NexusError
from app.core.logging import get_logger
from app.database.session import get_db
from app.models import KnowledgeBase, QueryLog, User
from app.schemas.search import SearchRequest, SearchResponse, SearchResult
from app.services.retrieval.retriever import HybridRetriever
from app.utils.text import find_highlights, truncate

router = APIRouter(prefix="/search", tags=["search"])
logger = get_logger(__name__)


@router.post("", response_model=SearchResponse)
def semantic_search(
    payload: SearchRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, payload.workspace_id, user)
    kb_objects = validate_kb_ids(db, payload.workspace_id, payload.kb_ids)
    if not payload.kb_ids:
        kb_objects = db.scalars(
            select(KnowledgeBase).where(KnowledgeBase.workspace_id == payload.workspace_id)
        ).all()
    kb_ids = [kb.id for kb in kb_objects]
    kb_names = {kb.id: kb.name for kb in kb_objects}
    document_ids = validate_document_ids(db, payload.workspace_id, kb_ids, payload.document_ids)

    retriever = HybridRetriever()
    log = QueryLog(
        workspace_id=payload.workspace_id,
        user_id=user.id,
        kb_ids=kb_ids,
        endpoint="search",
        query=payload.query,
    )
    try:
        if not kb_ids:
            from app.schemas.chat import RetrievalMetadata

            metadata = RetrievalMetadata(
                strategy="hybrid" if payload.use_hybrid else "vector",
                top_k=payload.top_k,
                retrieved_count=0,
                similarity_threshold=payload.similarity_threshold if payload.similarity_threshold is not None else 0.25,
                rerank_requested=bool(payload.rerank),
                kb_ids=[],
                document_ids=document_ids,
            )
            log.retrieval_latency_ms = 0.0
            log.status = "success"
            db.add(log)
            db.commit()
            return SearchResponse(query=payload.query, results=[], metadata=metadata)

        result = retriever.retrieve(
            db,
            payload.workspace_id,
            kb_ids,
            payload.query,
            top_k=payload.top_k,
            document_ids=document_ids,
            hybrid=payload.use_hybrid,
            similarity_threshold=payload.similarity_threshold,
            rerank=payload.rerank,
        )
        results = []
        for chunk in result.chunks:
            snippet = truncate(chunk.content, 340)
            results.append(
                SearchResult(
                    chunk_id=chunk.chunk_id,
                    document_id=chunk.document_id,
                    kb_id=chunk.kb_id,
                    kb_name=kb_names.get(chunk.kb_id),
                    file_name=chunk.file_name,
                    content=chunk.content,
                    snippet=snippet,
                    highlights=find_highlights(chunk.content, payload.query),
                    page_number=chunk.page_number,
                    chunk_index=chunk.chunk_index,
                    source_location=chunk.source_location,
                    score=round(float(chunk.score), 6),
                    vector_score=None if chunk.vector_score is None else round(float(chunk.vector_score), 6),
                    keyword_score=None if chunk.keyword_score is None else round(float(chunk.keyword_score), 6),
                    rerank_score=None if chunk.rerank_score is None else round(float(chunk.rerank_score), 6),
                )
            )
        log.retrieved_count = len(result.chunks)
        log.top_score = result.chunks[0].score if result.chunks else None
        log.retrieval_latency_ms = result.metadata.get("retrieval_latency_ms")
        log.status = "success"
        db.add(log)
        db.commit()
        from app.schemas.chat import RetrievalMetadata

        return SearchResponse(query=payload.query, results=results, metadata=RetrievalMetadata(**result.metadata))
    except NexusError as exc:
        log.status = "failed"
        log.error = exc.message[:800]
        db.add(log)
        db.commit()
        raise
    except Exception as exc:
        logger.exception("search_failed", extra={"workspace_id": payload.workspace_id})
        log.status = "failed"
        log.error = str(exc)[:800]
        db.add(log)
        db.commit()
        raise
