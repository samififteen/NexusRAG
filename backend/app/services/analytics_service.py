"""Analytics aggregation over real query logs, documents and knowledge bases."""
from collections import defaultdict
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Document, KnowledgeBase, QueryLog
from app.utils.text import truncate


def _utcnow() -> datetime:
    return datetime.now(UTC)


def _iso(value: datetime | None) -> str | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=UTC)
    return value.isoformat()


def _day_range(start: date, end: date) -> list[str]:
    days: list[str] = []
    current = start
    while current <= end:
        days.append(current.isoformat())
        current += timedelta(days=1)
    return days


def _date_key(value: datetime) -> str:
    if value.tzinfo is not None:
        value = value.astimezone(UTC)
    return value.date().isoformat()


def _avg(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


def _workspace_documents(db: Session, workspace_id: str) -> list[Document]:
    return list(db.scalars(select(Document).where(Document.workspace_id == workspace_id)).all())


def _workspace_queries(db: Session, workspace_id: str, start: datetime | None = None, end: datetime | None = None) -> list[QueryLog]:
    stmt = select(QueryLog).where(QueryLog.workspace_id == workspace_id)
    if start is not None:
        stmt = stmt.where(QueryLog.created_at >= start)
    if end is not None:
        stmt = stmt.where(QueryLog.created_at < end)
    return list(db.scalars(stmt).all())


def _totals(documents: list[Document], queries: list[QueryLog], kb_count: int) -> dict[str, Any]:
    chat_queries = [q for q in queries if q.endpoint in {"chat", "api"}]
    search_queries = [q for q in queries if q.endpoint == "search"]
    return {
        "knowledge_bases": kb_count,
        "documents": len(documents),
        "processed_documents": sum(1 for d in documents if d.status == "completed"),
        "failed_documents": sum(1 for d in documents if d.status == "failed"),
        "pending_documents": sum(1 for d in documents if d.status in {"pending", "processing"}),
        "questions_asked": len(chat_queries),
        "search_queries": len(search_queries),
        "avg_retrieval_latency_ms": _avg([q.retrieval_latency_ms for q in queries if q.retrieval_latency_ms is not None]),
        "avg_response_latency_ms": _avg([q.response_latency_ms for q in queries if q.response_latency_ms is not None]),
    }


def get_overview(db: Session, workspace_id: str, days: int = 30) -> dict[str, Any]:
    now = _utcnow()
    today = now.date()
    start_day = today - timedelta(days=days - 1)
    day_keys = _day_range(start_day, today)
    bucket: dict[str, dict[str, int]] = {
        day: {"uploaded": 0, "processed": 0, "failed": 0, "queries": 0, "searches": 0, "failures": 0}
        for day in day_keys
    }

    kbs = list(db.scalars(select(KnowledgeBase).where(KnowledgeBase.workspace_id == workspace_id)).all())
    kb_names = {kb.id: kb.name for kb in kbs}
    documents = _workspace_documents(db, workspace_id)
    queries = _workspace_queries(db, workspace_id)

    for doc in documents:
        created_day = _date_key(doc.created_at)
        if created_day in bucket:
            bucket[created_day]["uploaded"] += 1
        if doc.status == "completed" and doc.processing_completed_at is not None:
            completed_day = _date_key(doc.processing_completed_at)
            if completed_day in bucket:
                bucket[completed_day]["processed"] += 1
        elif doc.status == "failed":
            failed_at = doc.processing_completed_at or doc.updated_at
            failed_day = _date_key(failed_at)
            if failed_day in bucket:
                bucket[failed_day]["failed"] += 1

    for log in queries:
        log_day = _date_key(log.created_at)
        if log_day not in bucket:
            continue
        if log.endpoint == "search":
            bucket[log_day]["searches"] += 1
        else:
            bucket[log_day]["queries"] += 1
        if log.status == "failed":
            bucket[log_day]["failures"] += 1

    daily = [{"date": day, **counts} for day, counts in bucket.items()]

    doc_counts = defaultdict(int)
    for doc in documents:
        doc_counts[doc.kb_id] += 1
    recent_kbs = sorted(kbs, key=lambda kb: kb.updated_at, reverse=True)[:5]
    recent_knowledge_bases = [
        {
            "id": kb.id,
            "name": kb.name,
            "description": kb.description,
            "document_count": doc_counts.get(kb.id, 0),
            "created_at": _iso(kb.created_at),
            "updated_at": _iso(kb.updated_at),
        }
        for kb in recent_kbs
    ]

    recent_documents = [
        {
            "id": doc.id,
            "file_name": doc.file_name,
            "status": doc.status,
            "kb_id": doc.kb_id,
            "kb_name": kb_names.get(doc.kb_id),
            "chunk_count": doc.chunk_count,
            "size_bytes": doc.size_bytes,
            "created_at": _iso(doc.created_at),
        }
        for doc in sorted(documents, key=lambda d: d.created_at, reverse=True)[:8]
    ]

    activity: list[dict[str, Any]] = []
    for kb in sorted(kbs, key=lambda item: item.created_at, reverse=True)[:6]:
        activity.append(
            {
                "id": f"kb-{kb.id}",
                "type": "knowledge_base",
                "title": f'Created knowledge base "{kb.name}"',
                "description": kb.description,
                "created_at": _iso(kb.created_at),
                "_sort": kb.created_at,
            }
        )
    for doc in sorted(documents, key=lambda item: item.created_at, reverse=True)[:6]:
        activity.append(
            {
                "id": f"doc-{doc.id}",
                "type": "document",
                "title": f"Uploaded {doc.file_name}",
                "description": f"to {kb_names.get(doc.kb_id, 'a knowledge base')}",
                "created_at": _iso(doc.created_at),
                "_sort": doc.created_at,
            }
        )
    for log in sorted(queries, key=lambda item: item.created_at, reverse=True)[:6]:
        activity.append(
            {
                "id": f"query-{log.id}",
                "type": "query",
                "title": truncate(log.query, 90),
                "description": "Semantic search" if log.endpoint == "search" else "AI chat question",
                "created_at": _iso(log.created_at),
                "_sort": log.created_at,
            }
        )
    activity.sort(key=lambda item: item["_sort"], reverse=True)
    for item in activity:
        item.pop("_sort", None)

    return {
        "totals": _totals(documents, queries, len(kbs)),
        "document_activity": daily,
        "query_usage": daily,
        "recent_knowledge_bases": recent_knowledge_bases,
        "recent_documents": recent_documents,
        "recent_activity": activity[:10],
        "period_days": days,
    }


def get_analytics(db: Session, workspace_id: str, start_date: date, end_date: date) -> dict[str, Any]:
    day_keys = _day_range(start_date, end_date)
    start_dt = datetime.combine(start_date, time.min, tzinfo=UTC)
    end_dt = datetime.combine(end_date + timedelta(days=1), time.min, tzinfo=UTC)

    kbs = list(db.scalars(select(KnowledgeBase).where(KnowledgeBase.workspace_id == workspace_id)).all())
    kb_names = {kb.id: kb.name for kb in kbs}
    all_documents = _workspace_documents(db, workspace_id)

    def in_range(value: datetime | None) -> bool:
        if value is None:
            return False
        if value.tzinfo is None:
            value = value.replace(tzinfo=UTC)
        return start_dt <= value < end_dt

    period_documents = [doc for doc in all_documents if in_range(doc.created_at)]
    processed_in_period = [
        doc for doc in all_documents if doc.status == "completed" and in_range(doc.processing_completed_at)
    ]
    failed_in_period = [
        doc for doc in all_documents if doc.status == "failed" and in_range(doc.processing_completed_at or doc.updated_at)
    ]
    queries = _workspace_queries(db, workspace_id, start_dt, end_dt)

    daily: dict[str, dict[str, int]] = {
        day: {"uploaded": 0, "processed": 0, "failed": 0, "queries": 0, "searches": 0, "failures": 0}
        for day in day_keys
    }
    for doc in period_documents:
        key = _date_key(doc.created_at)
        if key in daily:
            daily[key]["uploaded"] += 1
    for doc in processed_in_period:
        key = _date_key(doc.processing_completed_at)
        if key in daily:
            daily[key]["processed"] += 1
    for doc in failed_in_period:
        key = _date_key(doc.processing_completed_at or doc.updated_at)
        if key in daily:
            daily[key]["failed"] += 1

    latency_buckets: dict[str, dict[str, list[float]]] = {
        day: {"retrieval": [], "response": []} for day in day_keys
    }
    token_buckets: dict[str, dict[str, int]] = {
        day: {"prompt": 0, "completion": 0, "total": 0} for day in day_keys
    }
    model_usage: dict[str, dict[str, int]] = defaultdict(lambda: {"requests": 0, "total_tokens": 0})
    kb_queries: dict[str, int] = defaultdict(int)

    for log in queries:
        key = _date_key(log.created_at)
        if key in daily:
            if log.endpoint == "search":
                daily[key]["searches"] += 1
            else:
                daily[key]["queries"] += 1
            if log.status == "failed":
                daily[key]["failures"] += 1
        if key in latency_buckets:
            if log.retrieval_latency_ms is not None:
                latency_buckets[key]["retrieval"].append(log.retrieval_latency_ms)
            if log.response_latency_ms is not None:
                latency_buckets[key]["response"].append(log.response_latency_ms)
        if key in token_buckets:
            token_buckets[key]["prompt"] += log.prompt_tokens
            token_buckets[key]["completion"] += log.completion_tokens
            token_buckets[key]["total"] += log.total_tokens
        if log.model:
            model_usage[log.model]["requests"] += 1
            model_usage[log.model]["total_tokens"] += log.total_tokens
        for kb_id in log.kb_ids or []:
            if kb_id in kb_names:
                kb_queries[kb_id] += 1

    totals = _totals(period_documents, queries, len(kbs))
    totals["pending_documents"] = sum(1 for d in all_documents if d.status in {"pending", "processing"})
    ingestion_by_status: dict[str, int] = {"pending": 0, "processing": 0, "completed": 0, "failed": 0}
    for doc in period_documents:
        ingestion_by_status[doc.status] = ingestion_by_status.get(doc.status, 0) + 1

    failed_requests = sum(1 for log in queries if log.status == "failed")
    return {
        "start_date": start_date.isoformat(),
        "end_date": end_date.isoformat(),
        "totals": totals,
        "daily": [{"date": day, **counts} for day, counts in daily.items()],
        "latency": [
            {
                "date": day,
                "retrieval_latency_ms": _avg(values["retrieval"]),
                "response_latency_ms": _avg(values["response"]),
            }
            for day, values in latency_buckets.items()
        ],
        "tokens": [
            {
                "date": day,
                "prompt_tokens": values["prompt"],
                "completion_tokens": values["completion"],
                "total_tokens": values["total"],
            }
            for day, values in token_buckets.items()
        ],
        "model_usage": [
            {"model": model, "requests": values["requests"], "total_tokens": values["total_tokens"]}
            for model, values in sorted(model_usage.items(), key=lambda item: item[1]["requests"], reverse=True)
        ],
        "failed_requests": failed_requests,
        "failed_by_day": [{"date": day, "failures": counts["failures"]} for day, counts in daily.items()],
        "top_knowledge_bases": [
            {"kb_id": kb_id, "name": kb_names.get(kb_id, "Unknown"), "queries": count}
            for kb_id, count in sorted(kb_queries.items(), key=lambda item: item[1], reverse=True)[:8]
        ],
        "ingestion_by_status": ingestion_by_status,
    }
