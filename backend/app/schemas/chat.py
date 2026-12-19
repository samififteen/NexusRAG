from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class Citation(BaseModel):
    index: int
    chunk_id: str
    document_id: str
    kb_id: str
    file_name: str
    page_number: int | None = None
    chunk_index: int
    source_location: str | None = None
    excerpt: str
    score: float
    cited: bool = True


class RetrievedChunkSchema(BaseModel):
    chunk_id: str
    document_id: str
    kb_id: str
    file_name: str
    content: str
    page_number: int | None = None
    chunk_index: int
    source_location: str | None = None
    score: float
    vector_score: float | None = None
    keyword_score: float | None = None
    rerank_score: float | None = None


class RetrievalMetadata(BaseModel):
    strategy: str
    top_k: int
    retrieved_count: int
    filtered_count: int = 0
    similarity_threshold: float
    rerank_requested: bool = False
    rerank_applied: bool = False
    rerank_model: str | None = None
    kb_ids: list[str] = Field(default_factory=list)
    document_ids: list[str] = Field(default_factory=list)
    retrieval_latency_ms: float = 0.0
    warnings: list[str] = Field(default_factory=list)


class RetrievalDetails(BaseModel):
    sources: list[RetrievedChunkSchema] = Field(default_factory=list)
    metadata: RetrievalMetadata


class ConversationCreate(BaseModel):
    workspace_id: str
    kb_ids: list[str] = Field(default_factory=list)
    title: str | None = Field(default=None, max_length=160)


class ConversationUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    kb_ids: list[str] | None = None


class MessageResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    conversation_id: str
    role: str
    content: str
    citations: list[dict[str, Any]] = Field(default_factory=list)
    retrieval_metadata: dict[str, Any] | None = None
    model: str | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    latency_ms: float | None = None
    retrieval_latency_ms: float | None = None
    supported: bool | None = None
    error: str | None = None
    created_at: datetime


class ConversationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    user_id: str
    title: str
    kb_ids: list[str] = Field(default_factory=list)
    created_at: datetime
    updated_at: datetime
    message_count: int = 0
    last_message: str | None = None
    messages: list[MessageResponse] | None = None


class ChatStreamRequest(BaseModel):
    conversation_id: str
    question: str | None = Field(default=None, max_length=4000)
    kb_ids: list[str] | None = None
    document_ids: list[str] = Field(default_factory=list)
    top_k: int | None = Field(default=None, ge=1, le=20)
    use_hybrid: bool = True
    rerank: bool | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=1.0)
    regenerate_message_id: str | None = None

    @field_validator("question")
    @classmethod
    def clean_question(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ChatQueryRequest(BaseModel):
    workspace_id: str
    kb_ids: list[str] = Field(min_length=1)
    question: str = Field(min_length=1, max_length=4000)
    document_ids: list[str] = Field(default_factory=list)
    top_k: int | None = Field(default=None, ge=1, le=20)
    use_hybrid: bool = True
    rerank: bool | None = None
    temperature: float | None = Field(default=None, ge=0.0, le=1.0)

    @field_validator("question")
    @classmethod
    def clean_question(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Question is required.")
        return cleaned


class ChatQueryResponse(BaseModel):
    answer: str
    supported: bool
    citations: list[Citation] = Field(default_factory=list)
    sources: list[RetrievedChunkSchema] = Field(default_factory=list)
    retrieval_metadata: RetrievalMetadata
    model: str
    prompt_tokens: int
    completion_tokens: int
    total_tokens: int
    retrieval_latency_ms: float
    response_latency_ms: float


class SSEEvent(BaseModel):
    event: Literal["start", "sources", "token", "done", "error"]
    data: dict[str, Any]
