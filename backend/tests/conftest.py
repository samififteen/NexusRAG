"""Test configuration.

Environment variables are set before importing the application so tests use
isolated SQLite storage, a temporary Chroma directory and deterministic fake
embedding/LLM providers (no network, no API cost).
"""
import hashlib
import json
import os
import shutil
import tempfile
from collections.abc import Iterator
from pathlib import Path

import pytest

TEST_ROOT = Path(tempfile.mkdtemp(prefix="nexusrag-tests-"))
(TEST_ROOT / "uploads").mkdir(parents=True, exist_ok=True)
(TEST_ROOT / "chroma").mkdir(parents=True, exist_ok=True)

os.environ.update(
    {
        "ENVIRONMENT": "test",
        "SECRET_KEY": "test-secret-key-that-is-long-enough-for-tests-only",
        "DATABASE_URL": f"sqlite:///{(TEST_ROOT / 'test.db').as_posix()}",
        "STORAGE_DIR": str(TEST_ROOT / "uploads"),
        "CHROMA_PERSIST_DIR": str(TEST_ROOT / "chroma"),
        "REDIS_ENABLED": "false",
        "RATE_LIMIT_ENABLED": "false",
        "CELERY_ENABLED": "false",
        "AUTO_CREATE_TABLES": "true",
        "GROQ_API_KEY": "",
        "RERANK_ENABLED": "false",
        "SIMILARITY_THRESHOLD": "0.05",
        "RETRIEVAL_TOP_K": "5",
        "CHUNK_SIZE_WORDS": "60",
        "CHUNK_OVERLAP_WORDS": "10",
        "CONTEXT_MAX_CHUNKS": "4",
        "CONTEXT_MAX_TOKENS": "2000",
        "EMBEDDING_MODEL": "test-hash-embeddings",
        "LLM_MAX_RETRIES": "0",
        "LOG_LEVEL": "WARNING",
    }
)

from fastapi.testclient import TestClient  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.database.session import Base, engine  # noqa: E402
from app.main import app  # noqa: E402
from app.services.embeddings import EmbeddingProvider, set_embedder_for_tests  # noqa: E402
from app.services.generation.providers import (  # noqa: E402
    BaseLLMProvider,
    LLMResult,
    StreamEvent,
    TokenUsage,
    configure_provider_for_tests,
)
from app.services.reranking import set_reranker_for_tests  # noqa: E402
from app.services.retrieval.vector_store import reset_vector_store_cache  # noqa: E402
from app.utils.tokens import content_terms  # noqa: E402

DEFAULT_PASSWORD = "Correct-Horse-42!"
DEFAULT_ANSWER = "Based on the provided documents, the policy allows remote work three days per week. [Source 1]"
INSUFFICIENT_SENTENCE = "I couldn't find enough information in the provided documents to answer this question."


class HashingEmbeddings(EmbeddingProvider):
    """Deterministic bag-of-words hashing embeddings for offline tests."""

    model_name = "test-hash-embeddings"
    dimension = 512

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        vectors: list[list[float]] = []
        for text in texts:
            vector = [0.0] * self.dimension
            for term in content_terms(text):
                index = int(hashlib.md5(term.encode("utf-8")).hexdigest()[:8], 16) % self.dimension
                vector[index] += 1.0
            norm = sum(value * value for value in vector) ** 0.5
            if norm == 0:
                vector[0] = 1.0
            else:
                vector = [value / norm for value in vector]
            vectors.append(vector)
        return vectors


class FakeLLMProvider(BaseLLMProvider):
    """Deterministic LLM used to exercise prompts, citations and persistence."""

    model_name = "fake-groq-model"

    def __init__(self, answer: str | None = None, judge_raw: str | None = None, fail: bool = False):
        self.answer = answer
        self.judge_raw = judge_raw
        self.fail = fail
        self.calls: list[dict] = []

    def _is_judge(self, messages: list[dict[str, str]]) -> bool:
        return "evaluation judge" in (messages[0].get("content", "").lower() if messages else "")

    def _respond(self, messages: list[dict[str, str]], model: str | None) -> str:
        self.calls.append({"messages": messages, "model": model})
        if self.fail:
            raise RuntimeError("fake provider failure")
        if self._is_judge(messages):
            if self.judge_raw is not None:
                return self.judge_raw
            return json.dumps({"faithfulness": 0.8, "answer_relevance": 0.9, "reasoning": "Mostly supported."})
        return self.answer if self.answer is not None else DEFAULT_ANSWER

    def generate(self, messages, *, temperature=None, max_tokens=None, model=None) -> LLMResult:
        content = self._respond(messages, model)
        return LLMResult(
            content=content,
            model=model or self.model_name,
            usage=TokenUsage(prompt_tokens=42, completion_tokens=12, total_tokens=54),
            finish_reason="stop",
        )

    def stream(self, messages, *, temperature=None, max_tokens=None, model=None) -> Iterator[StreamEvent]:
        content = self._respond(messages, model)
        words = content.split(" ")
        for index, word in enumerate(words):
            token = word if index == len(words) - 1 else word + " "
            yield StreamEvent(delta=token, model=model or self.model_name)
        yield StreamEvent(
            model=model or self.model_name,
            usage=TokenUsage(prompt_tokens=42, completion_tokens=12, total_tokens=54),
        )


@pytest.fixture(autouse=True)
def isolated_state():
    Base.metadata.drop_all(engine)
    Base.metadata.create_all(engine)
    uploads = Path(get_settings().STORAGE_DIR)
    shutil.rmtree(uploads, ignore_errors=True)
    uploads.mkdir(parents=True, exist_ok=True)
    reset_vector_store_cache()
    set_embedder_for_tests(HashingEmbeddings())
    set_reranker_for_tests(None)
    configure_provider_for_tests(FakeLLMProvider())
    yield
    configure_provider_for_tests(None)
    set_embedder_for_tests(None)
    set_reranker_for_tests(None)


@pytest.fixture
def client():
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def make_client():
    clients: list[TestClient] = []

    def _make() -> TestClient:
        test_client = TestClient(app)
        test_client.__enter__()
        clients.append(test_client)
        return test_client

    yield _make
    for test_client in clients:
        test_client.__exit__(None, None, None)


@pytest.fixture
def register_user():
    def _register(
        client: TestClient,
        email: str = "ada@example.com",
        full_name: str = "Ada Lovelace",
        password: str = DEFAULT_PASSWORD,
    ) -> tuple[str, dict]:
        response = client.post(
            "/api/auth/register",
            json={"email": email, "full_name": full_name, "password": password},
        )
        assert response.status_code == 201, response.text
        body = response.json()
        return body["access_token"], body["user"]

    return _register


@pytest.fixture
def workspace(client, register_user):
    token, user = register_user(client)
    response = client.get("/api/workspaces", headers={"Authorization": f"Bearer {token}"})
    assert response.status_code == 200, response.text
    return {"token": token, "user": user, "workspace": response.json()[0]}


@pytest.fixture
def create_kb(client):
    def _create(token: str, workspace_id: str, name: str = "Product Docs", description: str | None = None) -> dict:
        response = client.post(
            "/api/knowledge-bases",
            headers={"Authorization": f"Bearer {token}"},
            json={"workspace_id": workspace_id, "name": name, "description": description},
        )
        assert response.status_code == 201, response.text
        return response.json()

    return _create


@pytest.fixture
def upload_file(client):
    def _upload(token: str, kb_id: str, filename: str = "notes.txt", content: str | bytes = "hello", content_type: str = "text/plain"):
        data = content.encode("utf-8") if isinstance(content, str) else content
        return client.post(
            f"/api/documents/upload?kb_id={kb_id}",
            headers={"Authorization": f"Bearer {token}"},
            files=[("files", (filename, data, content_type))],
        )

    return _upload


@pytest.fixture
def seeded(client, register_user, create_kb, upload_file):
    """Workspace with two knowledge bases and three processed documents."""
    token, user = register_user(client)
    headers = {"Authorization": f"Bearer {token}"}
    workspace_id = client.get("/api/workspaces", headers=headers).json()[0]["id"]
    hr_kb = create_kb(token, workspace_id, name="HR Policies", description="People policies")
    it_kb = create_kb(token, workspace_id, name="IT Handbook", description="Systems and access")

    hr_remote = upload_file(
        token,
        hr_kb["id"],
        "remote-work.txt",
        "Remote work policy. Employees may work remotely three days per week with manager approval. "
        "Core collaboration hours are 10:00 to 15:00.",
    ).json()["documents"][0]
    hr_leave = upload_file(
        token,
        hr_kb["id"],
        "leave-policy.txt",
        "Leave policy. Full-time employees receive twenty vacation days each year. "
        "Unused vacation days may be carried over until March of the next year.",
    ).json()["documents"][0]
    it_vpn = upload_file(
        token,
        it_kb["id"],
        "vpn-guide.txt",
        "VPN access policy. Connect to the corporate VPN with the Okta Verify app. "
        "If the VPN fails, reset your password from the IT service portal.",
    ).json()["documents"][0]

    return {
        "token": token,
        "user": user,
        "headers": headers,
        "workspace_id": workspace_id,
        "hr_kb": hr_kb,
        "it_kb": it_kb,
        "documents": {"hr_remote": hr_remote, "hr_leave": hr_leave, "it_vpn": it_vpn},
    }
