"""Embedding provider abstraction backed by Sentence Transformers."""
import threading
from abc import ABC, abstractmethod
from functools import lru_cache

from app.core.config import Settings, get_settings
from app.core.exceptions import EmbeddingError
from app.core.logging import get_logger

logger = get_logger(__name__)


class EmbeddingProvider(ABC):
    model_name: str

    @abstractmethod
    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        """Return one normalized vector per input text, in the same order."""

    def embed_query(self, text: str) -> list[float]:
        vectors = self.embed_documents([text])
        if not vectors:
            raise EmbeddingError("The embedding model returned no vector.")
        return vectors[0]


class SentenceTransformerEmbeddings(EmbeddingProvider):
    def __init__(self, model_name: str, device: str = "cpu", batch_size: int = 32):
        self.model_name = model_name
        self.device = device
        self.batch_size = max(1, batch_size)
        self._model = None
        self._lock = threading.Lock()

    def _load(self):
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is not None:
                return self._model
            try:
                from sentence_transformers import SentenceTransformer

                logger.info("embedding_model_loading", extra={"model": self.model_name, "device": self.device})
                self._model = SentenceTransformer(self.model_name, device=self.device)
                logger.info("embedding_model_loaded", extra={"model": self.model_name})
            except Exception as exc:
                raise EmbeddingError(
                    f"Could not load embedding model '{self.model_name}'. "
                    "Check network access to Hugging Face or pre-download the model. "
                    f"Details: {exc}"
                ) from exc
        return self._model

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        model = self._load()
        try:
            vectors = model.encode(
                texts,
                batch_size=self.batch_size,
                normalize_embeddings=True,
                convert_to_numpy=True,
                show_progress_bar=False,
            )
        except Exception as exc:
            raise EmbeddingError(f"Embedding generation failed: {exc}") from exc
        result = vectors.tolist() if hasattr(vectors, "tolist") else [list(v) for v in vectors]
        if len(result) != len(texts):
            raise EmbeddingError("Embedding model returned an unexpected number of vectors.")
        return result


@lru_cache
def _build_embedder(
    model_name: str, device: str, batch_size: int
) -> SentenceTransformerEmbeddings:
    return SentenceTransformerEmbeddings(model_name=model_name, device=device, batch_size=batch_size)


_test_embedder: EmbeddingProvider | None = None


def get_embedder(settings: Settings | None = None) -> EmbeddingProvider:
    global _test_embedder
    if _test_embedder is not None:
        return _test_embedder
    settings = settings or get_settings()
    return _build_embedder(settings.EMBEDDING_MODEL, settings.EMBEDDING_DEVICE, settings.EMBEDDING_BATCH_SIZE)


def set_embedder_for_tests(embedder: EmbeddingProvider | None) -> None:
    global _test_embedder
    _test_embedder = embedder
