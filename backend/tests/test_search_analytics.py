from datetime import date, timedelta

from app.services.generation.providers import configure_provider_for_tests


def _headers(seeded):
    return seeded["headers"]


def _chat(client, seeded, kb_ids, question):
    return client.post(
        "/api/chat/query",
        headers=_headers(seeded),
        json={"workspace_id": seeded["workspace_id"], "kb_ids": kb_ids, "question": question},
    )


def _search(client, seeded, query, kb_ids=None):
    return client.post(
        "/api/search",
        headers=_headers(seeded),
        json={"workspace_id": seeded["workspace_id"], "kb_ids": kb_ids or [], "query": query},
    )


def test_overview_empty_state_for_new_workspace(client, register_user):
    token, _ = register_user(client)
    headers = {"Authorization": f"Bearer {token}"}
    workspace_id = client.get("/api/workspaces", headers=headers).json()[0]["id"]
    response = client.get(f"/api/analytics/overview?workspace_id={workspace_id}&days=7", headers=headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["totals"] == {
        "knowledge_bases": 0,
        "documents": 0,
        "processed_documents": 0,
        "failed_documents": 0,
        "pending_documents": 0,
        "questions_asked": 0,
        "search_queries": 0,
        "avg_retrieval_latency_ms": None,
        "avg_response_latency_ms": None,
    }
    assert len(body["document_activity"]) == 7
    assert all(point["uploaded"] == 0 and point["queries"] == 0 for point in body["document_activity"])
    assert body["recent_knowledge_bases"] == []
    assert body["recent_documents"] == []
    assert body["recent_activity"] == []

    empty_search = client.post(
        "/api/search", headers=headers, json={"workspace_id": workspace_id, "query": "anything", "kb_ids": []}
    )
    assert empty_search.status_code == 200
    assert empty_search.json()["results"] == []
    assert empty_search.json()["metadata"]["retrieved_count"] == 0


def test_overview_reflects_real_activity(client, seeded):
    hr, it = seeded["hr_kb"]["id"], seeded["it_kb"]["id"]
    assert _chat(client, seeded, [hr], "How many days can employees work remotely?").status_code == 200
    assert _chat(client, seeded, [hr, it], "How many vacation days and how do I use the VPN?").status_code == 200
    assert _search(client, seeded, "remote work policy", kb_ids=[hr]).status_code == 200

    # A failed request is recorded too (LLM not configured), then restore the fake provider.
    configure_provider_for_tests(None)
    assert _chat(client, seeded, [hr], "How many remote days?").status_code == 503
    from tests.conftest import FakeLLMProvider

    configure_provider_for_tests(FakeLLMProvider())

    response = client.get(f"/api/analytics/overview?workspace_id={seeded['workspace_id']}&days=7", headers=_headers(seeded))
    assert response.status_code == 200, response.text
    body = response.json()
    totals = body["totals"]
    assert totals["knowledge_bases"] == 2
    assert totals["documents"] == 3
    assert totals["processed_documents"] == 3
    assert totals["failed_documents"] == 0
    assert totals["pending_documents"] == 0
    assert totals["questions_asked"] == 3
    assert totals["search_queries"] == 1
    assert totals["avg_retrieval_latency_ms"] is not None and totals["avg_retrieval_latency_ms"] >= 0
    assert totals["avg_response_latency_ms"] is not None and totals["avg_response_latency_ms"] >= 0

    assert len(body["document_activity"]) == 7
    today = body["document_activity"][-1]
    assert today["uploaded"] == 3 and today["processed"] == 3
    assert today["queries"] == 3 and today["searches"] == 1 and today["failures"] == 1

    assert len(body["recent_knowledge_bases"]) == 2
    assert {kb["name"] for kb in body["recent_knowledge_bases"]} == {"HR Policies", "IT Handbook"}
    assert len(body["recent_documents"]) == 3
    assert all(doc["kb_name"] for doc in body["recent_documents"])
    activity_types = {item["type"] for item in body["recent_activity"]}
    assert {"knowledge_base", "document", "query"} <= activity_types
    assert len(body["recent_activity"]) >= 6
    assert body["period_days"] == 7


def test_analytics_usage_tokens_models_failures_and_top_kbs(client, seeded):
    hr, it = seeded["hr_kb"]["id"], seeded["it_kb"]["id"]
    assert _chat(client, seeded, [hr], "How many days can employees work remotely?").status_code == 200
    assert _chat(client, seeded, [hr, it], "How many vacation days and how do I use the VPN?").status_code == 200
    assert _search(client, seeded, "remote work policy", kb_ids=[hr]).status_code == 200
    configure_provider_for_tests(None)
    assert _chat(client, seeded, [hr], "How many remote days?").status_code == 503

    today = date.today()
    response = client.get(
        f"/api/analytics?workspace_id={seeded['workspace_id']}&start_date={(today - timedelta(days=1)).isoformat()}&end_date={today.isoformat()}",
        headers=_headers(seeded),
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["start_date"] == (today - timedelta(days=1)).isoformat()
    assert len(body["daily"]) == 2
    assert body["daily"][-1]["queries"] == 3
    assert body["daily"][-1]["searches"] == 1
    assert body["daily"][-1]["failures"] == 1
    assert body["failed_requests"] == 1
    assert sum(point["failures"] for point in body["failed_by_day"]) == 1

    assert body["tokens"][-1]["prompt_tokens"] == 84
    assert body["tokens"][-1]["completion_tokens"] == 24
    assert body["tokens"][-1]["total_tokens"] == 108
    assert body["totals"]["questions_asked"] == 3
    assert body["totals"]["search_queries"] == 1
    assert body["totals"]["documents"] == 3  # documents uploaded in range
    assert body["totals"]["processed_documents"] == 3
    assert body["ingestion_by_status"]["completed"] == 3
    assert body["model_usage"] == [{"model": "fake-groq-model", "requests": 2, "total_tokens": 108}]
    assert body["latency"][-1]["retrieval_latency_ms"] is not None
    assert body["latency"][-1]["response_latency_ms"] is not None

    top = {item["name"]: item["queries"] for item in body["top_knowledge_bases"]}
    # Three chat/API questions plus one semantic search touched HR Policies.
    assert top["HR Policies"] == 4
    assert top["IT Handbook"] == 1
    assert body["top_knowledge_bases"][0]["name"] == "HR Policies"


def test_analytics_date_range_filtering_and_empty_period(client, seeded):
    hr = seeded["hr_kb"]["id"]
    assert _chat(client, seeded, [hr], "How many days can employees work remotely?").status_code == 200

    old = client.get(
        f"/api/analytics?workspace_id={seeded['workspace_id']}&start_date=2020-01-01&end_date=2020-01-03",
        headers=_headers(seeded),
    )
    assert old.status_code == 200
    body = old.json()
    assert len(body["daily"]) == 3
    assert body["totals"]["questions_asked"] == 0
    assert body["totals"]["documents"] == 0
    assert body["totals"]["avg_response_latency_ms"] is None
    assert body["model_usage"] == []
    assert body["tokens"][0]["total_tokens"] == 0
    assert body["failed_requests"] == 0

    bad = client.get(
        f"/api/analytics?workspace_id={seeded['workspace_id']}&start_date=2026-01-10&end_date=2026-01-01",
        headers=_headers(seeded),
    )
    assert bad.status_code == 400
    assert bad.json()["detail"]["code"] == "invalid_date_range"
    too_large = client.get(
        f"/api/analytics?workspace_id={seeded['workspace_id']}&start_date=2020-01-01&end_date=2026-01-01",
        headers=_headers(seeded),
    )
    assert too_large.status_code == 400

    bad_days = client.get(f"/api/analytics/overview?workspace_id={seeded['workspace_id']}&days=0", headers=_headers(seeded))
    assert bad_days.status_code == 422


def test_search_logs_query_and_handles_special_characters(client, seeded):
    response = _search(client, seeded, "'; DROP TABLE documents; -- remote work")
    assert response.status_code == 200
    assert client.get(f"/api/documents?kb_id={seeded['hr_kb']['id']}", headers=_headers(seeded)).status_code == 200
    overview = client.get(f"/api/analytics/overview?workspace_id={seeded['workspace_id']}", headers=_headers(seeded)).json()
    assert overview["totals"]["search_queries"] == 1
    assert overview["totals"]["documents"] == 3
