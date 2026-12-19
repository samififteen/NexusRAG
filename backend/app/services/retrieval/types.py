from dataclasses import dataclass, field


@dataclass
class RetrievedChunk:
    chunk_id: str
    document_id: str
    kb_id: str
    file_name: str
    content: str
    chunk_index: int
    page_number: int | None = None
    source_location: str | None = None
    score: float = 0.0
    vector_score: float | None = None
    keyword_score: float | None = None
    rerank_score: float | None = None


@dataclass
class RetrievalResult:
    chunks: list[RetrievedChunk] = field(default_factory=list)
    metadata: dict = field(default_factory=dict)
