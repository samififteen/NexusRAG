from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.api.deps import get_current_user, get_workspace_access
from app.core.cache import cache_get_json, cache_set_json
from app.database.session import get_db
from app.models import User
from app.schemas.analytics import AnalyticsResponse, DashboardOverview
from app.services.analytics_service import get_analytics, get_overview

router = APIRouter(prefix="/analytics", tags=["analytics"])


@router.get("/overview", response_model=DashboardOverview)
def analytics_overview(
    workspace_id: str,
    days: int = Query(default=30, ge=1, le=365),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, workspace_id, user)
    cache_key = f"analytics:{workspace_id}:overview:{days}"
    cached = cache_get_json(cache_key)
    if cached is not None:
        return cached
    data = get_overview(db, workspace_id, days)
    result = DashboardOverview.model_validate(data).model_dump(mode="json")
    cache_set_json(cache_key, result)
    return result


@router.get("", response_model=AnalyticsResponse)
def analytics_usage(
    workspace_id: str,
    start_date: date | None = None,
    end_date: date | None = None,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, workspace_id, user)
    end = end_date or date.today()
    start = start_date or (end - timedelta(days=29))
    if start > end:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_date_range", "message": "start_date must be before or equal to end_date."},
        )
    if (end - start).days > 366:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "date_range_too_large", "message": "Select a date range of 366 days or fewer."},
        )
    cache_key = f"analytics:{workspace_id}:usage:{start.isoformat()}:{end.isoformat()}"
    cached = cache_get_json(cache_key)
    if cached is not None:
        return cached
    data = get_analytics(db, workspace_id, start, end)
    result = AnalyticsResponse.model_validate(data).model_dump(mode="json")
    cache_set_json(cache_key, result)
    return result
