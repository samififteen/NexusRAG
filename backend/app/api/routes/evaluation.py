import csv
import io

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_user,
    get_workspace_access,
    validate_document_ids,
    validate_kb_ids,
)
from app.core.config import get_settings
from app.core.exceptions import NexusError
from app.database.session import get_db
from app.models import (
    EvaluationCase,
    EvaluationDataset,
    EvaluationResult,
    EvaluationRun,
    User,
)
from app.schemas.evaluation import (
    CaseCreate,
    CaseResponse,
    CaseUpdate,
    DatasetCreate,
    DatasetResponse,
    DatasetUpdate,
    ResultResponse,
    RunCreate,
    RunDetailResponse,
    RunResponse,
)
from app.services.generation.providers import get_llm_provider
from app.workers.dispatch import enqueue_evaluation

router = APIRouter(prefix="/evaluation", tags=["evaluation"])


def _get_dataset(db: Session, dataset_id: str, user: User) -> EvaluationDataset:
    dataset = db.get(EvaluationDataset, dataset_id)
    if dataset is None:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Evaluation dataset not found."})
    try:
        get_workspace_access(db, dataset.workspace_id, user)
    except HTTPException as exc:
        raise HTTPException(
            status_code=404, detail={"code": "not_found", "message": "Evaluation dataset not found."}
        ) from exc
    return dataset


def _get_run(db: Session, run_id: str, user: User) -> EvaluationRun:
    run = db.get(EvaluationRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Evaluation run not found."})
    try:
        get_workspace_access(db, run.workspace_id, user)
    except HTTPException as exc:
        raise HTTPException(
            status_code=404, detail={"code": "not_found", "message": "Evaluation run not found."}
        ) from exc
    return run


def _get_case(db: Session, case_id: str, user: User) -> EvaluationCase:
    case = db.get(EvaluationCase, case_id)
    if case is None:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Test case not found."})
    _get_dataset(db, case.dataset_id, user)
    return case


def _dataset_response(db: Session, dataset: EvaluationDataset, include_cases: bool = False) -> DatasetResponse:
    cases = db.scalars(
        select(EvaluationCase).where(EvaluationCase.dataset_id == dataset.id).order_by(EvaluationCase.created_at.asc())
    ).all()
    return DatasetResponse(
        id=dataset.id,
        workspace_id=dataset.workspace_id,
        name=dataset.name,
        description=dataset.description,
        created_at=dataset.created_at,
        updated_at=dataset.updated_at,
        case_count=len(cases),
        cases=[CaseResponse.model_validate(case) for case in cases] if include_cases else None,
    )


def _run_response(db: Session, run: EvaluationRun) -> RunResponse:
    dataset = db.get(EvaluationDataset, run.dataset_id)
    return RunResponse(
        id=run.id,
        workspace_id=run.workspace_id,
        dataset_id=run.dataset_id,
        dataset_name=dataset.name if dataset else None,
        status=run.status,
        config=run.config or {},
        measured_metrics=run.measured_metrics,
        judge_metrics=run.judge_metrics,
        case_count=run.case_count,
        completed_cases=run.completed_cases,
        error=run.error,
        started_at=run.started_at,
        completed_at=run.completed_at,
        created_at=run.created_at,
    )


# ----------------------------- Datasets -----------------------------


@router.get("/datasets", response_model=list[DatasetResponse])
def list_datasets(workspace_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    get_workspace_access(db, workspace_id, user)
    datasets = db.scalars(
        select(EvaluationDataset)
        .where(EvaluationDataset.workspace_id == workspace_id)
        .order_by(EvaluationDataset.created_at.desc())
    ).all()
    return [_dataset_response(db, dataset) for dataset in datasets]


@router.post("/datasets", response_model=DatasetResponse, status_code=status.HTTP_201_CREATED)
def create_dataset(payload: DatasetCreate, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    get_workspace_access(db, payload.workspace_id, user)
    dataset = EvaluationDataset(
        workspace_id=payload.workspace_id,
        name=payload.name.strip(),
        description=payload.description,
        created_by_id=user.id,
    )
    db.add(dataset)
    db.commit()
    db.refresh(dataset)
    return _dataset_response(db, dataset, include_cases=True)


@router.get("/datasets/{dataset_id}", response_model=DatasetResponse)
def get_dataset(dataset_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    dataset = _get_dataset(db, dataset_id, user)
    return _dataset_response(db, dataset, include_cases=True)


@router.patch("/datasets/{dataset_id}", response_model=DatasetResponse)
def update_dataset(
    dataset_id: str,
    payload: DatasetUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    dataset = _get_dataset(db, dataset_id, user)
    if payload.name is not None:
        dataset.name = payload.name.strip()
    if payload.description is not None:
        dataset.description = payload.description
    db.add(dataset)
    db.commit()
    db.refresh(dataset)
    return _dataset_response(db, dataset, include_cases=True)


@router.delete("/datasets/{dataset_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_dataset(dataset_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    dataset = _get_dataset(db, dataset_id, user)
    db.delete(dataset)
    db.commit()
    return None


@router.post("/datasets/{dataset_id}/cases", response_model=CaseResponse, status_code=status.HTTP_201_CREATED)
def create_case(
    dataset_id: str,
    payload: CaseCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    dataset = _get_dataset(db, dataset_id, user)
    document_ids = validate_document_ids(db, dataset.workspace_id, [], payload.document_ids)
    case = EvaluationCase(
        dataset_id=dataset.id,
        question=payload.question.strip(),
        expected_answer=payload.expected_answer.strip(),
        expected_keywords=payload.expected_keywords,
        document_ids=document_ids,
    )
    db.add(case)
    db.commit()
    db.refresh(case)
    return case


@router.patch("/cases/{case_id}", response_model=CaseResponse)
def update_case(
    case_id: str,
    payload: CaseUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    case = _get_case(db, case_id, user)
    dataset = db.get(EvaluationDataset, case.dataset_id)
    if payload.question is not None:
        case.question = payload.question.strip()
    if payload.expected_answer is not None:
        case.expected_answer = payload.expected_answer.strip()
    if payload.expected_keywords is not None:
        seen: list[str] = []
        for keyword in payload.expected_keywords:
            cleaned = keyword.strip()
            if cleaned and cleaned.lower() not in {item.lower() for item in seen}:
                seen.append(cleaned)
        case.expected_keywords = seen
    if payload.document_ids is not None:
        case.document_ids = validate_document_ids(db, dataset.workspace_id, [], payload.document_ids)
    db.add(case)
    db.commit()
    db.refresh(case)
    return case


@router.delete("/cases/{case_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_case(case_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    case = _get_case(db, case_id, user)
    db.delete(case)
    db.commit()
    return None


# ------------------------------- Runs -------------------------------


@router.get("/runs", response_model=list[RunResponse])
def list_runs(
    workspace_id: str,
    dataset_id: str | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, workspace_id, user)
    stmt = select(EvaluationRun).where(EvaluationRun.workspace_id == workspace_id)
    if dataset_id:
        stmt = stmt.where(EvaluationRun.dataset_id == dataset_id)
    runs = db.scalars(stmt.order_by(EvaluationRun.created_at.desc()).limit(100)).all()
    return [_run_response(db, run) for run in runs]


@router.post("/runs", response_model=RunResponse, status_code=status.HTTP_202_ACCEPTED)
def create_run(
    payload: RunCreate,
    background_tasks: BackgroundTasks,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, payload.workspace_id, user)
    dataset = _get_dataset(db, payload.dataset_id, user)
    if dataset.workspace_id != payload.workspace_id:
        raise HTTPException(status_code=400, detail={"code": "workspace_mismatch", "message": "Dataset is in another workspace."})
    kb_objects = validate_kb_ids(db, payload.workspace_id, payload.kb_ids)
    kb_ids = [kb.id for kb in kb_objects]
    case_count = db.scalar(select(func.count(EvaluationCase.id)).where(EvaluationCase.dataset_id == dataset.id)) or 0
    if case_count == 0:
        raise HTTPException(
            status_code=400,
            detail={"code": "empty_dataset", "message": "Add at least one test case before running an evaluation."},
        )
    settings = get_settings()
    try:
        get_llm_provider(settings)
    except NexusError as exc:
        raise HTTPException(
            status_code=exc.status_code,
            detail={"code": exc.code, "message": exc.message},
        ) from exc

    config = {
        "kb_ids": kb_ids,
        "top_k": payload.top_k or settings.RETRIEVAL_TOP_K,
        "use_hybrid": payload.use_hybrid,
        "rerank": payload.rerank,
        "llm_judge": payload.llm_judge,
        "generation_model": settings.GROQ_MODEL,
        "judge_model": settings.judge_model_name,
    }
    run = EvaluationRun(
        workspace_id=payload.workspace_id,
        dataset_id=dataset.id,
        created_by_id=user.id,
        status="pending",
        config=config,
        case_count=int(case_count),
    )
    db.add(run)
    db.commit()
    db.refresh(run)
    enqueue_evaluation(run.id, background_tasks)
    return _run_response(db, run)


@router.get("/runs/{run_id}", response_model=RunDetailResponse)
def get_run(run_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    run = _get_run(db, run_id, user)
    base = _run_response(db, run)
    results = db.scalars(
        select(EvaluationResult).where(EvaluationResult.run_id == run.id).order_by(EvaluationResult.created_at.asc())
    ).all()
    return RunDetailResponse(**base.model_dump(), results=[ResultResponse.model_validate(result) for result in results])


@router.delete("/runs/{run_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_run(run_id: str, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    run = _get_run(db, run_id, user)
    db.delete(run)
    db.commit()
    return None


@router.get("/runs/{run_id}/export")
def export_run(
    run_id: str,
    format: str = Query(default="csv", pattern="^(csv)$"),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    run = _get_run(db, run_id, user)
    results = db.scalars(
        select(EvaluationResult).where(EvaluationResult.run_id == run.id).order_by(EvaluationResult.created_at.asc())
    ).all()
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(
        [
            "run_id", "case_id", "question", "expected_answer", "generated_answer", "error",
            "context_precision_measured", "context_recall_measured", "retrieval_hit_rate_measured",
            "lexical_answer_overlap_measured", "retrieval_latency_ms_measured", "response_latency_ms_measured",
            "faithfulness_judge", "answer_relevance_judge", "judge_model", "judge_error",
            "prompt_tokens", "completion_tokens",
        ]
    )
    for result in results:
        measured = result.measured_metrics or {}
        judge = result.judge_metrics or {}
        writer.writerow(
            [
                run.id, result.case_id or "", result.question, result.expected_answer,
                result.generated_answer or "", result.error or "",
                measured.get("context_precision", ""), measured.get("context_recall", ""),
                measured.get("retrieval_hit_rate", ""), measured.get("lexical_answer_overlap", ""),
                measured.get("retrieval_latency_ms", ""), measured.get("response_latency_ms", ""),
                judge.get("faithfulness", ""), judge.get("answer_relevance", ""),
                judge.get("judge_model", ""), result.judge_error or "",
                result.prompt_tokens, result.completion_tokens,
            ]
        )
    filename = f"nexusrag-evaluation-{run.id[:8]}.csv"
    return Response(
        content=buffer.getvalue(),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
