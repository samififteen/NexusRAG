from datetime import datetime
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


class DatasetCreate(BaseModel):
    workspace_id: str
    name: str = Field(min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)


class DatasetUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)


class CaseCreate(BaseModel):
    question: str = Field(min_length=1, max_length=2000)
    expected_answer: str = Field(min_length=1, max_length=4000)
    expected_keywords: list[str] = Field(default_factory=list)
    document_ids: list[str] = Field(default_factory=list)

    @field_validator("expected_keywords")
    @classmethod
    def clean_keywords(cls, value: list[str]) -> list[str]:
        seen: list[str] = []
        for keyword in value:
            cleaned = keyword.strip()
            if cleaned and cleaned.lower() not in {item.lower() for item in seen}:
                seen.append(cleaned)
        return seen


class CaseUpdate(BaseModel):
    question: str | None = Field(default=None, min_length=1, max_length=2000)
    expected_answer: str | None = Field(default=None, min_length=1, max_length=4000)
    expected_keywords: list[str] | None = None
    document_ids: list[str] | None = None


class CaseResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    dataset_id: str
    question: str
    expected_answer: str
    expected_keywords: list[str] = Field(default_factory=list)
    document_ids: list[str] = Field(default_factory=list)
    created_at: datetime


class DatasetResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    name: str
    description: str | None
    created_at: datetime
    updated_at: datetime
    case_count: int = 0
    cases: list[CaseResponse] | None = None


class RunCreate(BaseModel):
    workspace_id: str
    dataset_id: str
    kb_ids: list[str] = Field(min_length=1)
    top_k: int | None = Field(default=None, ge=1, le=20)
    use_hybrid: bool = True
    rerank: bool | None = None
    llm_judge: bool = True


class RunResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    workspace_id: str
    dataset_id: str
    dataset_name: str | None = None
    status: str
    config: dict[str, Any] = Field(default_factory=dict)
    measured_metrics: dict[str, Any] | None = None
    judge_metrics: dict[str, Any] | None = None
    case_count: int = 0
    completed_cases: int = 0
    error: str | None = None
    started_at: datetime | None = None
    completed_at: datetime | None = None
    created_at: datetime


class ResultResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    run_id: str
    case_id: str | None
    question: str
    expected_answer: str
    generated_answer: str | None
    contexts: list[dict[str, Any]] = Field(default_factory=list)
    citations: list[dict[str, Any]] = Field(default_factory=list)
    measured_metrics: dict[str, Any] | None = None
    judge_metrics: dict[str, Any] | None = None
    judge_error: str | None = None
    retrieval_latency_ms: float | None = None
    response_latency_ms: float | None = None
    prompt_tokens: int = 0
    completion_tokens: int = 0
    error: str | None = None
    created_at: datetime


class RunDetailResponse(RunResponse):
    results: list[ResultResponse] = Field(default_factory=list)
