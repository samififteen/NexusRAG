def _headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_workspace_crud_and_isolation(client, make_client, register_user, create_kb, upload_file):
    token_a, _ = register_user(client, email="a@example.com", full_name="Alice")
    workspace_id = client.get("/api/workspaces", headers=_headers(token_a)).json()[0]["id"]
    kb = create_kb(token_a, workspace_id)
    upload = upload_file(token_a, kb["id"], "secret.txt", "Top secret roadmap for project Orion.")
    assert upload.status_code == 201

    created = client.post(
        "/api/workspaces",
        headers=_headers(token_a),
        json={"name": "Research Lab", "description": "Team workspace"},
    )
    assert created.status_code == 201
    new_ws = created.json()
    assert new_ws["role"] == "owner"

    renamed = client.patch(
        f"/api/workspaces/{new_ws['id']}",
        headers=_headers(token_a),
        json={"name": "Applied Research", "description": "Updated"},
    )
    assert renamed.status_code == 200
    assert renamed.json()["name"] == "Applied Research"

    other = make_client()
    token_b, _ = register_user(other, email="b@example.com", full_name="Bob")
    assert other.get("/api/workspaces", headers=_headers(token_b)).json()[0]["id"] != workspace_id

    # Bob cannot read or modify Alice's resources.
    assert other.get(f"/api/workspaces/{workspace_id}", headers=_headers(token_b)).status_code == 404
    assert other.patch(f"/api/workspaces/{workspace_id}", headers=_headers(token_b), json={"name": "Hacked"}).status_code == 404
    assert other.delete(f"/api/workspaces/{workspace_id}", headers=_headers(token_b)).status_code == 404
    assert other.get(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token_b)).status_code == 404
    assert other.get(f"/api/knowledge-bases?workspace_id={workspace_id}", headers=_headers(token_b)).status_code == 404
    assert other.get(f"/api/documents?workspace_id={workspace_id}", headers=_headers(token_b)).status_code == 404
    assert other.get(f"/api/documents/{upload.json()['documents'][0]['id']}", headers=_headers(token_b)).status_code == 404
    assert other.get(f"/api/documents/{upload.json()['documents'][0]['id']}/file", headers=_headers(token_b)).status_code == 404
    assert other.post(f"/api/documents/upload?kb_id={kb['id']}", headers=_headers(token_b), files=[("files", ("x.txt", b"x", "text/plain"))]).status_code == 404
    assert other.get(f"/api/analytics/overview?workspace_id={workspace_id}", headers=_headers(token_b)).status_code == 404
    assert other.get(f"/api/chat/conversations?workspace_id={workspace_id}", headers=_headers(token_b)).status_code == 404
    assert other.post(
        "/api/search", headers=_headers(token_b), json={"workspace_id": workspace_id, "query": "secret"}
    ).status_code == 404
    assert other.post(
        "/api/chat/query",
        headers=_headers(token_b),
        json={"workspace_id": workspace_id, "kb_ids": [kb["id"]], "question": "Tell me the secret"},
    ).status_code == 404


def test_workspace_membership_permissions_and_kb_isolation(client, make_client, register_user, create_kb):
    token_a, _ = register_user(client, email="owner@example.com", full_name="Owner")
    other = make_client()
    token_b, _ = register_user(other, email="member@example.com", full_name="Member")
    ws_id = client.get("/api/workspaces", headers=_headers(token_a)).json()[0]["id"]
    kb = create_kb(token_a, ws_id, name="Shared KB")

    invite = client.post(
        f"/api/workspaces/{ws_id}/members",
        headers=_headers(token_a),
        json={"email": "member@example.com", "role": "member"},
    )
    assert invite.status_code == 201, invite.text
    member_id = invite.json()["id"]
    duplicate = client.post(
        f"/api/workspaces/{ws_id}/members",
        headers=_headers(token_a),
        json={"email": "member@example.com", "role": "member"},
    )
    assert duplicate.status_code == 409

    # Member sees the workspace and can read/upload, but cannot manage workspace or delete the KB.
    workspaces = other.get("/api/workspaces", headers=_headers(token_b)).json()
    assert any(item["id"] == ws_id and item["role"] == "member" for item in workspaces)
    assert other.get(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token_b)).status_code == 200
    upload = other.post(
        f"/api/documents/upload?kb_id={kb['id']}",
        headers=_headers(token_b),
        files=[("files", ("member.txt", b"Member contribution about onboarding.", "text/plain"))],
    )
    assert upload.status_code == 201
    uploaded_id = upload.json()["documents"][0]["id"]
    # Background ingestion runs after the response is built.
    processed = other.get(f"/api/documents/{uploaded_id}", headers=_headers(token_b))
    assert processed.json()["status"] == "completed"
    assert other.patch(f"/api/workspaces/{ws_id}", headers=_headers(token_b), json={"name": "Nope"}).status_code == 403
    assert other.delete(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token_b)).status_code == 403
    assert other.delete(f"/api/workspaces/{ws_id}", headers=_headers(token_b)).status_code == 403
    assert other.post(
        f"/api/workspaces/{ws_id}/members", headers=_headers(token_b), json={"email": "x@example.com"}
    ).status_code == 403

    # A member's private workspace stays isolated from the owner.
    other_ws = [item for item in workspaces if item["id"] != ws_id][0]
    assert client.get(f"/api/knowledge-bases?workspace_id={other_ws['id']}", headers=_headers(token_a)).status_code == 404

    removed = client.delete(f"/api/workspaces/{ws_id}/members/{member_id}", headers=_headers(token_a))
    assert removed.status_code == 204
    assert other.get(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token_b)).status_code == 404


def test_owner_can_delete_workspace_and_resources_are_cleaned(client, register_user, create_kb, upload_file):
    token, _ = register_user(client)
    ws_id = client.get("/api/workspaces", headers=_headers(token)).json()[0]["id"]
    kb = create_kb(token, ws_id)
    assert upload_file(token, kb["id"], "a.txt", "Content to delete.").status_code == 201

    response = client.delete(f"/api/workspaces/{ws_id}", headers=_headers(token))
    assert response.status_code == 204
    assert client.get(f"/api/knowledge-bases/{kb['id']}", headers=_headers(token)).status_code == 404
    workspaces = client.get("/api/workspaces", headers=_headers(token)).json()
    assert all(item["id"] != ws_id for item in workspaces)
