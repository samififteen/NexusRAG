from datetime import datetime

from pydantic import BaseModel, ConfigDict


class DocumentResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    kb_id: str
    workspace_id: str
    file_name: str
    file_ext: str
    mime_type: str
    size_bytes: int
    content_hash: str
    status: str
    error_message: str | None
    page_count: int | None
    chunk_count: int
    processing_started_at: datetime | None
    processing_completed_at: datetime | None
    created_at: datetime
    updated_at: datetime
    kb_name: str | None = None


class DocumentUploadResponse(BaseModel):
    documents: list[DocumentResponse]
    rejected: list[dict] = []
