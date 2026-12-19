"""Small Redis cache helper. Cache failures never fail a request."""
import json
from typing import Any

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)
_client = None


def _get_client():
    global _client
    settings = get_settings()
    if not settings.REDIS_ENABLED:
        return None
    if _client is None:
        import redis

        _client = redis.Redis.from_url(
            settings.REDIS_URL,
            socket_connect_timeout=0.4,
            socket_timeout=0.4,
            decode_responses=True,
        )
    return _client


def cache_get_json(key: str) -> Any | None:
    client = _get_client()
    if client is None:
        return None
    try:
        raw = client.get(key)
        return json.loads(raw) if raw else None
    except Exception as exc:  # cache is best-effort
        logger.warning("cache_read_failed", extra={"cache_key": key, "error": str(exc)})
        return None


def cache_set_json(key: str, value: Any, ttl: int | None = None) -> None:
    client = _get_client()
    if client is None:
        return
    try:
        client.set(key, json.dumps(value, default=str), ex=ttl or get_settings().CACHE_TTL_SECONDS)
    except Exception as exc:
        logger.warning("cache_write_failed", extra={"cache_key": key, "error": str(exc)})


def cache_delete_prefix(prefix: str) -> None:
    client = _get_client()
    if client is None:
        return
    try:
        for key in client.scan_iter(match=f"{prefix}*", count=100):
            client.delete(key)
    except Exception as exc:
        logger.warning("cache_invalidate_failed", extra={"prefix": prefix, "error": str(exc)})
