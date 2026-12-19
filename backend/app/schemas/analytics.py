from typing import Any

from pydantic import BaseModel, Field


class ActivityItem(BaseModel):
    id: str
    type: str
    title: str
    description: str | None = None
    created_at: str


class DashboardTotals(BaseModel):
    knowledge_bases: int = 0
    documents: int = 0
    processed_documents: int = 0
    failed_documents: int = 0
    pending_documents: int = 0
    questions_asked: int = 0
    search_queries: int = 0
    avg_retrieval_latency_ms: float | None = None
    avg_response_latency_ms: float | None = None


class DailyCount(BaseModel):
    date: str
    uploaded: int = 0
    processed: int = 0
    failed: int = 0
    queries: int = 0
    searches: int = 0
    failures: int = 0


class LatencyPoint(BaseModel):
    date: str
    retrieval_latency_ms: float | None = None
    response_latency_ms: float | None = None


class TokenPoint(BaseModel):
    date: str
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


class ModelUsage(BaseModel):
    model: str
    requests: int = 0
    total_tokens: int = 0


class TopKnowledgeBase(BaseModel):
    kb_id: str
    name: str
    queries: int = 0


class DashboardOverview(BaseModel):
    totals: DashboardTotals
    document_activity: list[DailyCount] = Field(default_factory=list)
    query_usage: list[DailyCount] = Field(default_factory=list)
    recent_knowledge_bases: list[dict[str, Any]] = Field(default_factory=list)
    recent_documents: list[dict[str, Any]] = Field(default_factory=list)
    recent_activity: list[ActivityItem] = Field(default_factory=list)
    period_days: int = 30


class AnalyticsResponse(BaseModel):
    start_date: str
    end_date: str
    totals: DashboardTotals
    daily: list[DailyCount] = Field(default_factory=list)
    latency: list[LatencyPoint] = Field(default_factory=list)
    tokens: list[TokenPoint] = Field(default_factory=list)
    model_usage: list[ModelUsage] = Field(default_factory=list)
    failed_requests: int = 0
    failed_by_day: list[dict[str, Any]] = Field(default_factory=list)
    top_knowledge_bases: list[TopKnowledgeBase] = Field(default_factory=list)
    ingestion_by_status: dict[str, int] = Field(default_factory=dict)
