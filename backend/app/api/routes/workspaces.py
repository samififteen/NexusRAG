from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import (
    get_current_user,
    get_managed_workspace,
    get_workspace_access,
)
from app.core.cache import cache_delete_prefix
from app.core.logging import get_logger
from app.database.session import get_db
from app.models import Document, KnowledgeBase, User, Workspace, WorkspaceMember
from app.schemas.workspace import (
    WorkspaceCreate,
    WorkspaceMemberCreate,
    WorkspaceMemberResponse,
    WorkspaceResponse,
    WorkspaceUpdate,
)
from app.services.ingestion.storage import get_storage
from app.services.retrieval.vector_store import get_vector_store

router = APIRouter(prefix="/workspaces", tags=["workspaces"])
logger = get_logger(__name__)


def _to_response(db: Session, workspace: Workspace, role: str) -> WorkspaceResponse:
    kb_count = db.scalar(select(func.count(KnowledgeBase.id)).where(KnowledgeBase.workspace_id == workspace.id)) or 0
    doc_count = db.scalar(select(func.count(Document.id)).where(Document.workspace_id == workspace.id)) or 0
    return WorkspaceResponse(
        id=workspace.id,
        name=workspace.name,
        description=workspace.description,
        owner_id=workspace.owner_id,
        role=role,
        knowledge_base_count=int(kb_count),
        document_count=int(doc_count),
        created_at=workspace.created_at,
        updated_at=workspace.updated_at,
    )


@router.get("", response_model=list[WorkspaceResponse])
def list_workspaces(user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    owned = db.scalars(select(Workspace).where(Workspace.owner_id == user.id)).all()
    member_rows = db.execute(
        select(Workspace, WorkspaceMember.role)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user.id, Workspace.owner_id != user.id)
    ).all()
    result = [_to_response(db, ws, "owner") for ws in owned]
    result.extend(_to_response(db, ws, role) for ws, role in member_rows)
    result.sort(key=lambda item: item.created_at)
    return result


@router.post("", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED)
def create_workspace(
    payload: WorkspaceCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    workspace = Workspace(name=payload.name, description=payload.description, owner_id=user.id)
    db.add(workspace)
    db.flush()
    db.add(WorkspaceMember(workspace_id=workspace.id, user_id=user.id, role="owner"))
    db.commit()
    db.refresh(workspace)
    return _to_response(db, workspace, "owner")


@router.get("/{workspace_id}", response_model=WorkspaceResponse)
def get_workspace(
    workspace_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    workspace, role = get_workspace_access(db, workspace_id, user)
    return _to_response(db, workspace, role)


@router.patch("/{workspace_id}", response_model=WorkspaceResponse)
def update_workspace(
    workspace_id: str,
    payload: WorkspaceUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    workspace, role = get_managed_workspace(db, workspace_id, user)
    if payload.name is not None:
        workspace.name = payload.name
    if payload.description is not None:
        workspace.description = payload.description
    db.add(workspace)
    db.commit()
    db.refresh(workspace)
    cache_delete_prefix(f"analytics:{workspace_id}:")
    return _to_response(db, workspace, role)


@router.delete("/{workspace_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_workspace(
    workspace_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    workspace, role = get_workspace_access(db, workspace_id, user)
    if role != "owner":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "forbidden", "message": "Only the workspace owner can delete it."},
        )
    storage = get_storage()
    kb_ids = list(db.scalars(select(KnowledgeBase.id).where(KnowledgeBase.workspace_id == workspace_id)).all())
    documents = db.scalars(select(Document).where(Document.workspace_id == workspace_id)).all()
    for document in documents:
        storage.delete(document.stored_path)
    vector_store = get_vector_store()
    for kb_id in kb_ids:
        try:
            vector_store.delete_kb(kb_id)
        except Exception as exc:
            logger.warning("workspace_vector_cleanup_failed", extra={"kb_id": kb_id, "error": str(exc)})
    db.delete(workspace)
    db.commit()
    cache_delete_prefix(f"analytics:{workspace_id}:")
    return None


@router.get("/{workspace_id}/members", response_model=list[WorkspaceMemberResponse])
def list_members(
    workspace_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, workspace_id, user)
    rows = db.execute(
        select(WorkspaceMember, User)
        .join(User, User.id == WorkspaceMember.user_id)
        .where(WorkspaceMember.workspace_id == workspace_id)
    ).all()
    return [
        WorkspaceMemberResponse(
            id=member.id,
            workspace_id=member.workspace_id,
            user_id=member.user_id,
            role=member.role,
            email=account.email,
            full_name=account.full_name,
            created_at=member.created_at,
        )
        for member, account in rows
    ]


@router.post("/{workspace_id}/members", response_model=WorkspaceMemberResponse, status_code=status.HTTP_201_CREATED)
def add_member(
    workspace_id: str,
    payload: WorkspaceMemberCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    workspace, _ = get_managed_workspace(db, workspace_id, user)
    account = db.scalar(select(User).where(User.email == payload.email.strip().lower()))
    if account is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "user_not_found", "message": "No NexusRAG account uses that email."},
        )
    if account.id == workspace.owner_id:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "already_member", "message": "The workspace owner already has access."},
        )
    existing = db.scalar(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == workspace_id, WorkspaceMember.user_id == account.id
        )
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"code": "already_member", "message": "This user is already a workspace member."},
        )
    member = WorkspaceMember(workspace_id=workspace_id, user_id=account.id, role=payload.role)
    db.add(member)
    db.commit()
    db.refresh(member)
    return WorkspaceMemberResponse(
        id=member.id,
        workspace_id=member.workspace_id,
        user_id=member.user_id,
        role=member.role,
        email=account.email,
        full_name=account.full_name,
        created_at=member.created_at,
    )


@router.delete("/{workspace_id}/members/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_member(
    workspace_id: str,
    member_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    workspace, _ = get_managed_workspace(db, workspace_id, user)
    member = db.get(WorkspaceMember, member_id)
    if member is None or member.workspace_id != workspace_id:
        raise HTTPException(status_code=404, detail={"code": "not_found", "message": "Member not found."})
    if member.user_id == workspace.owner_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "cannot_remove_owner", "message": "The workspace owner cannot be removed."},
        )
    db.delete(member)
    db.commit()
    return None
