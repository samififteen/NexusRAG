"""Shared API dependencies: authentication and authorization helpers."""
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.security import TokenError, decode_token
from app.database.session import get_db
from app.models import Document, KnowledgeBase, User, Workspace, WorkspaceMember

bearer_scheme = HTTPBearer(auto_error=False, description="JWT access token")

MANAGER_ROLES = {"owner", "admin"}


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    unauthorized = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail={"code": "unauthorized", "message": "Authentication is required."},
        headers={"WWW-Authenticate": "Bearer"},
    )
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise unauthorized
    try:
        payload = decode_token(credentials.credentials, expected_type="access")
    except TokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"code": "invalid_token", "message": str(exc)},
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc
    user = db.get(User, payload["sub"])
    if user is None:
        raise unauthorized
    return user


def get_workspace_role(db: Session, workspace_id: str, user_id: str) -> tuple[Workspace, str] | None:
    workspace = db.get(Workspace, workspace_id)
    if workspace is None:
        return None
    if workspace.owner_id == user_id:
        return workspace, "owner"
    membership = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    if membership is None:
        return None
    return workspace, membership.role


def get_workspace_access(db: Session, workspace_id: str, user: User) -> tuple[Workspace, str]:
    """Return the workspace and role. Use 404 to avoid leaking workspace existence."""
    result = get_workspace_role(db, workspace_id, user.id)
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "message": "Workspace not found."},
        )
    return result


def get_managed_workspace(db: Session, workspace_id: str, user: User) -> tuple[Workspace, str]:
    workspace, role = get_workspace_access(db, workspace_id, user)
    if role not in MANAGER_ROLES:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "forbidden", "message": "Workspace owner or admin access is required."},
        )
    return workspace, role


def get_knowledge_base_access(
    db: Session, kb_id: str, user_id: str
) -> tuple[KnowledgeBase, Workspace, str]:
    kb = db.get(KnowledgeBase, kb_id)
    if kb is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "message": "Knowledge base not found."},
        )
    result = get_workspace_role(db, kb.workspace_id, user_id)
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "message": "Knowledge base not found."},
        )
    workspace, role = result
    return kb, workspace, role


def get_document_access(db: Session, document_id: str, user_id: str) -> tuple[Document, Workspace, str]:
    document = db.get(Document, document_id)
    if document is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "message": "Document not found."},
        )
    result = get_workspace_role(db, document.workspace_id, user_id)
    if result is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "message": "Document not found."},
        )
    workspace, role = result
    return document, workspace, role


def validate_kb_ids(db: Session, workspace_id: str, kb_ids: list[str]) -> list[KnowledgeBase]:
    """Ensure every knowledge base belongs to the workspace. Deduplicate while preserving order."""
    unique_ids = list(dict.fromkeys(kb_ids))
    if not unique_ids:
        return []
    rows = db.scalars(
        select(KnowledgeBase).where(
            KnowledgeBase.workspace_id == workspace_id,
            KnowledgeBase.id.in_(unique_ids),
        )
    ).all()
    by_id = {row.id: row for row in rows}
    if len(by_id) != len(unique_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_knowledge_base", "message": "One or more knowledge bases are not in this workspace."},
        )
    return [by_id[kb_id] for kb_id in unique_ids]


def validate_document_ids(
    db: Session, workspace_id: str, kb_ids: list[str], document_ids: list[str]
) -> list[str]:
    unique_ids = list(dict.fromkeys(document_ids))
    if not unique_ids:
        return []
    rows = db.scalars(
        select(Document.id).where(
            Document.workspace_id == workspace_id,
            Document.id.in_(unique_ids),
        )
    ).all()
    if len(rows) != len(unique_ids):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "invalid_document", "message": "One or more documents are not in this workspace."},
        )
    if kb_ids:
        mismatched = db.scalars(
            select(Document.id).where(Document.id.in_(unique_ids), Document.kb_id.notin_(kb_ids))
        ).all()
        if mismatched:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "invalid_document", "message": "One or more documents do not belong to the selected knowledge bases."},
            )
    return unique_ids
