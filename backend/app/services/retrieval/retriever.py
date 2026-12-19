"""Hybrid retrieval: dense vectors + BM25 fused with weighted reciprocal rank fusion."""
import time
from dataclasses import replace

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.exceptions import EmbeddingError, ValidationError
from app.core.logging import get_logger
from app.models import Document, DocumentChunk
from app.services.embeddings import get_embedder
from app.services.reranking import RerankerError, get_reranker
from app.services.retrieval.keyword import keyword_search
from app.services.retrieval.types import RetrievalResult, RetrievedChunk
from app.services.retrieval.vector_store import VectorStoreError, get_vector_store

logger = get_logger(__name__)


class HybridRetriever:
    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()

    def _has_chunks(self, db: Session, kb_ids: list[str], document_ids: list[str]) -> bool:
        stmt = select(func.count(DocumentChunk.id)).where(DocumentChunk.kb_id.in_(kb_ids))
        if document_ids:
            stmt = stmt.where(DocumentChunk.document_id.in_(document_ids))
        return bool(db.scalar(stmt))

    def _load_chunks(self, db: Session, chunk_ids: list[str]) -> dict[str, RetrievedChunk]:
        if not chunk_ids:
            return {}
        rows = db.execute(
            select(DocumentChunk, Document.file_name)
            .join(Document, Document.id == DocumentChunk.document_id)
            .where(DocumentChunk.id.in_(chunk_ids))
        ).all()
        result: dict[str, RetrievedChunk] = {}
        for chunk, file_name in rows:
            result[chunk.id] = RetrievedChunk(
                chunk_id=chunk.id,
                document_id=chunk.document_id,
                kb_id=chunk.kb_id,
                file_name=file_name,
                content=chunk.content,
                chunk_index=chunk.chunk_index,
                page_number=chunk.page_number,
                source_location=chunk.source_location,
            )
        return result

    def _dense_search(
        self,
        db: Session,
        kb_ids: list[str],
        query: str,
        per_kb: int,
        document_ids: list[str],
        threshold: float,
    ) -> tuple[list[RetrievedChunk], int]:
        query_vector = get_embedder(self.settings).embed_query(query)
        store = get_vector_store()
        raw_hits: list[dict] = []
        for kb_id in kb_ids:
            raw_hits.extend(store.query(kb_id, query_vector, per_kb, document_ids or None))

        raw_hits.sort(key=lambda item: item["similarity"], reverse=True)
        kept = [hit for hit in raw_hits if hit["similarity"] >= threshold]
        dropped = len(raw_hits) - len(kept)
        loaded = self._load_chunks(db, [hit["chunk_id"] for hit in kept])
        dense: list[RetrievedChunk] = []
        for hit in kept:
            base = loaded.get(hit["chunk_id"])
            if base is None:
                continue  # stale vector entry
            dense.append(
                replace(
                    base,
                    vector_score=max(0.0, min(1.0, float(hit["similarity"]))),
                    score=float(hit["similarity"]),
                )
            )
        return dense, dropped

    def retrieve(
        self,
        db: Session,
        workspace_id: str,
        kb_ids: list[str],
        query: str,
        *,
        top_k: int | None = None,
        document_ids: list[str] | None = None,
        hybrid: bool = True,
        similarity_threshold: float | None = None,
        rerank: bool | None = None,
    ) -> RetrievalResult:
        settings = self.settings
        started = time.perf_counter()
        kb_ids = list(dict.fromkeys(kb_ids))
        document_ids = list(dict.fromkeys(document_ids or []))
        if not kb_ids:
            raise ValidationError("Select at least one knowledge base.")
        query = (query or "").strip()
        if not query:
            raise ValidationError("A query is required.")

        top_k = max(1, min(int(top_k or settings.RETRIEVAL_TOP_K), 20))
        threshold = settings.SIMILARITY_THRESHOLD if similarity_threshold is None else float(similarity_threshold)
        use_rerank = settings.RERANK_ENABLED if rerank is None else bool(rerank)
        metadata: dict = {
            "strategy": "hybrid" if hybrid else "vector",
            "top_k": top_k,
            "retrieved_count": 0,
            "filtered_count": 0,
            "similarity_threshold": threshold,
            "rerank_requested": use_rerank,
            "rerank_applied": False,
            "rerank_model": settings.RERANK_MODEL if use_rerank else None,
            "kb_ids": kb_ids,
            "document_ids": document_ids,
            "retrieval_latency_ms": 0.0,
            "warnings": [],
        }

        if not self._has_chunks(db, kb_ids, document_ids):
            metadata["retrieval_latency_ms"] = round((time.perf_counter() - started) * 1000, 2)
            return RetrievalResult(chunks=[], metadata=metadata)

        per_kb = max(settings.RETRIEVAL_CANDIDATES_PER_KB, top_k * 2)
        try:
            dense, dropped = self._dense_search(db, kb_ids, query, per_kb, document_ids, threshold)
        except (EmbeddingError, VectorStoreError) as exc:
            raise EmbeddingError(str(exc)) from exc
        metadata["filtered_count"] = dropped

        if not hybrid:
            candidates = sorted(dense, key=lambda c: c.vector_score or 0.0, reverse=True)
        else:
            keyword_hits = keyword_search(db, kb_ids, query, document_ids or None, limit=max(top_k * 4, 20))
            by_id: dict[str, RetrievedChunk] = {}
            vector_rank: dict[str, int] = {}
            keyword_rank: dict[str, int] = {}
            for rank, chunk in enumerate(dense, start=1):
                if chunk.chunk_id not in by_id:
                    by_id[chunk.chunk_id] = chunk
                    vector_rank[chunk.chunk_id] = rank
            for rank, hit in enumerate(keyword_hits, start=1):
                if hit.chunk.chunk_id in by_id:
                    by_id[hit.chunk.chunk_id].keyword_score = hit.score
                else:
                    chunk = replace(hit.chunk)
                    by_id[chunk.chunk_id] = chunk
                keyword_rank[hit.chunk.chunk_id] = rank

            rrf_k = settings.RRF_K
            fused: dict[str, float] = {}
            for chunk_id in by_id:
                score = 0.0
                if chunk_id in vector_rank:
                    score += settings.HYBRID_VECTOR_WEIGHT / (rrf_k + vector_rank[chunk_id])
                if chunk_id in keyword_rank:
                    score += settings.HYBRID_KEYWORD_WEIGHT / (rrf_k + keyword_rank[chunk_id])
                fused[chunk_id] = score
            max_score = max(fused.values()) if fused else 1.0
            candidates = []
            for chunk_id, raw_score in sorted(fused.items(), key=lambda item: item[1], reverse=True):
                candidates.append(replace(by_id[chunk_id], score=round(raw_score / max_score, 6)))
            candidates = candidates[: max(top_k * 3, 12)]

        if use_rerank and candidates:
            try:
                candidates = get_reranker(settings).rerank(query, candidates, top_n=top_k)
                metadata["rerank_applied"] = True
            except RerankerError as exc:
                logger.warning("rerank_failed_fallback", extra={"error": str(exc)})
                metadata["warnings"].append(f"Reranking was skipped: {exc}")
                candidates = candidates[:top_k]
        else:
            candidates = candidates[:top_k]

        metadata["retrieved_count"] = len(candidates)
        metadata["retrieval_latency_ms"] = round((time.perf_counter() - started) * 1000, 2)
        logger.info(
            "retrieval_complete",
            extra={
                "workspace_id": workspace_id,
                "kb_ids": kb_ids,
                "strategy": metadata["strategy"],
                "retrieved": len(candidates),
                "rerank_applied": metadata["rerank_applied"],
                "latency_ms": metadata["retrieval_latency_ms"],
            },
        )
        return RetrievalResult(chunks=candidates, metadata=metadata)
