from pydantic import BaseModel, Field, field_validator

from app.schemas.chat import RetrievalMetadata, RetrievedChunkSchema


class SearchRequest(BaseModel):
    workspace_id: str
    query: str = Field(min_length=1, max_length=2000)
    kb_ids: list[str] = Field(default_factory=list)
    document_ids: list[str] = Field(default_factory=list)
    top_k: int = Field(default=10, ge=1, le=30)
    use_hybrid: bool = True
    rerank: bool | None = None
    similarity_threshold: float | None = Field(default=None, ge=0.0, le=1.0)

    @field_validator("query")
    @classmethod
    def clean_query(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Search query is required.")
        return cleaned


class SearchResult(RetrievedChunkSchema):
    snippet: str = ""
    highlights: list[str] = Field(default_factory=list)
    kb_name: str | None = None


class SearchResponse(BaseModel):
    query: str
    results: list[SearchResult] = Field(default_factory=list)
    metadata: RetrievalMetadata
