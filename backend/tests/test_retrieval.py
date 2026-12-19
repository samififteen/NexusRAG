from dataclasses import replace

import pytest

from app.core.config import get_settings
from app.services.reranking import RerankerError, set_reranker_for_tests
from app.services.retrieval.types import RetrievedChunk


def _search(client, seeded, **overrides):
    payload = {
        "workspace_id": seeded["workspace_id"],
        "query": "remote work policy",
        "kb_ids": [seeded["hr_kb"]["id"]],
        "top_k": 5,
        **overrides,
    }
    return client.post("/api/search", headers=seeded["headers"], json=payload)


def test_hybrid_search_returns_relevant_chunks_with_scores(client, seeded):
    response = _search(client, seeded, query="How many days can employees work remotely?")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["metadata"]["strategy"] == "hybrid"
    assert body["metadata"]["rerank_applied"] is False
    assert body["results"], "expected at least one search result"
    top = body["results"][0]
    assert top["file_name"] == "remote-work.txt"
    assert "three days per week" in top["content"]
    assert top["document_id"] == seeded["documents"]["hr_remote"]["id"]
    assert top["kb_name"] == "HR Policies"
    assert top["score"] > 0
    assert top["vector_score"] is not None and top["vector_score"] >= 0.05
    assert top["keyword_score"] is None or top["keyword_score"] > 0
    assert top["highlights"]
    assert any("remote" in highlight.lower() for highlight in top["highlights"])
    assert body["metadata"]["retrieved_count"] == len(body["results"])


def test_vector_only_search_respects_similarity_threshold(client, seeded):
    response = _search(client, seeded, query="remote work policy", use_hybrid=False)
    assert response.status_code == 200
    body = response.json()
    assert body["metadata"]["strategy"] == "vector"
    assert body["results"]
    assert all(result["keyword_score"] is None for result in body["results"])
    assert all(result["vector_score"] >= 0.05 for result in body["results"])

    empty = _search(client, seeded, query="remote work policy", use_hybrid=False, similarity_threshold=0.99)
    assert empty.status_code == 200
    assert empty.json()["results"] == []
    assert empty.json()["metadata"]["filtered_count"] >= 1


def test_metadata_filtering_and_kb_isolation(client, seeded):
    it_doc = seeded["documents"]["it_vpn"]["id"]
    filtered = _search(client, seeded, query="VPN policy Okta", document_ids=[it_doc], kb_ids=[seeded["it_kb"]["id"]])
    assert filtered.status_code == 200
    results = filtered.json()["results"]
    assert results
    assert all(result["document_id"] == it_doc for result in results)
    assert all(result["kb_id"] == seeded["it_kb"]["id"] for result in results)

    # Searching only the HR knowledge base must never return IT content.
    hr_only = _search(client, seeded, query="Okta Verify VPN access")
    assert hr_only.status_code == 200
    assert all(result["kb_id"] == seeded["hr_kb"]["id"] for result in hr_only.json()["results"])

    # A document from another KB cannot be forced through document_ids.
    mismatch = _search(client, seeded, query="Okta", kb_ids=[seeded["hr_kb"]["id"]], document_ids=[it_doc])
    assert mismatch.status_code == 400
    assert mismatch.json()["detail"]["code"] == "invalid_document"


def test_search_uses_multiple_knowledge_bases_when_selected(client, seeded):
    response = _search(client, seeded, query="Okta Verify VPN", kb_ids=[seeded["hr_kb"]["id"], seeded["it_kb"]["id"]])
    assert response.status_code == 200
    kb_ids = {result["kb_id"] for result in response.json()["results"]}
    assert seeded["it_kb"]["id"] in kb_ids
    assert response.json()["metadata"]["kb_ids"] == [seeded["hr_kb"]["id"], seeded["it_kb"]["id"]]


def test_search_without_kb_ids_searches_all_workspace_kbs(client, seeded):
    response = _search(client, seeded, query="vacation days", kb_ids=[])
    assert response.status_code == 200
    assert any(result["file_name"] == "leave-policy.txt" for result in response.json()["results"])


def test_reranking_reorders_results(client, seeded):
    class ReversingReranker:
        def __init__(self):
            self.calls = 0

        def rerank(self, query, chunks, top_n=6):
            self.calls += 1
            rescored = []
            for index, chunk in enumerate(chunks):
                score = float(index)  # deliberately prefers the last fused candidate
                rescored.append(replace(chunk, rerank_score=score, score=1.0 / (1.0 + index)))
            rescored.sort(key=lambda item: item.rerank_score or 0.0, reverse=True)
            return rescored[:top_n]

    reranker = ReversingReranker()
    set_reranker_for_tests(reranker)
    base = _search(client, seeded, query="remote work policy", rerank=False).json()["results"]
    response = _search(client, seeded, query="remote work policy", rerank=True)
    assert response.status_code == 200
    body = response.json()
    assert reranker.calls == 1
    assert body["metadata"]["rerank_requested"] is True
    assert body["metadata"]["rerank_applied"] is True
    assert body["metadata"]["rerank_model"] == get_settings().RERANK_MODEL
    assert [item["chunk_id"] for item in body["results"]] == [item["chunk_id"] for item in reversed(base)]
    assert all(item["rerank_score"] is not None for item in body["results"])
    assert body["results"][0]["score"] == 0.5


def test_reranker_failure_falls_back_with_warning(client, seeded):
    class BrokenReranker:
        def rerank(self, query, chunks, top_n=6):
            raise RerankerError("model unavailable in test")

    set_reranker_for_tests(BrokenReranker())
    response = _search(client, seeded, query="remote work policy", rerank=True)
    assert response.status_code == 200
    body = response.json()
    assert body["metadata"]["rerank_applied"] is False
    assert body["metadata"]["warnings"] and "model unavailable" in body["metadata"]["warnings"][0]
    assert body["results"]


def test_search_validation_errors(client, seeded):
    bad_kb = _search(client, seeded, kb_ids=["not-a-real-kb"])
    assert bad_kb.status_code == 400
    assert bad_kb.json()["detail"]["code"] == "invalid_knowledge_base"
    blank = _search(client, seeded, query="   ")
    assert blank.status_code == 422
    too_many = _search(client, seeded, top_k=100)
    assert too_many.status_code == 422


def test_retrieved_chunk_is_plain_data_type():
    chunk = RetrievedChunk(
        chunk_id="c1", document_id="d1", kb_id="k1", file_name="a.txt", content="text", chunk_index=0
    )
    assert chunk.score == 0.0 and chunk.page_number is None
