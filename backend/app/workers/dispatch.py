"""Queue dispatch. Uses Celery when enabled, otherwise FastAPI background tasks."""
from fastapi import BackgroundTasks

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)


def enqueue_document_processing(document_id: str, background_tasks: BackgroundTasks) -> str:
    settings = get_settings()
    if settings.CELERY_ENABLED:
        try:
            from app.workers.tasks import process_document_task

            process_document_task.delay(document_id)
            return "celery"
        except Exception as exc:
            logger.error("celery_enqueue_failed_fallback", extra={"document_id": document_id, "error": str(exc)})
    from app.services.ingestion.pipeline import process_document_job

    background_tasks.add_task(process_document_job, document_id)
    return "background"


def enqueue_evaluation(run_id: str, background_tasks: BackgroundTasks) -> str:
    settings = get_settings()
    if settings.CELERY_ENABLED:
        try:
            from app.workers.tasks import run_evaluation_task

            run_evaluation_task.delay(run_id)
            return "celery"
        except Exception as exc:
            logger.error("celery_enqueue_failed_fallback", extra={"run_id": run_id, "error": str(exc)})
    from app.services.evaluation.runner import execute_evaluation_run

    background_tasks.add_task(execute_evaluation_run, run_id)
    return "background"
