"""BM25 keyword retrieval over chunks stored in the relational database."""
from dataclasses import dataclass

from rank_bm25 import BM25Okapi
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Document, DocumentChunk
from app.services.retrieval.types import RetrievedChunk
from app.utils.tokens import content_terms


@dataclass
class KeywordHit:
    chunk: RetrievedChunk
    score: float


def keyword_search(
    db: Session,
    kb_ids: list[str],
    query: str,
    document_ids: list[str] | None = None,
    limit: int = 20,
) -> list[KeywordHit]:
    """Rank chunks with Okapi BM25. Only positive scores are returned."""
    query_terms = content_terms(query)
    if not kb_ids or not query_terms:
        return []

    stmt = (
        select(DocumentChunk, Document.file_name)
        .join(Document, Document.id == DocumentChunk.document_id)
        .where(DocumentChunk.kb_id.in_(kb_ids))
    )
    if document_ids:
        stmt = stmt.where(DocumentChunk.document_id.in_(document_ids))
    rows = db.execute(stmt).all()
    if not rows:
        return []

    corpus = [content_terms(chunk.content) for chunk, _ in rows]
    if not any(corpus):
        return []
    bm25 = BM25Okapi(corpus)
    scores = bm25.get_scores(query_terms)

    ranked = sorted(
        ((float(score), index) for index, score in enumerate(scores) if score > 0),
        key=lambda item: item[0],
        reverse=True,
    )[:limit]

    hits: list[KeywordHit] = []
    for score, index in ranked:
        chunk, file_name = rows[index]
        hits.append(
            KeywordHit(
                chunk=RetrievedChunk(
                    chunk_id=chunk.id,
                    document_id=chunk.document_id,
                    kb_id=chunk.kb_id,
                    file_name=file_name,
                    content=chunk.content,
                    chunk_index=chunk.chunk_index,
                    page_number=chunk.page_number,
                    source_location=chunk.source_location,
                    keyword_score=score,
                    score=score,
                ),
                score=score,
            )
        )
    return hits
