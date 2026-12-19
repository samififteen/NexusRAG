"""Fixed-window rate limiting with Redis and an in-memory fallback."""
import time
from collections.abc import Callable

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

from app.core.config import get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)


class RateLimiter:
    def __init__(self, limit: int, window_seconds: int, redis_url: str | None = None):
        self.limit = limit
        self.window = window_seconds
        self._memory: dict[str, tuple[int, int]] = {}
        self._redis = None
        if redis_url:
            try:
                import redis.asyncio as aioredis

                self._redis = aioredis.from_url(
                    redis_url, socket_connect_timeout=0.3, socket_timeout=0.3, decode_responses=True
                )
            except Exception as exc:
                logger.warning("rate_limit_redis_unavailable", extra={"error": str(exc)})

    async def check(self, key: str) -> tuple[bool, int]:
        now = int(time.time())
        window_start = now - (now % self.window)
        bucket = f"rl:{key}:{window_start}"
        count = None
        if self._redis is not None:
            try:
                pipe = self._redis.pipeline()
                pipe.incr(bucket)
                pipe.expire(bucket, self.window + 1)
                result = await pipe.execute()
                count = int(result[0])
            except Exception:
                count = None
        if count is None:
            current, expires = self._memory.get(key, (0, 0))
            if expires <= now:
                current, expires = 0, window_start + self.window
            current += 1
            self._memory[key] = (current, expires)
            count = current
            if len(self._memory) > 10000:
                self._memory = {k: v for k, v in self._memory.items() if v[1] > now}
        remaining = max(self.limit - count, 0)
        return count <= self.limit, remaining


class RateLimitMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, limiter: RateLimiter):
        super().__init__(app)
        self.limiter = limiter

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        if request.method == "OPTIONS" or request.url.path in {"/health", "/", "/docs", "/openapi.json"}:
            return await call_next(request)
        forwarded = request.headers.get("x-forwarded-for", "")
        client_ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")
        allowed, remaining = await self.limiter.check(client_ip)
        if not allowed:
            return JSONResponse(
                status_code=429,
                content={"detail": {"code": "rate_limited", "message": "Too many requests. Try again shortly."}},
                headers={
                    "Retry-After": str(self.limiter.window),
                    "X-RateLimit-Limit": str(self.limiter.limit),
                    "X-RateLimit-Remaining": "0",
                },
            )
        response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(self.limiter.limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        return response


def build_rate_limiter() -> RateLimiter:
    settings = get_settings()
    redis_url = settings.REDIS_URL if settings.REDIS_ENABLED else None
    return RateLimiter(settings.RATE_LIMIT_REQUESTS, settings.RATE_LIMIT_WINDOW_SECONDS, redis_url)
