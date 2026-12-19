import numpy as np
import pytest

from app.core.exceptions import EmbeddingError
from app.services.embeddings import SentenceTransformerEmbeddings, get_embedder


class _FakeModel:
    def __init__(self, fail: bool = False):
        self.fail = fail
        self.calls: list[dict] = []

    def encode(self, texts, **kwargs):
        self.calls.append({"texts": list(texts), **kwargs})
        if self.fail:
            raise RuntimeError("model exploded")
        return np.asarray([[1.0, 0.0] for _ in texts], dtype=np.float32)


def test_sentence_transformer_embeddings_batches_and_normalizes():
    embedder = SentenceTransformerEmbeddings("fake-model", device="cpu", batch_size=2)
    fake = _FakeModel()
    embedder._model = fake

    vectors = embedder.embed_documents(["one", "two", "three"])
    assert len(vectors) == 3 and vectors[0] == [1.0, 0.0]
    call = fake.calls[0]
    assert call["texts"] == ["one", "two", "three"]
    assert call["batch_size"] == 2
    assert call["normalize_embeddings"] is True
    assert call["convert_to_numpy"] is True
    assert call["show_progress_bar"] is False

    assert embedder.embed_query("query") == [1.0, 0.0]
    assert embedder.embed_documents([]) == []


def test_embedding_errors_are_wrapped():
    embedder = SentenceTransformerEmbeddings("fake-model")
    embedder._model = _FakeModel(fail=True)
    with pytest.raises(EmbeddingError, match="Embedding generation failed"):
        embedder.embed_documents(["text"])


def test_default_test_embedder_produces_normalized_vectors():
    embedder = get_embedder()
    texts = ["remote work policy", "expense report policy", "remote work policy"]
    vectors = embedder.embed_documents(texts)
    assert len(vectors) == 3
    assert len(vectors[0]) == embedder.dimension
    assert vectors[0] == vectors[2]
    assert vectors[0] != vectors[1]
    norm = sum(value * value for value in vectors[0]) ** 0.5
    assert norm == pytest.approx(1.0, abs=1e-6)
    assert embedder.embed_query("remote work") == embedder.embed_documents(["remote work"])[0]
