"""Application settings loaded from environment variables."""
from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parents[2]
PROJECT_ROOT = BACKEND_DIR.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(str(PROJECT_ROOT / ".env"), str(BACKEND_DIR / ".env")),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Application
    APP_NAME: str = "NexusRAG"
    ENVIRONMENT: str = "development"
    DEBUG: bool = False
    API_PREFIX: str = "/api"
    LOG_LEVEL: str = "INFO"
    AUTO_CREATE_TABLES: bool = True

    # Security
    SECRET_KEY: str = "dev-only-change-this-secret-key-in-production-please"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    REFRESH_COOKIE_NAME: str = "nexus_refresh"
    COOKIE_SECURE: bool = False
    COOKIE_SAMESITE: str = "lax"

    # CORS (comma-separated list)
    CORS_ORIGINS: str = "http://localhost:3000,http://127.0.0.1:3000"

    # Database
    DATABASE_URL: str = "sqlite:///./nexusrag.db"
    DB_ECHO: bool = False
    DB_POOL_SIZE: int = 5
    DB_MAX_OVERFLOW: int = 10

    # Redis / cache / rate limiting
    REDIS_URL: str = "redis://localhost:6379/0"
    REDIS_ENABLED: bool = False
    CACHE_TTL_SECONDS: int = 30
    RATE_LIMIT_ENABLED: bool = True
    RATE_LIMIT_REQUESTS: int = 180
    RATE_LIMIT_WINDOW_SECONDS: int = 60

    # Storage and uploads
    STORAGE_DIR: str = "./data/uploads"
    CHROMA_PERSIST_DIR: str = "./data/chroma"
    MAX_UPLOAD_SIZE_MB: int = 25
    ALLOWED_EXTENSIONS: str = "pdf,docx,pptx,csv,txt,md"

    # Chunking
    CHUNK_SIZE_WORDS: int = 180
    CHUNK_OVERLAP_WORDS: int = 35

    # Embeddings and vector store
    EMBEDDING_PROVIDER: str = "sentence_transformers"
    EMBEDDING_MODEL: str = "BAAI/bge-small-en-v1.5"
    EMBEDDING_DEVICE: str = "cpu"
    EMBEDDING_BATCH_SIZE: int = 32
    VECTOR_COLLECTION_PREFIX: str = "nexusrag_kb_"
    VECTOR_MIN_CANDIDATES: int = 20

    # Retrieval
    RETRIEVAL_TOP_K: int = 6
    RETRIEVAL_CANDIDATES_PER_KB: int = 12
    SIMILARITY_THRESHOLD: float = 0.25
    HYBRID_VECTOR_WEIGHT: float = 0.65
    HYBRID_KEYWORD_WEIGHT: float = 0.35
    RRF_K: int = 60

    # Reranking (optional cross-encoder)
    RERANK_ENABLED: bool = False
    RERANK_MODEL: str = "cross-encoder/ms-marco-MiniLM-L-6-v2"
    RERANK_TOP_N: int = 6

    # Context construction
    CONTEXT_MAX_TOKENS: int = 3200
    CONTEXT_MAX_CHUNKS: int = 8
    CHAT_HISTORY_MESSAGES: int = 6

    # LLM provider
    LLM_PROVIDER: str = "groq"
    GROQ_API_KEY: str = ""
    GROQ_BASE_URL: str = "https://api.groq.com/openai/v1"
    GROQ_MODEL: str = "llama-3.3-70b-versatile"
    LLM_TEMPERATURE: float = 0.1
    LLM_MAX_TOKENS: int = 900
    LLM_TIMEOUT_SECONDS: float = 45.0
    LLM_MAX_RETRIES: int = 2
    JUDGE_MODEL: str = ""

    # Background jobs
    CELERY_ENABLED: bool = False
    CELERY_BROKER_URL: str = "redis://localhost:6379/1"
    CELERY_RESULT_BACKEND: str = "redis://localhost:6379/2"

    @property
    def cors_origins(self) -> list[str]:
        return [origin.strip() for origin in self.CORS_ORIGINS.split(",") if origin.strip()]

    @property
    def allowed_extensions(self) -> set[str]:
        return {ext.strip().lower().lstrip(".") for ext in self.ALLOWED_EXTENSIONS.split(",") if ext.strip()}

    @property
    def max_upload_bytes(self) -> int:
        return self.MAX_UPLOAD_SIZE_MB * 1024 * 1024

    @property
    def llm_configured(self) -> bool:
        if self.LLM_PROVIDER.lower() == "groq":
            return bool(self.GROQ_API_KEY.strip())
        return False

    @property
    def judge_model_name(self) -> str:
        return self.JUDGE_MODEL.strip() or self.GROQ_MODEL

    @property
    def storage_path(self) -> Path:
        path = Path(self.STORAGE_DIR).expanduser()
        return path if path.is_absolute() else (Path.cwd() / path)

    @property
    def chroma_path(self) -> Path:
        path = Path(self.CHROMA_PERSIST_DIR).expanduser()
        return path if path.is_absolute() else (Path.cwd() / path)


@lru_cache
def get_settings() -> Settings:
    return Settings()
