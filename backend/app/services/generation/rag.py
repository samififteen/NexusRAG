"""RAG orchestration: retrieve, build context, generate, extract citations."""
import re
import time
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from app.core.config import Settings, get_settings
from app.core.exceptions import LLMNotConfiguredError
from app.core.logging import get_logger
from app.schemas.chat import Citation, RetrievalMetadata, RetrievedChunkSchema
from app.services.generation.context import ContextBundle, build_context
from app.services.generation.prompts import INSUFFICIENT_ANSWER, build_messages
from app.services.generation.providers import BaseLLMProvider, TokenUsage, get_llm_provider
from app.services.retrieval.retriever import HybridRetriever
from app.services.retrieval.types import RetrievalResult, RetrievedChunk
from app.utils.text import truncate

logger = get_logger(__name__)

_CITATION_RE = re.compile(r"[\[【［]\s*Source\s+(\d+)(?:\s*[,;:][^\]】］]*)?\s*[\]】］]", re.IGNORECASE)


def normalize_citation_markup(text: str) -> str:
    """Convert full-width bracket citations (e.g. 【Source 1】) to the canonical ASCII form."""
    if not text:
        return text or ""
    return text.replace("【", "[").replace("】", "]").replace("［", "[").replace("］", "]")


@dataclass
class PreparedRAG:
    retrieval: RetrievalResult
    bundle: ContextBundle
    messages: list[dict[str, str]]
    metadata: RetrievalMetadata


@dataclass
class RAGAnswer:
    answer: str
    supported: bool
    citations: list[Citation] = field(default_factory=list)
    sources: list[RetrievedChunk] = field(default_factory=list)
    retrieval_metadata: RetrievalMetadata | None = None
    model: str = ""
    usage: TokenUsage = field(default_factory=TokenUsage)
    retrieval_latency_ms: float = 0.0
    response_latency_ms: float = 0.0


def _normalize_for_match(text: str) -> str:
    return " ".join((text or "").lower().replace("’", "'").split())


def is_insufficient(answer: str) -> bool:
    normalized = _normalize_for_match(answer)
    target = _normalize_for_match(INSUFFICIENT_ANSWER)
    return target in normalized


def extract_cited_indexes(answer: str) -> list[int]:
    seen: list[int] = []
    for match in _CITATION_RE.finditer(answer or ""):
        index = int(match.group(1))
        if index not in seen:
            seen.append(index)
    return seen


def finalize_answer(answer: str, bundle: ContextBundle) -> tuple[list[Citation], bool]:
    """Build citations only for source indexes the model actually cited."""
    answer = normalize_citation_markup(answer)
    if not bundle.sources or is_insufficient(answer) or not answer.strip():
        return [], False
    by_index = {source.index: source for source in bundle.sources}
    cited_indexes = [index for index in extract_cited_indexes(answer) if index in by_index]
    citations: list[Citation] = []
    for index in cited_indexes:
        chunk = by_index[index].chunk
        citations.append(
            Citation(
                index=index,
                chunk_id=chunk.chunk_id,
                document_id=chunk.document_id,
                kb_id=chunk.kb_id,
                file_name=chunk.file_name,
                page_number=chunk.page_number,
                chunk_index=chunk.chunk_index,
                source_location=chunk.source_location,
                excerpt=truncate(chunk.content, 360),
                score=round(float(chunk.score), 4),
                cited=True,
            )
        )
    supported = bool(citations) and not is_insufficient(answer)
    return citations, supported


def chunk_to_schema(chunk: RetrievedChunk) -> RetrievedChunkSchema:
    return RetrievedChunkSchema(
        chunk_id=chunk.chunk_id,
        document_id=chunk.document_id,
        kb_id=chunk.kb_id,
        file_name=chunk.file_name,
        content=chunk.content,
        page_number=chunk.page_number,
        chunk_index=chunk.chunk_index,
        source_location=chunk.source_location,
        score=round(float(chunk.score), 6),
        vector_score=None if chunk.vector_score is None else round(float(chunk.vector_score), 6),
        keyword_score=None if chunk.keyword_score is None else round(float(chunk.keyword_score), 6),
        rerank_score=None if chunk.rerank_score is None else round(float(chunk.rerank_score), 6),
    )


class RAGService:
    def __init__(self, settings: Settings | None = None, retriever: HybridRetriever | None = None):
        self.settings = settings or get_settings()
        self.retriever = retriever or HybridRetriever(self.settings)

    def prepare(
        self,
        db: Session,
        workspace_id: str,
        kb_ids: list[str],
        question: str,
        *,
        document_ids: list[str] | None = None,
        top_k: int | None = None,
        use_hybrid: bool = True,
        rerank: bool | None = None,
        similarity_threshold: float | None = None,
        history: list[dict[str, str]] | None = None,
    ) -> PreparedRAG:
        retrieval = self.retriever.retrieve(
            db,
            workspace_id,
            kb_ids,
            question,
            top_k=top_k,
            document_ids=document_ids,
            hybrid=use_hybrid,
            rerank=rerank,
            similarity_threshold=similarity_threshold,
        )
        bundle = build_context(
            retrieval.chunks,
            max_tokens=self.settings.CONTEXT_MAX_TOKENS,
            max_chunks=self.settings.CONTEXT_MAX_CHUNKS,
        )
        messages = build_messages(question, bundle.text, history)
        metadata = RetrievalMetadata(**retrieval.metadata)
        return PreparedRAG(retrieval=retrieval, bundle=bundle, messages=messages, metadata=metadata)

    def complete(
        self,
        prepared: PreparedRAG,
        *,
        provider: BaseLLMProvider | None = None,
        temperature: float | None = None,
    ) -> RAGAnswer:
        started = time.perf_counter()
        metadata = prepared.metadata
        sources = prepared.retrieval.chunks
        if not prepared.bundle.sources:
            return RAGAnswer(
                answer=INSUFFICIENT_ANSWER,
                supported=False,
                citations=[],
                sources=sources,
                retrieval_metadata=metadata,
                model=provider.model_name if provider else "",
                usage=TokenUsage(),
                retrieval_latency_ms=metadata.retrieval_latency_ms,
                response_latency_ms=round((time.perf_counter() - started) * 1000, 2),
            )

        provider = provider or get_llm_provider(self.settings)
        result = provider.generate(
            prepared.messages,
            temperature=self.settings.LLM_TEMPERATURE if temperature is None else temperature,
            max_tokens=self.settings.LLM_MAX_TOKENS,
        )
        answer_text = normalize_citation_markup(result.content).strip()
        citations, supported = finalize_answer(answer_text, prepared.bundle)
        return RAGAnswer(
            answer=answer_text,
            supported=supported,
            citations=citations,
            sources=sources,
            retrieval_metadata=metadata,
            model=result.model,
            usage=result.usage,
            retrieval_latency_ms=metadata.retrieval_latency_ms,
            response_latency_ms=round((time.perf_counter() - started) * 1000, 2),
        )

    def ensure_provider(self, prepared: PreparedRAG) -> BaseLLMProvider | None:
        """Return a provider when generation is needed, without failing on empty retrieval."""
        if not prepared.bundle.sources:
            return None
        return get_llm_provider(self.settings)


__all__ = [
    "INSUFFICIENT_ANSWER",
    "LLMNotConfiguredError",
    "PreparedRAG",
    "RAGAnswer",
    "RAGService",
    "chunk_to_schema",
    "extract_cited_indexes",
    "finalize_answer",
    "is_insufficient",
    "normalize_citation_markup",
]
