from datetime import UTC, datetime

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.core.config import get_settings
from app.core.logging import get_logger
from app.core.security import (
    TokenError,
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    hash_token,
    utcnow,
    verify_password,
)
from app.database.session import get_db
from app.models import RefreshToken, User, Workspace, WorkspaceMember
from app.schemas.auth import LoginRequest, RegisterRequest, TokenResponse, UserResponse

router = APIRouter(prefix="/auth", tags=["auth"])
logger = get_logger(__name__)


def _aware(value: datetime) -> datetime:
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def _set_refresh_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        key=settings.REFRESH_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
        path="/api/auth",
    )


def _clear_refresh_cookie(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie(key=settings.REFRESH_COOKIE_NAME, path="/api/auth")


def _issue_session(db: Session, response: Response, user: User, request: Request) -> TokenResponse:
    settings = get_settings()
    refresh_token, expires_at = create_refresh_token(user.id)
    db.add(
        RefreshToken(
            user_id=user.id,
            token_hash=hash_token(refresh_token),
            expires_at=expires_at,
            user_agent=(request.headers.get("user-agent") or "")[:255] or None,
        )
    )
    db.commit()
    _set_refresh_cookie(response, refresh_token)
    return TokenResponse(
        access_token=create_access_token(user.id),
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=UserResponse.model_validate(user),
    )


@router.post("/register", response_model=TokenResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    existing = db.scalar(select(User).where(User.email == email))
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "email_taken", "message": "An account with this email already exists."},
        )
    user = User(email=email, full_name=payload.full_name, password_hash=hash_password(payload.password))
    db.add(user)
    db.flush()
    workspace = Workspace(
        name=f"{payload.full_name.split()[0]}'s Workspace",
        description="Personal workspace",
        owner_id=user.id,
    )
    db.add(workspace)
    db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role="owner"))
    db.commit()
    db.refresh(user)
    logger.info("user_registered", extra={"user_id": user.id})
    return _issue_session(db, response, user, request)


@router.post("/login", response_model=TokenResponse)
def login(payload: LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    email = payload.email.strip().lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "invalid_credentials", "message": "Invalid email or password."},
        )
    return _issue_session(db, response, user, request)


@router.post("/refresh", response_model=TokenResponse)
def refresh(request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    raw_token = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"code": "invalid_refresh", "message": "Your session has expired. Please sign in again."},
    )
    if not raw_token:
        raise unauthorized
    try:
        payload = decode_token(raw_token, expected_type="refresh")
    except TokenError:
        _clear_refresh_cookie(response)
        raise unauthorized from None

    stored = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
    if stored is None:
        _clear_refresh_cookie(response)
        raise unauthorized

    user = db.get(User, payload["sub"])
    if stored.revoked_at is not None:
        # Reuse of a rotated token: revoke every session for this user.
        db.execute(
            update(RefreshToken)
            .where(RefreshToken.user_id == stored.user_id, RefreshToken.revoked_at.is_(None))
            .values(revoked_at=utcnow())
        )
        db.commit()
        _clear_refresh_cookie(response)
        logger.warning("refresh_token_reuse_detected", extra={"user_id": stored.user_id})
        raise unauthorized
    if user is None or stored.user_id != user.id or _aware(stored.expires_at) <= utcnow():
        stored.revoked_at = utcnow()
        db.commit()
        _clear_refresh_cookie(response)
        raise unauthorized

    stored.revoked_at = utcnow()
    db.commit()
    return _issue_session(db, response, user, request)


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    raw_token = request.cookies.get(settings.REFRESH_COOKIE_NAME)
    if raw_token:
        stored = db.scalar(select(RefreshToken).where(RefreshToken.token_hash == hash_token(raw_token)))
        if stored is not None and stored.revoked_at is None:
            stored.revoked_at = utcnow()
            db.commit()
    _clear_refresh_cookie(response)
    return {"message": "Signed out."}


@router.get("/me", response_model=UserResponse)
def me(user: User = Depends(get_current_user)):
    return user
