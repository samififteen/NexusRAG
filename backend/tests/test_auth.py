from fastapi.testclient import TestClient

from tests.conftest import DEFAULT_PASSWORD


def _bearer(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def test_register_sets_secure_session_and_creates_workspace(client):
    response = client.post(
        "/api/auth/register",
        json={"email": "New.User@Example.com", "full_name": "Grace Hopper", "password": DEFAULT_PASSWORD},
    )
    assert response.status_code == 201, response.text
    body = response.json()
    assert body["user"]["email"] == "new.user@example.com"
    assert body["user"]["full_name"] == "Grace Hopper"
    assert body["token_type"] == "bearer"
    assert body["access_token"]
    assert "password" not in body["user"] and "password_hash" not in body["user"]
    cookie = response.headers.get("set-cookie", "")
    assert "nexus_refresh=" in cookie
    assert "HttpOnly" in cookie
    assert "Path=/api/auth" in cookie

    workspaces = client.get("/api/workspaces", headers=_bearer(body["access_token"]))
    assert workspaces.status_code == 200
    assert len(workspaces.json()) == 1
    assert workspaces.json()[0]["role"] == "owner"


def test_register_rejects_duplicate_email_and_invalid_payload(client):
    payload = {"email": "ada@example.com", "full_name": "Ada", "password": DEFAULT_PASSWORD}
    assert client.post("/api/auth/register", json=payload).status_code == 201
    duplicate = client.post("/api/auth/register", json=payload)
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"]["code"] == "email_taken"

    bad_email = client.post("/api/auth/register", json={**payload, "email": "not-an-email"})
    assert bad_email.status_code == 422
    short_password = client.post("/api/auth/register", json={**payload, "email": "x@example.com", "password": "short"})
    assert short_password.status_code == 422
    assert short_password.json()["detail"]["code"] == "validation_error"


def test_login_logout_and_protected_routes(client, register_user):
    register_user(client, email="ada@example.com")
    client.post("/api/auth/logout")

    assert client.get("/api/users/me").status_code == 401
    wrong = client.post("/api/auth/login", json={"email": "ada@example.com", "password": "Wrong-Password-99"})
    assert wrong.status_code == 401
    assert wrong.json()["detail"]["code"] == "invalid_credentials"

    ok = client.post("/api/auth/login", json={"email": "ADA@example.com", "password": DEFAULT_PASSWORD})
    assert ok.status_code == 200
    token = ok.json()["access_token"]
    me = client.get("/api/users/me", headers=_bearer(token))
    assert me.status_code == 200
    assert me.json()["email"] == "ada@example.com"

    assert client.get("/api/users/me", headers=_bearer("garbage.token.value")).status_code == 401
    assert client.post("/api/auth/logout").status_code == 200
    assert client.post("/api/auth/refresh").status_code == 401


def test_refresh_token_rotation_and_reuse_detection(client, make_client, register_user):
    register_user(client, email="ada@example.com")
    old_refresh = client.cookies.get("nexus_refresh")
    assert old_refresh

    rotated = client.post("/api/auth/refresh")
    assert rotated.status_code == 200, rotated.text
    new_refresh = client.cookies.get("nexus_refresh")
    assert new_refresh and new_refresh != old_refresh
    assert rotated.json()["access_token"]

    # Reusing the rotated token fails and revokes the active session family.
    attacker = make_client()
    attacker.cookies.set("nexus_refresh", old_refresh, path="/api/auth")
    reused = attacker.post("/api/auth/refresh")
    assert reused.status_code == 401
    assert reused.json()["detail"]["code"] == "invalid_refresh"

    after_reuse = client.post("/api/auth/refresh")
    assert after_reuse.status_code == 401


def test_profile_update_and_password_change(client, register_user):
    token, _ = register_user(client, email="ada@example.com")
    headers = _bearer(token)

    updated = client.patch("/api/users/me", headers=headers, json={"full_name": "Ada Byron", "email": "ada.byron@example.com"})
    assert updated.status_code == 200, updated.text
    assert updated.json()["full_name"] == "Ada Byron"
    assert updated.json()["email"] == "ada.byron@example.com"

    wrong = client.post(
        "/api/users/me/password",
        headers=headers,
        json={"current_password": "Wrong-Password-1", "new_password": "Brand-New-Pass-99!"},
    )
    assert wrong.status_code == 400

    changed = client.post(
        "/api/users/me/password",
        headers=headers,
        json={"current_password": DEFAULT_PASSWORD, "new_password": "Brand-New-Pass-99!"},
    )
    assert changed.status_code == 200
    assert client.post("/api/auth/refresh").status_code == 401

    old_login = client.post("/api/auth/login", json={"email": "ada.byron@example.com", "password": DEFAULT_PASSWORD})
    assert old_login.status_code == 401
    new_login = client.post("/api/auth/login", json={"email": "ada.byron@example.com", "password": "Brand-New-Pass-99!"})
    assert new_login.status_code == 200


def test_email_uniqueness_on_profile_update(client, make_client, register_user):
    token_a, _ = register_user(client, email="a@example.com", full_name="Alice")
    other = make_client()
    register_user(other, email="b@example.com", full_name="Bob")
    response = client.patch("/api/users/me", headers=_bearer(token_a), json={"email": "b@example.com"})
    assert response.status_code == 409


def test_health_endpoint(client):
    response = client.get("/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["llm_configured"] is False
    assert "GROQ_API_KEY" not in str(body)
