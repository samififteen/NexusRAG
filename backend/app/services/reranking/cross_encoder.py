"""Optional cross-encoder reranking stage."""
import math
import threading
from dataclasses import replace
from functools import lru_cache

from app.core.config import Settings, get_settings
from app.core.logging import get_logger
from app.services.retrieval.types import RetrievedChunk

logger = get_logger(__name__)


class RerankerError(Exception):
    pass


def _sigmoid(value: float) -> float:
    if value >= 0:
        z = math.exp(-value)
        return 1.0 / (1.0 + z)
    z = math.exp(value)
    return z / (1.0 + z)


class CrossEncoderReranker:
    def __init__(self, model_name: str):
        self.model_name = model_name
        self._model = None
        self._lock = threading.Lock()

    def _load(self):
        if self._model is not None:
            return self._model
        with self._lock:
            if self._model is not None:
                return self._model
            try:
                from sentence_transformers import CrossEncoder

                logger.info("reranker_loading", extra={"model": self.model_name})
                self._model = CrossEncoder(self.model_name)
                logger.info("reranker_loaded", extra={"model": self.model_name})
            except Exception as exc:
                raise RerankerError(
                    f"Could not load reranking model '{self.model_name}': {exc}"
                ) from exc
        return self._model

    def rerank(self, query: str, chunks: list[RetrievedChunk], top_n: int = 6) -> list[RetrievedChunk]:
        if not chunks:
            return []
        try:
            model = self._load()
            pairs = [(query, chunk.content) for chunk in chunks]
            raw_scores = model.predict(pairs)
            if hasattr(raw_scores, "tolist"):
                raw_scores = raw_scores.tolist()
            if not isinstance(raw_scores, list | tuple):
                raw_scores = [raw_scores]
            if len(raw_scores) != len(chunks):
                raise RerankerError("Reranker returned an unexpected number of scores.")
        except RerankerError:
            raise
        except Exception as exc:
            raise RerankerError(f"Reranking failed: {exc}") from exc

        rescored: list[RetrievedChunk] = []
        for chunk, raw_score in zip(chunks, raw_scores, strict=True):
            logit = float(raw_score)
            rescored.append(
                replace(chunk, rerank_score=logit, score=_sigmoid(logit)),
            )
        rescored.sort(key=lambda item: item.rerank_score if item.rerank_score is not None else -1e9, reverse=True)
        return rescored[: max(1, top_n)]


@lru_cache
def _build_reranker(model_name: str) -> CrossEncoderReranker:
    return CrossEncoderReranker(model_name)


_test_reranker = None


def get_reranker(settings: Settings | None = None):
    if _test_reranker is not None:
        return _test_reranker
    settings = settings or get_settings()
    return _build_reranker(settings.RERANK_MODEL)


def set_reranker_for_tests(reranker) -> None:
    global _test_reranker
    _test_reranker = reranker
