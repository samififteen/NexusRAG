import json
import time
from collections.abc import Iterator

from fastapi import APIRouter, Depends, HTTPException, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import (
    get_current_user,
    get_workspace_access,
    validate_document_ids,
    validate_kb_ids,
)
from app.core.cache import cache_delete_prefix
from app.core.config import get_settings
from app.core.exceptions import NexusError
from app.core.logging import get_logger
from app.core.security import utcnow
from app.database.session import get_db
from app.models import Conversation, KnowledgeBase, Message, QueryLog, User
from app.schemas.chat import (
    ChatQueryRequest,
    ChatQueryResponse,
    ChatStreamRequest,
    Citation,
    ConversationCreate,
    ConversationResponse,
    ConversationUpdate,
    MessageResponse,
    RetrievalMetadata,
)
from app.services.generation.prompts import INSUFFICIENT_ANSWER
from app.services.generation.providers import TokenUsage
from app.services.generation.rag import (
    RAGService,
    chunk_to_schema,
    finalize_answer,
    normalize_citation_markup,
)
from app.utils.text import truncate
from app.utils.tokens import estimate_tokens

router = APIRouter(prefix="/chat", tags=["chat"])
logger = get_logger(__name__)


def _sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


def _get_conversation(db: Session, conversation_id: str, user_id: str) -> Conversation:
    conversation = db.scalar(
        select(Conversation)
        .options(selectinload(Conversation.messages))
        .where(Conversation.id == conversation_id)
    )
    if conversation is None or conversation.user_id != user_id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "not_found", "message": "Conversation not found."},
        )
    return conversation


def _to_conversation_response(conversation: Conversation, include_messages: bool = False) -> ConversationResponse:
    messages = list(conversation.messages)
    last = messages[-1].content if messages else None
    return ConversationResponse(
        id=conversation.id,
        workspace_id=conversation.workspace_id,
        user_id=conversation.user_id,
        title=conversation.title,
        kb_ids=list(conversation.kb_ids or []),
        created_at=conversation.created_at,
        updated_at=conversation.updated_at,
        message_count=len(messages),
        last_message=truncate(last, 140) if last else None,
        messages=[MessageResponse.model_validate(message) for message in messages] if include_messages else None,
    )


def _top_score(sources) -> float | None:
    return max((chunk.score for chunk in sources), default=None)


def _usage_or_estimate(usage: TokenUsage | None, messages: list[dict[str, str]], answer: str) -> TokenUsage:
    if usage is not None and (usage.total_tokens > 0 or usage.prompt_tokens > 0):
        total = usage.total_tokens or usage.prompt_tokens + usage.completion_tokens
        return TokenUsage(usage.prompt_tokens, usage.completion_tokens, total)
    prompt = sum(estimate_tokens(message.get("content", "")) for message in messages)
    completion = estimate_tokens(answer)
    return TokenUsage(prompt, completion, prompt + completion)


def _retrieval_payload(prepared) -> dict:
    return {
        "sources": [chunk_to_schema(chunk).model_dump() for chunk in prepared.retrieval.chunks],
        **prepared.metadata.model_dump(),
        "context_chunks": len(prepared.bundle.sources),
        "context_tokens": prepared.bundle.token_count,
        "dropped_chunks": prepared.bundle.dropped_count,
    }


@router.get("/conversations", response_model=list[ConversationResponse])
def list_conversations(
    workspace_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, workspace_id, user)
    conversations = db.scalars(
        select(Conversation)
        .options(selectinload(Conversation.messages))
        .where(Conversation.workspace_id == workspace_id, Conversation.user_id == user.id)
        .order_by(Conversation.updated_at.desc())
        .limit(100)
    ).all()
    return [_to_conversation_response(conversation) for conversation in conversations]


@router.post("/conversations", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
def create_conversation(
    payload: ConversationCreate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, payload.workspace_id, user)
    kb_objects = validate_kb_ids(db, payload.workspace_id, payload.kb_ids)
    conversation = Conversation(
        workspace_id=payload.workspace_id,
        user_id=user.id,
        title=(payload.title or "New conversation").strip() or "New conversation",
        kb_ids=[kb.id for kb in kb_objects],
    )
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return _to_conversation_response(conversation, include_messages=True)


@router.get("/conversations/{conversation_id}", response_model=ConversationResponse)
def get_conversation(
    conversation_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = _get_conversation(db, conversation_id, user.id)
    get_workspace_access(db, conversation.workspace_id, user)
    return _to_conversation_response(conversation, include_messages=True)


@router.patch("/conversations/{conversation_id}", response_model=ConversationResponse)
def update_conversation(
    conversation_id: str,
    payload: ConversationUpdate,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = _get_conversation(db, conversation_id, user.id)
    get_workspace_access(db, conversation.workspace_id, user)
    if payload.title is not None:
        conversation.title = payload.title.strip() or conversation.title
    if payload.kb_ids is not None:
        kb_objects = validate_kb_ids(db, conversation.workspace_id, payload.kb_ids)
        conversation.kb_ids = [kb.id for kb in kb_objects]
    conversation.updated_at = utcnow()
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return _to_conversation_response(conversation, include_messages=False)


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_conversation(
    conversation_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = _get_conversation(db, conversation_id, user.id)
    get_workspace_access(db, conversation.workspace_id, user)
    db.delete(conversation)
    db.commit()
    return None


@router.delete("/conversations/{conversation_id}/messages", response_model=ConversationResponse)
def clear_conversation(
    conversation_id: str,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    conversation = _get_conversation(db, conversation_id, user.id)
    get_workspace_access(db, conversation.workspace_id, user)
    for message in list(conversation.messages):
        db.delete(message)
    conversation.title = "New conversation"
    conversation.updated_at = utcnow()
    db.add(conversation)
    db.commit()
    db.refresh(conversation)
    return _to_conversation_response(conversation, include_messages=True)


@router.post("/query", response_model=ChatQueryResponse)
def query_documents(
    payload: ChatQueryRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    get_workspace_access(db, payload.workspace_id, user)
    kb_objects = validate_kb_ids(db, payload.workspace_id, payload.kb_ids)
    kb_ids = [kb.id for kb in kb_objects]
    document_ids = validate_document_ids(db, payload.workspace_id, kb_ids, payload.document_ids)
    service = RAGService()
    log = QueryLog(
        workspace_id=payload.workspace_id,
        user_id=user.id,
        kb_ids=kb_ids,
        endpoint="api",
        query=payload.question,
    )
    started = time.perf_counter()
    try:
        prepared = service.prepare(
            db,
            payload.workspace_id,
            kb_ids,
            payload.question,
            document_ids=document_ids or None,
            top_k=payload.top_k,
            use_hybrid=payload.use_hybrid,
            rerank=payload.rerank,
            history=None,
        )
        answer = service.complete(prepared, temperature=payload.temperature)
        response = ChatQueryResponse(
            answer=answer.answer,
            supported=answer.supported,
            citations=answer.citations,
            sources=[chunk_to_schema(chunk) for chunk in answer.sources],
            retrieval_metadata=answer.retrieval_metadata or RetrievalMetadata(**prepared.metadata.model_dump()),
            model=answer.model,
            prompt_tokens=answer.usage.prompt_tokens,
            completion_tokens=answer.usage.completion_tokens,
            total_tokens=answer.usage.total_tokens,
            retrieval_latency_ms=answer.retrieval_latency_ms,
            response_latency_ms=round((time.perf_counter() - started) * 1000, 2),
        )
        log.retrieved_count = len(answer.sources)
        log.top_score = _top_score(answer.sources)
        log.retrieval_latency_ms = answer.retrieval_latency_ms
        log.response_latency_ms = response.response_latency_ms
        log.prompt_tokens = answer.usage.prompt_tokens
        log.completion_tokens = answer.usage.completion_tokens
        log.total_tokens = answer.usage.total_tokens
        log.model = answer.model or None
        log.status = "success"
        db.add(log)
        db.commit()
        cache_delete_prefix(f"analytics:{payload.workspace_id}:")
        return response
    except NexusError as exc:
        db.rollback()
        log.status = "failed"
        log.error = exc.message[:800]
        log.response_latency_ms = round((time.perf_counter() - started) * 1000, 2)
        db.add(log)
        db.commit()
        raise
    except Exception as exc:
        logger.exception("chat_query_failed", extra={"workspace_id": payload.workspace_id})
        db.rollback()
        log.status = "failed"
        log.error = str(exc)[:800]
        log.response_latency_ms = round((time.perf_counter() - started) * 1000, 2)
        db.add(log)
        db.commit()
        raise


@router.post("/stream")
def stream_chat(
    payload: ChatStreamRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    settings = get_settings()
    conversation = _get_conversation(db, payload.conversation_id, user.id)
    get_workspace_access(db, conversation.workspace_id, user)

    if payload.kb_ids is not None:
        kb_objects = validate_kb_ids(db, conversation.workspace_id, payload.kb_ids)
    else:
        wanted = list(conversation.kb_ids or [])
        kb_objects = []
        if wanted:
            found = {
                kb.id: kb
                for kb in db.scalars(
                    select(KnowledgeBase).where(
                        KnowledgeBase.workspace_id == conversation.workspace_id,
                        KnowledgeBase.id.in_(wanted),
                    )
                ).all()
            }
            kb_objects = [found[kb_id] for kb_id in wanted if kb_id in found]
    kb_ids = [kb.id for kb in kb_objects]
    if not kb_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "knowledge_base_required", "message": "Select at least one knowledge base before asking a question."},
        )
    document_ids = validate_document_ids(db, conversation.workspace_id, kb_ids, payload.document_ids)

    messages = list(conversation.messages)
    target: Message | None = None
    user_message: Message | None = None
    if payload.regenerate_message_id:
        target = next((m for m in messages if m.id == payload.regenerate_message_id), None)
        if target is None or target.role != "assistant":
            raise HTTPException(status_code=404, detail={"code": "not_found", "message": "The answer to regenerate was not found."})
        target_index = messages.index(target)
        if any(m.role == "assistant" and m.created_at > target.created_at for m in messages):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={"code": "not_latest", "message": "Only the latest answer in a conversation can be regenerated."},
            )
        if target_index == 0 or messages[target_index - 1].role != "user":
            raise HTTPException(status_code=400, detail={"code": "invalid_regenerate", "message": "No question is linked to this answer."})
        user_message = messages[target_index - 1]
        question = user_message.content
        history_messages = messages[: target_index - 1]
    else:
        if not payload.question:
            raise HTTPException(status_code=422, detail={"code": "question_required", "message": "A question is required."})
        question = payload.question
        history_messages = messages

    history = [
        {"role": message.role, "content": message.content}
        for message in history_messages
        if message.role in {"user", "assistant"} and message.content
    ][-settings.CHAT_HISTORY_MESSAGES :]

    service = RAGService(settings)
    prepared = service.prepare(
        db,
        conversation.workspace_id,
        kb_ids,
        question,
        document_ids=document_ids or None,
        top_k=payload.top_k,
        use_hybrid=payload.use_hybrid,
        rerank=payload.rerank,
        history=history,
    )
    # Raises LLMNotConfiguredError (HTTP 503) before any messages are changed.
    provider = service.ensure_provider(prepared)

    if target is not None:
        db.delete(target)
    else:
        user_message = Message(conversation_id=conversation.id, role="user", content=question)
        db.add(user_message)
    if not conversation.messages or conversation.title.strip().lower() in {"new conversation", ""}:
        conversation.title = truncate(question, 72)
    if payload.kb_ids is not None:
        conversation.kb_ids = kb_ids
    conversation.updated_at = utcnow()
    db.add(conversation)
    db.commit()
    db.refresh(user_message)

    temperature = settings.LLM_TEMPERATURE if payload.temperature is None else payload.temperature
    sources_payload = [chunk_to_schema(chunk).model_dump(mode="json") for chunk in prepared.retrieval.chunks]
    retrieval_metadata = _retrieval_payload(prepared)
    user_message_id = user_message.id
    conversation_id = conversation.id
    workspace_id = conversation.workspace_id
    max_tokens = settings.LLM_MAX_TOKENS

    def generate() -> Iterator[str]:
        yield _sse(
            "start",
            {"conversation_id": conversation_id, "user_message_id": user_message_id, "title": conversation.title},
        )
        yield _sse("sources", {"sources": sources_payload, "retrieval": prepared.metadata.model_dump(mode="json")})

        started = time.perf_counter()
        answer_parts: list[str] = []
        usage: TokenUsage | None = None
        model_name = provider.model_name if provider else ""
        citations: list[Citation] = []
        supported = False
        error_message: str | None = None

        if not prepared.bundle.sources or provider is None:
            answer_parts.append(INSUFFICIENT_ANSWER)
            yield _sse("token", {"token": INSUFFICIENT_ANSWER})
        else:
            try:
                for event in provider.stream(
                    prepared.messages, temperature=temperature, max_tokens=max_tokens
                ):
                    if event.model:
                        model_name = event.model
                    if event.usage is not None:
                        usage = event.usage
                    if event.delta:
                        delta = normalize_citation_markup(event.delta)
                        answer_parts.append(delta)
                        yield _sse("token", {"token": delta})
            except NexusError as exc:
                error_message = exc.message
            except Exception as exc:  # never expose internals to the browser
                logger.exception("chat_stream_failed", extra={"conversation_id": conversation_id})
                error_message = "The answer could not be generated. Check the LLM provider configuration and try again."
                _ = exc

        answer_text = "".join(answer_parts).strip()
        final_usage = _usage_or_estimate(usage, prepared.messages, answer_text)
        response_latency_ms = round((time.perf_counter() - started) * 1000, 2)

        if error_message is None:
            citations, supported = finalize_answer(answer_text, prepared.bundle)

        assistant = Message(
            conversation_id=conversation_id,
            role="assistant",
            content=answer_text,
            citations=[citation.model_dump(mode="json") for citation in (citations if error_message is None else [])],
            retrieval_metadata=retrieval_metadata,
            model=model_name or None,
            prompt_tokens=final_usage.prompt_tokens,
            completion_tokens=final_usage.completion_tokens,
            total_tokens=final_usage.total_tokens,
            latency_ms=response_latency_ms,
            retrieval_latency_ms=prepared.metadata.retrieval_latency_ms,
            supported=supported if error_message is None else False,
            error=error_message,
        )
        db.add(assistant)
        db.add(
            QueryLog(
                workspace_id=workspace_id,
                user_id=user.id,
                kb_ids=kb_ids,
                conversation_id=conversation_id,
                endpoint="chat",
                query=question,
                retrieved_count=len(prepared.retrieval.chunks),
                top_score=_top_score(prepared.retrieval.chunks),
                retrieval_latency_ms=prepared.metadata.retrieval_latency_ms,
                response_latency_ms=response_latency_ms,
                prompt_tokens=final_usage.prompt_tokens,
                completion_tokens=final_usage.completion_tokens,
                total_tokens=final_usage.total_tokens,
                model=model_name or None,
                status="failed" if error_message else "success",
                error=error_message,
            )
        )
        try:
            conv = db.get(Conversation, conversation_id)
            if conv is not None:
                conv.updated_at = utcnow()
                db.add(conv)
            db.commit()
            db.refresh(assistant)
        except Exception:
            logger.exception("chat_persist_failed", extra={"conversation_id": conversation_id})
            db.rollback()
            yield _sse("error", {"detail": {"code": "persist_failed", "message": "The answer was generated but could not be saved."}})
            return
        finally:
            cache_delete_prefix(f"analytics:{workspace_id}:")

        if error_message is not None:
            yield _sse("error", {"detail": {"code": "generation_failed", "message": error_message}})
            return

        yield _sse(
            "done",
            {
                "message": MessageResponse.model_validate(assistant).model_dump(mode="json"),
                "conversation_id": conversation_id,
                "title": conv.title if conv is not None else conversation.title,
            },
        )

    headers = {"Cache-Control": "no-cache", "Connection": "keep-alive", "X-Accel-Buffering": "no"}
    return StreamingResponse(generate(), media_type="text/event-stream", headers=headers)
