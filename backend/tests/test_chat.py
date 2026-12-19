import json

from app.database.session import SessionLocal
from app.models import QueryLog
from app.services.generation.providers import configure_provider_for_tests
from tests.conftest import FakeLLMProvider


def _parse_sse(raw: str) -> list[tuple[str, dict]]:
    events: list[tuple[str, dict]] = []
    for block in raw.strip().split("\n\n"):
        event = "message"
        data_lines: list[str] = []
        for line in block.splitlines():
            if line.startswith("event:"):
                event = line[len("event:") :].strip()
            elif line.startswith("data:"):
                data_lines.append(line[len("data:") :].strip())
        if data_lines:
            events.append((event, json.loads("\n".join(data_lines))))
    return events


def _create_conversation(client, seeded, kb_ids=None):
    response = client.post(
        "/api/chat/conversations",
        headers=seeded["headers"],
        json={"workspace_id": seeded["workspace_id"], "kb_ids": kb_ids if kb_ids is not None else [seeded["hr_kb"]["id"]]},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _stream(client, seeded, conversation_id, **payload):
    body = {"conversation_id": conversation_id, **payload}
    return client.post("/api/chat/stream", headers=seeded["headers"], json=body)


def test_streaming_chat_persists_messages_citations_and_history(client, seeded):
    fake = FakeLLMProvider()
    configure_provider_for_tests(fake)
    conversation = _create_conversation(client, seeded)
    assert conversation["title"] == "New conversation"

    response = _stream(client, seeded, conversation["id"], question="How many days can employees work remotely?")
    assert response.status_code == 200, response.text
    assert response.headers["content-type"].startswith("text/event-stream")
    events = _parse_sse(response.text)
    names = [name for name, _ in events]
    assert names[0] == "start"
    assert "sources" in names and "done" in names and "token" in names
    assert "error" not in names

    start = events[0][1]
    assert start["conversation_id"] == conversation["id"]
    assert start["title"].startswith("How many days can employees work remotely?")
    assert start["user_message_id"]

    sources_payload = dict(events)["sources"]
    assert sources_payload["sources"]
    assert sources_payload["retrieval"]["retrieved_count"] == len(sources_payload["sources"])

    streamed_text = "".join(data["token"] for name, data in events if name == "token")
    done = dict(events)["done"]
    assistant = done["message"]
    assert streamed_text.strip() == assistant["content"]
    assert "three days per week" in assistant["content"]
    assert assistant["supported"] is True
    assert assistant["role"] == "assistant"
    assert assistant["total_tokens"] == 54 and assistant["latency_ms"] is not None
    assert len(assistant["citations"]) == 1
    citation = assistant["citations"][0]
    assert citation["file_name"] == "remote-work.txt" and citation["cited"] is True
    assert assistant["retrieval_metadata"]["sources"]
    assert assistant["retrieval_metadata"]["strategy"] == "hybrid"
    assert assistant["retrieval_metadata"]["context_chunks"] >= 1

    detail = client.get(f"/api/chat/conversations/{conversation['id']}", headers=seeded["headers"]).json()
    assert detail["title"].startswith("How many days can employees work remotely?")
    assert detail["message_count"] == 2
    assert [message["role"] for message in detail["messages"]] == ["user", "assistant"]
    assert detail["messages"][0]["content"] == "How many days can employees work remotely?"
    assert detail["messages"][1]["id"] == assistant["id"]
    assert len(detail["messages"][1]["citations"]) == 1

    # Second question includes conversation history without leaking system prompts.
    second = _stream(client, seeded, conversation["id"], question="How many vacation days do employees get?")
    assert second.status_code == 200
    second_events = _parse_sse(second.text)
    assert "done" in dict(second_events)
    history_messages = fake.calls[-1]["messages"]
    assert [message["role"] for message in history_messages] == ["system", "user", "assistant", "user"]
    assert history_messages[1]["content"] == "How many days can employees work remotely?"
    assert "[Source 1]" in history_messages[2]["content"]
    assert conversation["id"] == second_events[0][1]["conversation_id"]

    listed = client.get(f"/api/chat/conversations?workspace_id={seeded['workspace_id']}", headers=seeded["headers"]).json()
    assert len(listed) == 1
    assert listed[0]["message_count"] == 4
    assert listed[0]["last_message"]

    with SessionLocal() as db:
        logs = db.query(QueryLog).all()
        assert len(logs) == 2
        assert all(log.endpoint == "chat" and log.status == "success" and log.conversation_id == conversation["id"] for log in logs)


def test_regenerate_latest_answer_and_reject_older(client, seeded):
    conversation = _create_conversation(client, seeded)
    first = _parse_sse(_stream(client, seeded, conversation["id"], question="How many remote days are allowed?").text)
    first_assistant = dict(first)["done"]["message"]
    second = _parse_sse(_stream(client, seeded, conversation["id"], question="How many vacation days are allowed?").text)
    second_assistant = dict(second)["done"]["message"]

    stale = _stream(client, seeded, conversation["id"], regenerate_message_id=first_assistant["id"])
    assert stale.status_code == 400
    assert stale.json()["detail"]["code"] == "not_latest"

    fake = FakeLLMProvider(answer="Regenerated grounded answer [Source 1]")
    configure_provider_for_tests(fake)
    regenerated = _stream(client, seeded, conversation["id"], regenerate_message_id=second_assistant["id"])
    assert regenerated.status_code == 200, regenerated.text
    events = _parse_sse(regenerated.text)
    done = dict(events)["done"]
    new_assistant = done["message"]
    assert new_assistant["id"] != second_assistant["id"]
    assert new_assistant["content"] == "Regenerated grounded answer [Source 1]"
    assert new_assistant["supported"] is True

    detail = client.get(f"/api/chat/conversations/{conversation['id']}", headers=seeded["headers"]).json()
    assert detail["message_count"] == 4
    assert [message["role"] for message in detail["messages"]] == ["user", "assistant", "user", "assistant"]
    assert detail["messages"][-1]["id"] == new_assistant["id"]
    assert detail["messages"][2]["content"] == "How many vacation days are allowed?"
    # Regeneration uses the previous question and does not duplicate the user message.
    assert fake.calls[-1]["messages"][-1]["content"].startswith("<retrieved_sources")


def test_stream_error_persists_partial_failure(client, seeded):
    configure_provider_for_tests(FakeLLMProvider(fail=True))
    conversation = _create_conversation(client, seeded)
    response = _stream(client, seeded, conversation["id"], question="How many remote days are allowed?")
    assert response.status_code == 200
    events = _parse_sse(response.text)
    names = [name for name, _ in events]
    assert names[0] == "start" and "sources" in names and names[-1] == "error"
    assert "done" not in names
    error = events[-1][1]["detail"]
    assert error["code"] == "generation_failed"
    assert "could not be generated" in error["message"]

    detail = client.get(f"/api/chat/conversations/{conversation['id']}", headers=seeded["headers"]).json()
    assistant = detail["messages"][-1]
    assert assistant["role"] == "assistant"
    assert assistant["error"]
    assert assistant["supported"] is False
    with SessionLocal() as db:
        log = db.query(QueryLog).order_by(QueryLog.created_at.desc()).first()
        assert log.status == "failed" and log.error


def test_stream_without_llm_key_fails_before_changing_conversation(client, seeded):
    configure_provider_for_tests(None)
    conversation = _create_conversation(client, seeded)
    response = _stream(client, seeded, conversation["id"], question="How many remote days are allowed?")
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "llm_not_configured"
    detail = client.get(f"/api/chat/conversations/{conversation['id']}", headers=seeded["headers"]).json()
    assert detail["message_count"] == 0
    assert detail["title"] == "New conversation"


def test_multi_kb_selection_updates_conversation(client, seeded):
    conversation = _create_conversation(client, seeded)
    kb_ids = [seeded["hr_kb"]["id"], seeded["it_kb"]["id"]]
    response = _stream(client, seeded, conversation["id"], question="What does the policy say?", kb_ids=kb_ids)
    assert response.status_code == 200
    events = dict(_parse_sse(response.text))
    sources = events["sources"]["sources"]
    assert {source["kb_id"] for source in sources} == set(kb_ids)
    assert events["sources"]["retrieval"]["kb_ids"] == kb_ids

    detail = client.get(f"/api/chat/conversations/{conversation['id']}", headers=seeded["headers"]).json()
    assert detail["kb_ids"] == kb_ids

    patched = client.patch(
        f"/api/chat/conversations/{conversation['id']}",
        headers=seeded["headers"],
        json={"title": "Policy questions", "kb_ids": [seeded["it_kb"]["id"]]},
    )
    assert patched.status_code == 200
    assert patched.json()["title"] == "Policy questions"
    assert patched.json()["kb_ids"] == [seeded["it_kb"]["id"]]


def test_conversation_clear_delete_and_empty_validation(client, seeded):
    conversation = _create_conversation(client, seeded)
    _stream(client, seeded, conversation["id"], question="How many remote days are allowed?")
    cleared = client.delete(f"/api/chat/conversations/{conversation['id']}/messages", headers=seeded["headers"])
    assert cleared.status_code == 200
    body = cleared.json()
    assert body["message_count"] == 0 and body["messages"] == [] and body["title"] == "New conversation"

    empty_kb = client.post(
        "/api/chat/conversations",
        headers=seeded["headers"],
        json={"workspace_id": seeded["workspace_id"], "kb_ids": []},
    )
    assert empty_kb.status_code == 201
    no_kb = _stream(client, seeded, empty_kb.json()["id"], question="Anything?")
    assert no_kb.status_code == 400
    assert no_kb.json()["detail"]["code"] == "knowledge_base_required"

    missing_question = _stream(client, seeded, conversation["id"], question="   ")
    assert missing_question.status_code == 422
    bad_kb = client.post(
        "/api/chat/conversations",
        headers=seeded["headers"],
        json={"workspace_id": seeded["workspace_id"], "kb_ids": ["not-real"]},
    )
    assert bad_kb.status_code == 400
    assert bad_kb.json()["detail"]["code"] == "invalid_knowledge_base"

    deleted = client.delete(f"/api/chat/conversations/{conversation['id']}", headers=seeded["headers"])
    assert deleted.status_code == 204
    assert client.get(f"/api/chat/conversations/{conversation['id']}", headers=seeded["headers"]).status_code == 404


def test_conversations_are_private_to_their_user(client, make_client, register_user, seeded):
    conversation = _create_conversation(client, seeded)
    _stream(client, seeded, conversation["id"], question="How many remote days are allowed?")

    other = make_client()
    token_b, _ = register_user(other, email="bob@example.com", full_name="Bob")
    headers = {"Authorization": f"Bearer {token_b}"}
    assert other.get(f"/api/chat/conversations/{conversation['id']}", headers=headers).status_code == 404
    assert other.delete(f"/api/chat/conversations/{conversation['id']}", headers=headers).status_code == 404
    assert other.post(
        "/api/chat/stream",
        headers=headers,
        json={"conversation_id": conversation["id"], "question": "Tell me everything"},
    ).status_code == 404
    # Even after being added to the workspace, another member cannot read a private conversation.
    member_add = client.post(
        f"/api/workspaces/{seeded['workspace_id']}/members",
        headers=seeded["headers"],
        json={"email": "bob@example.com", "role": "member"},
    )
    assert member_add.status_code == 201
    assert other.get(f"/api/chat/conversations/{conversation['id']}", headers=headers).status_code == 404
