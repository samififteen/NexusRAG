"""Celery tasks. Task functions are thin wrappers around service-layer jobs."""
from app.core.logging import get_logger
from app.workers.celery_app import celery_app

logger = get_logger(__name__)


@celery_app.task(name="nexusrag.process_document", bind=True, max_retries=1)
def process_document_task(self, document_id: str) -> bool:
    from app.services.ingestion.pipeline import process_document_job

    logger.info("celery_process_document", extra={"document_id": document_id})
    return process_document_job(document_id)


@celery_app.task(name="nexusrag.run_evaluation", bind=True, max_retries=0)
def run_evaluation_task(self, run_id: str) -> None:
    from app.services.evaluation.runner import execute_evaluation_run

    logger.info("celery_run_evaluation", extra={"run_id": run_id})
    execute_evaluation_run(run_id)
