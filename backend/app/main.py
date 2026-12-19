"""NexusRAG FastAPI application entry point."""
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError

from app.api.routes import analytics, auth, chat, documents, evaluation, knowledge_bases, search, users, workspaces
from app.core.config import get_settings
from app.core.exceptions import NexusError
from app.core.logging import configure_logging, get_logger
from app.core.rate_limit import RateLimitMiddleware, build_rate_limiter
from app.database.session import create_tables

settings = get_settings()
configure_logging(settings.LOG_LEVEL)
logger = get_logger("nexusrag.api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings.storage_path.mkdir(parents=True, exist_ok=True)
    settings.chroma_path.mkdir(parents=True, exist_ok=True)
    if settings.AUTO_CREATE_TABLES:
        create_tables()
    logger.info(
        "application_started",
        extra={
            "environment": settings.ENVIRONMENT,
            "llm_provider": settings.LLM_PROVIDER,
            "llm_configured": settings.llm_configured,
            "celery_enabled": settings.CELERY_ENABLED,
            "rerank_enabled": settings.RERANK_ENABLED,
        },
    )
    yield
    logger.info("application_stopped")


app = FastAPI(
    title="NexusRAG API",
    description=(
        "Enterprise AI knowledge platform: document ingestion, hybrid retrieval, "
        "cross-encoder reranking, grounded generation with citations, search, analytics and evaluation."
    ),
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
    openapi_url="/openapi.json",
)

if settings.RATE_LIMIT_ENABLED:
    app.add_middleware(RateLimitMiddleware, limiter=build_rate_limiter())

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Request-ID"],
    expose_headers=["X-Request-ID", "X-RateLimit-Limit", "X-RateLimit-Remaining", "Content-Disposition"],
    max_age=600,
)


@app.middleware("http")
async def request_context(request: Request, call_next):
    request_id = request.headers.get("x-request-id") or str(uuid.uuid4())
    request.state.request_id = request_id
    started = time.perf_counter()
    try:
        response = await call_next(request)
    except Exception:
        logger.exception(
            "unhandled_request_error",
            extra={"request_id": request_id, "method": request.method, "path": request.url.path},
        )
        raise
    duration_ms = round((time.perf_counter() - started) * 1000, 2)
    response.headers["X-Request-ID"] = request_id
    if request.url.path not in {"/health"}:
        logger.info(
            "http_request",
            extra={
                "request_id": request_id,
                "method": request.method,
                "path": request.url.path,
                "status_code": response.status_code,
                "duration_ms": duration_ms,
            },
        )
    return response


@app.exception_handler(NexusError)
async def nexus_error_handler(request: Request, exc: NexusError):
    logger.warning(
        "domain_error",
        extra={
            "request_id": getattr(request.state, "request_id", None),
            "code": exc.code,
            "path": request.url.path,
            "detail": exc.message,
        },
    )
    return JSONResponse(status_code=exc.status_code, content={"detail": {"code": exc.code, "message": exc.message}})


@app.exception_handler(RequestValidationError)
async def validation_error_handler(request: Request, exc: RequestValidationError):
    errors = []
    for error in exc.errors():
        location = ".".join(str(part) for part in error.get("loc", []) if part not in {"body", "query", "path"})
        errors.append({"field": location, "message": error.get("msg", "Invalid value")})
    first = errors[0]["message"] if errors else "Invalid request."
    field = errors[0]["field"] if errors else ""
    message = f"{field}: {first}" if field else first
    return JSONResponse(
        status_code=422,
        content={"detail": {"code": "validation_error", "message": message, "errors": errors}},
    )


@app.exception_handler(Exception)
async def unhandled_error_handler(request: Request, exc: Exception):
    logger.exception(
        "unhandled_server_error",
        extra={"request_id": getattr(request.state, "request_id", None), "path": request.url.path},
    )
    return JSONResponse(
        status_code=500,
        content={"detail": {"code": "internal_error", "message": "An unexpected server error occurred."}},
    )


@app.get("/", tags=["system"])
def root():
    return {"name": "NexusRAG API", "version": app.version, "docs": "/docs", "health": "/health"}


@app.get("/health", tags=["system"])
def health():
    database_ok = True
    try:
        from app.database.session import SessionLocal

        with SessionLocal() as db:
            db.execute(text("SELECT 1"))
    except SQLAlchemyError:
        database_ok = False
    body = {
        "status": "ok" if database_ok else "degraded",
        "database": "ok" if database_ok else "unavailable",
        "llm_provider": settings.LLM_PROVIDER,
        "llm_configured": settings.llm_configured,
        "rerank_enabled": settings.RERANK_ENABLED,
        "celery_enabled": settings.CELERY_ENABLED,
        "redis_enabled": settings.REDIS_ENABLED,
        "environment": settings.ENVIRONMENT,
    }
    return JSONResponse(status_code=200 if database_ok else 503, content=body)


API_PREFIX = settings.API_PREFIX
for api_router in (
    auth.router,
    users.router,
    workspaces.router,
    knowledge_bases.router,
    documents.router,
    chat.router,
    search.router,
    analytics.router,
    evaluation.router,
):
    app.include_router(api_router, prefix=API_PREFIX)
