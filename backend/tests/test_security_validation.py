import asyncio
from datetime import UTC, datetime, timedelta

import jwt
import pytest

from app.core.config import get_settings
from app.core.exceptions import LLMNotConfiguredError, ValidationError
from app.core.rate_limit import RateLimiter
from app.services.generation.providers import GroqProvider
from app.services.ingestion.storage import resolve_stored_path
from app.services.ingestion.validation import validate_upload


def test_rate_limiter_fixed_window_memory_fallback():
    limiter = RateLimiter(limit=2, window_seconds=60, redis_url=None)

    async def run():
        return [await limiter.check("1.2.3.4") for _ in range(3)]

    results = asyncio.run(run())
    assert results[0] == (True, 1)
    assert results[1] == (True, 0)
    assert results[2][0] is False and results[2][1] == 0


def test_storage_path_traversal_is_blocked():
    with pytest.raises(ValidationError):
        resolve_stored_path("../../outside.txt")
    with pytest.raises(ValidationError):
        resolve_stored_path("workspace/../../etc/passwd")
    resolved = resolve_stored_path("workspace-id/doc-id/source.txt")
    assert str(resolved).startswith(str(get_settings().storage_path.resolve()))


def test_upload_validation_rules():
    name, ext, mime = validate_upload("../../Report.PDF", 1000)
    assert name == "Report.PDF" and ext == "pdf" and mime == "application/pdf"
    with pytest.raises(Exception) as unsupported:
        validate_upload("script.sh", 100)
    assert unsupported.value.code == "unsupported_file"
    with pytest.raises(Exception) as empty:
        validate_upload("notes.txt", 0)
    assert empty.value.code == "validation_error"
    with pytest.raises(Exception):
        validate_upload("no-extension", 10)
    with pytest.raises(Exception):
        validate_upload("bad\x00name.txt", 10)


def test_expired_and_tampered_jwt_are_rejected(client, register_user):
    token, user = register_user(client)
    settings = get_settings()

    tampered = token[:-4] + "abcd"
    assert client.get("/api/users/me", headers={"Authorization": f"Bearer {tampered}"}).status_code == 401

    expired = jwt.encode(
        {
            "sub": user["id"],
            "type": "access",
            "iat": int((datetime.now(UTC) - timedelta(hours=2)).timestamp()),
            "exp": int((datetime.now(UTC) - timedelta(hours=1)).timestamp()),
            "jti": "expired",
        },
        settings.SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )
    response = client.get("/api/users/me", headers={"Authorization": f"Bearer {expired}"})
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "invalid_token"

    # A refresh token is not accepted as an access token.
    refresh = client.cookies.get("nexus_refresh")
    assert client.get("/api/users/me", headers={"Authorization": f"Bearer {refresh}"}).status_code == 401


def test_validation_errors_have_consistent_shape(client, seeded):
    response = client.post(
        "/api/knowledge-bases",
        headers=seeded["headers"],
        json={"workspace_id": seeded["workspace_id"], "name": "   "},
    )
    assert response.status_code == 422
    detail = response.json()["detail"]
    assert detail["code"] == "validation_error"
    assert isinstance(detail["message"], str) and detail["message"]
    assert detail["errors"][0]["field"] == "name"

    unauthorized = client.post("/api/knowledge-bases", json={"workspace_id": "x", "name": "x"})
    assert unauthorized.status_code == 401
    assert unauthorized.json()["detail"]["code"] == "unauthorized"


def test_groq_provider_requires_key_and_hides_credentials():
    with pytest.raises(LLMNotConfiguredError) as error:
        GroqProvider("", "https://api.groq.com/openai/v1", "test-model")
    assert "GROQ_API_KEY" in str(error.value)

    provider = GroqProvider("secret-test-key", "https://api.groq.com/openai/v1", "missing-model")
    auth_error = provider._error_from_response(401, '{"error": {"message": "Invalid API Key"}}')
    assert "rejected the API key" in auth_error.message and "GROQ_API_KEY" in auth_error.message
    assert "secret-test-key" not in auth_error.message

    model_error = provider._error_from_response(404, '{"error": {"message": "model not found"}}')
    assert "missing-model" in model_error.message
    rate_error = provider._error_from_response(429, '{"error": {"message": "rate limit"}}')
    assert "rate limit" in rate_error.message.lower()
