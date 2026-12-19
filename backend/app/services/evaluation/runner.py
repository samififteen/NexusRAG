"""Automated evaluation runner. Runs in a background worker and persists real results."""
from datetime import UTC, datetime

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.logging import get_logger
from app.database.session import SessionLocal
from app.models import EvaluationCase, EvaluationResult, EvaluationRun
from app.services.evaluation.metrics import (
    aggregate_results,
    compute_measured_metrics,
    parse_judge_scores,
)
from app.services.generation.prompts import build_judge_messages
from app.services.generation.providers import get_llm_provider
from app.services.generation.rag import RAGService, chunk_to_schema
from app.utils.text import truncate

logger = get_logger(__name__)


def _utcnow() -> datetime:
    return datetime.now(UTC)


def execute_evaluation_run(run_id: str) -> None:
    db: Session = SessionLocal()
    try:
        run = db.get(EvaluationRun, run_id)
        if run is None or run.status not in {"pending"}:
            return
        settings = get_settings()
        run.status = "running"
        run.started_at = _utcnow()
        db.commit()

        config = dict(run.config or {})
        workspace_id = run.workspace_id
        kb_ids = list(config.get("kb_ids") or [])
        try:
            provider = get_llm_provider(settings)
        except Exception as exc:
            run.status = "failed"
            run.error = truncate(str(exc), 800)
            run.completed_at = _utcnow()
            db.commit()
            return

        cases = db.scalars(
            select(EvaluationCase)
            .where(EvaluationCase.dataset_id == run.dataset_id)
            .order_by(EvaluationCase.created_at.asc())
        ).all()
        run.case_count = len(cases)
        db.commit()

        if not cases:
            run.status = "failed"
            run.error = "The dataset has no test cases."
            run.completed_at = _utcnow()
            db.commit()
            return

        service = RAGService(settings)
        use_judge = bool(config.get("llm_judge", True))
        judge_model = settings.judge_model_name

        for case in cases:
            case_id = case.id
            question = case.question
            expected_answer = case.expected_answer
            expected_keywords = list(case.expected_keywords or [])
            case_document_ids = list(case.document_ids or [])
            prompt_tokens = 0
            completion_tokens = 0
            try:
                prepared = service.prepare(
                    db,
                    workspace_id,
                    kb_ids,
                    question,
                    document_ids=case_document_ids or None,
                    top_k=config.get("top_k"),
                    use_hybrid=bool(config.get("use_hybrid", True)),
                    rerank=config.get("rerank"),
                    history=None,
                )
                answer = service.complete(prepared, provider=provider, temperature=0.0)
                prompt_tokens = answer.usage.prompt_tokens
                completion_tokens = answer.usage.completion_tokens
                context_texts = [source.chunk.content for source in prepared.bundle.sources]
                measured = compute_measured_metrics(
                    expected_answer=expected_answer,
                    expected_keywords=expected_keywords,
                    contexts=context_texts,
                    generated_answer=answer.answer,
                    retrieval_latency_ms=answer.retrieval_latency_ms,
                    response_latency_ms=answer.response_latency_ms,
                )
                judge: dict | None = None
                judge_error: str | None = None
                if use_judge:
                    try:
                        judge_result = provider.generate(
                            build_judge_messages(question, expected_answer, answer.answer, prepared.bundle.text),
                            temperature=0.0,
                            max_tokens=350,
                            model=judge_model,
                        )
                        judge = parse_judge_scores(judge_result.content)
                        judge["judge_model"] = judge_result.model
                        judge["estimated_tokens"] = judge_result.usage.total_tokens
                    except Exception as judge_exc:
                        judge_error = truncate(str(judge_exc), 500)
                        logger.warning(
                            "evaluation_judge_failed",
                            extra={"run_id": run_id, "case_id": case_id, "error": judge_error},
                        )

                db.add(
                    EvaluationResult(
                        run_id=run_id,
                        case_id=case_id,
                        question=question,
                        expected_answer=expected_answer,
                        generated_answer=answer.answer,
                        contexts=[chunk_to_schema(chunk).model_dump() for chunk in answer.sources],
                        citations=[citation.model_dump() for citation in answer.citations],
                        measured_metrics=measured,
                        judge_metrics=judge,
                        judge_error=judge_error,
                        retrieval_latency_ms=answer.retrieval_latency_ms,
                        response_latency_ms=answer.response_latency_ms,
                        prompt_tokens=prompt_tokens,
                        completion_tokens=completion_tokens,
                    )
                )
            except Exception as exc:
                logger.exception("evaluation_case_failed", extra={"run_id": run_id, "case_id": case_id})
                db.rollback()
                db.add(
                    EvaluationResult(
                        run_id=run_id,
                        case_id=case_id,
                        question=question,
                        expected_answer=expected_answer,
                        generated_answer=None,
                        error=truncate(str(exc) or "Evaluation case failed.", 800),
                        prompt_tokens=prompt_tokens,
                        completion_tokens=completion_tokens,
                    )
                )
            run = db.get(EvaluationRun, run_id)
            if run is None:
                return
            run.completed_cases += 1
            db.commit()

        run = db.get(EvaluationRun, run_id)
        if run is None:
            return
        results = db.scalars(select(EvaluationResult).where(EvaluationResult.run_id == run_id)).all()
        measured_summary, judge_summary = aggregate_results(list(results))
        run.measured_metrics = measured_summary
        run.judge_metrics = judge_summary
        run.completed_at = _utcnow()
        if measured_summary.get("cases_with_errors", 0) == len(results) and len(results) > 0:
            run.status = "failed"
            run.error = "All evaluation cases failed. Check retrieval and LLM configuration."
        else:
            run.status = "completed"
            run.error = None
        db.commit()
        logger.info(
            "evaluation_completed",
            extra={"run_id": run_id, "status": run.status, "cases": len(results)},
        )
    except Exception as exc:
        logger.exception("evaluation_run_failed", extra={"run_id": run_id})
        db.rollback()
        try:
            run = db.get(EvaluationRun, run_id)
            if run is not None:
                run.status = "failed"
                run.error = truncate(str(exc), 800)
                run.completed_at = _utcnow()
                db.commit()
        except Exception:
            logger.exception("evaluation_failure_not_persisted", extra={"run_id": run_id})
    finally:
        db.close()
