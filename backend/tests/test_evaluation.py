from app.services.generation.providers import configure_provider_for_tests
from tests.conftest import FakeLLMProvider


def _create_dataset(client, seeded, name="Policy QA"):
    response = client.post(
        "/api/evaluation/datasets",
        headers=seeded["headers"],
        json={"workspace_id": seeded["workspace_id"], "name": name, "description": "Regression checks"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _add_case(client, seeded, dataset_id, question, expected_answer, keywords, document_ids=None):
    response = client.post(
        f"/api/evaluation/datasets/{dataset_id}/cases",
        headers=seeded["headers"],
        json={
            "question": question,
            "expected_answer": expected_answer,
            "expected_keywords": keywords,
            "document_ids": document_ids or [],
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


def _two_case_dataset(client, seeded):
    dataset = _create_dataset(client, seeded)
    _add_case(
        client,
        seeded,
        dataset["id"],
        "How many days can employees work remotely?",
        "Employees may work remotely three days per week.",
        ["three days", "remote"],
        [seeded["documents"]["hr_remote"]["id"]],
    )
    _add_case(
        client,
        seeded,
        dataset["id"],
        "How many vacation days do full-time employees receive?",
        "Full-time employees receive twenty vacation days each year.",
        ["twenty vacation days"],
        [seeded["documents"]["hr_leave"]["id"]],
    )
    return dataset


def _run(client, seeded, dataset_id, **overrides):
    payload = {
        "workspace_id": seeded["workspace_id"],
        "dataset_id": dataset_id,
        "kb_ids": [seeded["hr_kb"]["id"]],
        "llm_judge": True,
        **overrides,
    }
    return client.post("/api/evaluation/runs", headers=seeded["headers"], json=payload)


def test_dataset_and_case_management(client, seeded):
    dataset = _create_dataset(client, seeded)
    assert dataset["case_count"] == 0 and dataset["cases"] == []
    case = _add_case(
        client,
        seeded,
        dataset["id"],
        "How many remote days?",
        "Three days per week.",
        ["three", "Three", " per week "],
    )
    assert case["expected_keywords"] == ["three", "per week"]
    assert case["document_ids"] == []

    updated_case = client.patch(
        f"/api/evaluation/cases/{case['id']}",
        headers=seeded["headers"],
        json={"expected_answer": "Employees may work remotely three days per week.", "expected_keywords": ["three days"]},
    )
    assert updated_case.status_code == 200
    assert updated_case.json()["expected_keywords"] == ["three days"]

    updated = client.patch(
        f"/api/evaluation/datasets/{dataset['id']}",
        headers=seeded["headers"],
        json={"name": "Remote Work QA", "description": "Updated"},
    )
    assert updated.status_code == 200 and updated.json()["case_count"] == 1
    detail = client.get(f"/api/evaluation/datasets/{dataset['id']}", headers=seeded["headers"]).json()
    assert detail["cases"][0]["id"] == case["id"]

    deleted_case = client.delete(f"/api/evaluation/cases/{case['id']}", headers=seeded["headers"])
    assert deleted_case.status_code == 204
    assert client.get(f"/api/evaluation/datasets/{dataset['id']}", headers=seeded["headers"]).json()["case_count"] == 0

    empty_run = _run(client, seeded, dataset["id"])
    assert empty_run.status_code == 400
    assert empty_run.json()["detail"]["code"] == "empty_dataset"

    assert client.delete(f"/api/evaluation/datasets/{dataset['id']}", headers=seeded["headers"]).status_code == 204
    assert client.get(f"/api/evaluation/datasets/{dataset['id']}", headers=seeded["headers"]).status_code == 404


def test_evaluation_run_separates_measured_and_judge_metrics(client, seeded):
    dataset = _two_case_dataset(client, seeded)
    response = _run(client, seeded, dataset["id"])
    assert response.status_code == 202, response.text
    run_id = response.json()["id"]

    detail = client.get(f"/api/evaluation/runs/{run_id}", headers=seeded["headers"])
    assert detail.status_code == 200, detail.text
    run = detail.json()
    assert run["status"] == "completed", run
    assert run["case_count"] == 2 and run["completed_cases"] == 2
    assert run["dataset_name"] == "Policy QA"
    assert run["completed_at"] and run["started_at"]

    measured = run["measured_metrics"]
    # Each case restricts retrieval to its own source document, so every retrieved chunk is relevant.
    assert measured["context_precision"] == 1.0
    assert measured["context_recall"] == 1.0
    assert measured["retrieval_hit_rate"] == 1.0
    assert measured["lexical_answer_overlap"] > 0
    assert measured["retrieval_latency_ms"] is not None
    assert measured["response_latency_ms"] is not None
    assert measured["cases_with_errors"] == 0
    assert measured["total_tokens"] > 0

    judge = run["judge_metrics"]
    assert judge["faithfulness"] == 0.8
    assert judge["answer_relevance"] == 0.9
    assert judge["judge_scored_cases"] == 2
    assert judge["judge_failed_cases"] == 0
    assert "context_precision" not in judge and "faithfulness" not in measured

    results = run["results"]
    assert len(results) == 2
    for result in results:
        assert result["generated_answer"] and "[Source 1]" in result["generated_answer"]
        assert result["citations"] and result["contexts"]
        assert result["measured_metrics"]["retrieval_hit_rate"] == 1.0
        assert result["judge_metrics"]["faithfulness"] == 0.8
        assert result["judge_metrics"]["reasoning"] == "Mostly supported."
        assert result["judge_error"] is None
        assert result["error"] is None
        assert result["prompt_tokens"] == 42 and result["completion_tokens"] == 12

    listed = client.get(f"/api/evaluation/runs?workspace_id={seeded['workspace_id']}", headers=seeded["headers"]).json()
    assert len(listed) == 1 and listed[0]["id"] == run_id


def test_judge_failure_is_reported_without_faking_scores(client, seeded):
    dataset = _two_case_dataset(client, seeded)
    configure_provider_for_tests(FakeLLMProvider(judge_raw="I think it is good, maybe 9/10"))
    run_id = _run(client, seeded, dataset["id"], llm_judge=True).json()["id"]
    run = client.get(f"/api/evaluation/runs/{run_id}", headers=seeded["headers"]).json()
    assert run["status"] == "completed"
    assert run["measured_metrics"]["retrieval_hit_rate"] == 1.0  # measured metrics still exist
    assert run["judge_metrics"]["faithfulness"] is None
    assert run["judge_metrics"]["answer_relevance"] is None
    assert run["judge_metrics"]["judge_scored_cases"] == 0
    assert run["judge_metrics"]["judge_failed_cases"] == 2
    assert all(result["judge_metrics"] is None for result in run["results"])
    assert all("Judge response" in (result["judge_error"] or "") for result in run["results"])


def test_llm_judge_can_be_disabled(client, seeded):
    dataset = _two_case_dataset(client, seeded)
    fake = FakeLLMProvider()
    configure_provider_for_tests(fake)
    run_id = _run(client, seeded, dataset["id"], llm_judge=False).json()["id"]
    run = client.get(f"/api/evaluation/runs/{run_id}", headers=seeded["headers"]).json()
    assert run["config"]["llm_judge"] is False
    assert run["judge_metrics"]["judge_scored_cases"] == 0
    assert run["judge_metrics"]["judge_failed_cases"] == 0
    # Only generation calls (2), no judge calls.
    assert len(fake.calls) == 2 and all("evaluation judge" not in call["messages"][0]["content"].lower() for call in fake.calls)


def test_evaluation_run_requires_configured_llm(client, seeded):
    dataset = _two_case_dataset(client, seeded)
    configure_provider_for_tests(None)
    response = _run(client, seeded, dataset["id"])
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "llm_not_configured"
    assert client.get(f"/api/evaluation/runs?workspace_id={seeded['workspace_id']}", headers=seeded["headers"]).json() == []


def test_export_run_csv(client, seeded):
    dataset = _two_case_dataset(client, seeded)
    run_id = _run(client, seeded, dataset["id"]).json()["id"]
    exported = client.get(f"/api/evaluation/runs/{run_id}/export", headers=seeded["headers"])
    assert exported.status_code == 200
    assert exported.headers["content-type"].startswith("text/csv")
    assert "attachment" in exported.headers["content-disposition"]
    lines = [line for line in exported.text.strip().splitlines() if line]
    assert len(lines) == 3
    header = lines[0]
    assert "context_precision_measured" in header and "faithfulness_judge" in header
    assert "generate JSON" not in exported.text
    assert "How many days can employees work remotely?" in exported.text
    assert "0.8" in exported.text and "0.9" in exported.text

    bad_format = client.get(f"/api/evaluation/runs/{run_id}/export?format=xlsx", headers=seeded["headers"])
    assert bad_format.status_code == 422
    assert client.delete(f"/api/evaluation/runs/{run_id}", headers=seeded["headers"]).status_code == 204
    assert client.get(f"/api/evaluation/runs/{run_id}", headers=seeded["headers"]).status_code == 404


def test_evaluation_resources_are_isolated_and_validated(client, make_client, register_user, seeded, create_kb, upload_file):
    dataset = _two_case_dataset(client, seeded)
    other = make_client()
    token_b, _ = register_user(other, email="eve@example.com", full_name="Eve")
    headers_b = {"Authorization": f"Bearer {token_b}"}
    assert other.get(f"/api/evaluation/datasets/{dataset['id']}", headers=headers_b).status_code == 404
    assert other.post(
        f"/api/evaluation/datasets/{dataset['id']}/cases",
        headers=headers_b,
        json={"question": "Q", "expected_answer": "A"},
    ).status_code == 404

    # A case cannot reference another workspace's document.
    other_ws = other.get("/api/workspaces", headers=headers_b).json()[0]["id"]
    other_kb = create_kb(token_b, other_ws, name="Eve KB")
    other_doc = upload_file(token_b, other_kb["id"], "secret.txt", "Eve's private document content.").json()["documents"][0]
    invalid_case = client.post(
        f"/api/evaluation/datasets/{dataset['id']}/cases",
        headers=seeded["headers"],
        json={"question": "What is secret?", "expected_answer": "Eve's content", "document_ids": [other_doc["id"]]},
    )
    assert invalid_case.status_code == 400
    assert invalid_case.json()["detail"]["code"] == "invalid_document"

    # Running against another workspace's dataset or KB is rejected.
    assert _run(client, seeded, dataset["id"], kb_ids=[other_kb["id"]]).status_code == 400
    assert other.post(
        "/api/evaluation/runs",
        headers=headers_b,
        json={"workspace_id": other_ws, "dataset_id": dataset["id"], "kb_ids": [other_kb["id"]]},
    ).status_code == 404
