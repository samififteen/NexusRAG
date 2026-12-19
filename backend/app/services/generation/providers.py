"""LLM provider abstraction and Groq implementation (OpenAI-compatible API)."""
import json
import time
from abc import ABC, abstractmethod
from collections.abc import Iterator
from dataclasses import dataclass
from functools import lru_cache

import httpx

from app.core.config import Settings, get_settings
from app.core.exceptions import LLMNotConfiguredError, LLMProviderError
from app.core.logging import get_logger
from app.utils.tokens import estimate_tokens

logger = get_logger(__name__)

RETRYABLE_STATUS = {408, 409, 429, 500, 502, 503, 504}


@dataclass
class TokenUsage:
    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0


@dataclass
class LLMResult:
    content: str
    model: str
    usage: TokenUsage
    finish_reason: str | None = None


@dataclass
class StreamEvent:
    delta: str = ""
    usage: TokenUsage | None = None
    model: str | None = None
    finish_reason: str | None = None


class BaseLLMProvider(ABC):
    model_name: str

    @abstractmethod
    def generate(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
    ) -> LLMResult:
        ...

    @abstractmethod
    def stream(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
    ) -> Iterator[StreamEvent]:
        ...


class GroqProvider(BaseLLMProvider):
    def __init__(
        self,
        api_key: str,
        base_url: str,
        model: str,
        timeout: float = 45.0,
        max_retries: int = 2,
    ):
        if not api_key:
            raise LLMNotConfiguredError(
                "The language model is not configured. Add GROQ_API_KEY to the backend environment."
            )
        self.api_key = api_key
        self.base_url = base_url.rstrip("/")
        self.model_name = model
        self.timeout = timeout
        self.max_retries = max(0, max_retries)

    @property
    def _endpoint(self) -> str:
        return f"{self.base_url}/chat/completions"

    @property
    def _headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"}

    def _payload(
        self,
        messages: list[dict[str, str]],
        temperature: float | None,
        max_tokens: int | None,
        model: str | None,
        stream: bool,
        include_usage: bool = False,
    ) -> dict:
        settings = get_settings()
        payload: dict = {
            "model": model or self.model_name,
            "messages": messages,
            "temperature": settings.LLM_TEMPERATURE if temperature is None else float(temperature),
            "max_tokens": max_tokens or settings.LLM_MAX_TOKENS,
            "stream": stream,
        }
        if stream and include_usage:
            payload["stream_options"] = {"include_usage": True}
        return payload

    def _error_from_response(self, status_code: int, body: str) -> LLMProviderError:
        message = body.strip()
        try:
            parsed = json.loads(body)
            error = parsed.get("error")
            if isinstance(error, dict):
                message = error.get("message") or message
            elif isinstance(error, str):
                message = error
        except (ValueError, AttributeError):
            pass
        message = message[:400]
        if status_code in {401, 403}:
            return LLMProviderError(
                "The LLM provider rejected the API key. Check that GROQ_API_KEY is valid and active. "
                f"Provider response: {message}"
            )
        if status_code == 404:
            return LLMProviderError(
                f"The configured model '{self.model_name}' is not available from the provider. {message}"
            )
        if status_code == 429:
            return LLMProviderError(f"The LLM provider rate limit was reached. Try again shortly. {message}")
        return LLMProviderError(f"LLM provider returned HTTP {status_code}. {message}")

    @staticmethod
    def _retry_delay(attempt: int, response: httpx.Response | None = None) -> float:
        if response is not None:
            retry_after = response.headers.get("retry-after")
            if retry_after:
                try:
                    return min(float(retry_after), 15.0)
                except ValueError:
                    pass
        return min(1.5 * (2 ** attempt), 8.0)

    def _usage_from(self, payload: dict, messages: list[dict[str, str]], completion: str) -> TokenUsage:
        raw = payload.get("usage") or {}
        if raw:
            prompt = int(raw.get("prompt_tokens") or 0)
            completion_tokens = int(raw.get("completion_tokens") or 0)
            total = int(raw.get("total_tokens") or prompt + completion_tokens)
            return TokenUsage(prompt_tokens=prompt, completion_tokens=completion_tokens, total_tokens=total)
        prompt = sum(estimate_tokens(m.get("content", "")) for m in messages)
        completion_tokens = estimate_tokens(completion)
        return TokenUsage(prompt, completion_tokens, prompt + completion_tokens)

    def generate(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
    ) -> LLMResult:
        payload = self._payload(messages, temperature, max_tokens, model, stream=False)
        last_error: LLMProviderError | None = None
        for attempt in range(self.max_retries + 1):
            try:
                response = httpx.post(
                    self._endpoint,
                    headers=self._headers,
                    json=payload,
                    timeout=httpx.Timeout(self.timeout, connect=10.0),
                )
            except httpx.TimeoutException:
                last_error = LLMProviderError(
                    f"The LLM provider did not respond within {self.timeout:.0f} seconds."
                )
                if attempt < self.max_retries:
                    time.sleep(self._retry_delay(attempt))
                    continue
                raise last_error from None
            except httpx.HTTPError as exc:
                last_error = LLMProviderError(f"Could not reach the LLM provider: {exc}")
                if attempt < self.max_retries:
                    time.sleep(self._retry_delay(attempt))
                    continue
                raise last_error from exc

            if response.status_code == 200:
                try:
                    data = response.json()
                    choice = (data.get("choices") or [{}])[0]
                    content = (choice.get("message") or {}).get("content") or ""
                except (ValueError, IndexError, AttributeError) as exc:
                    raise LLMProviderError(f"The LLM provider returned an unreadable response: {exc}") from exc
                if not content.strip():
                    raise LLMProviderError("The LLM provider returned an empty answer.")
                usage = self._usage_from(data, messages, content)
                return LLMResult(
                    content=content,
                    model=data.get("model") or payload["model"],
                    usage=usage,
                    finish_reason=choice.get("finish_reason"),
                )

            error = self._error_from_response(response.status_code, response.text)
            if response.status_code in RETRYABLE_STATUS and attempt < self.max_retries:
                last_error = error
                time.sleep(self._retry_delay(attempt, response))
                continue
            raise error
        raise last_error or LLMProviderError("The LLM request failed.")

    def stream(
        self,
        messages: list[dict[str, str]],
        *,
        temperature: float | None = None,
        max_tokens: int | None = None,
        model: str | None = None,
    ) -> Iterator[StreamEvent]:
        include_usage = True
        attempt = 0
        while attempt <= self.max_retries:
            payload = self._payload(messages, temperature, max_tokens, model, stream=True, include_usage=include_usage)
            emitted = False
            accumulated: list[str] = []
            final_usage: TokenUsage | None = None
            final_model: str | None = model or self.model_name
            try:
                with httpx.Client(timeout=httpx.Timeout(self.timeout, connect=10.0)) as client:
                    with client.stream("POST", self._endpoint, headers=self._headers, json=payload) as response:
                        if response.status_code != 200:
                            body = response.read().decode("utf-8", errors="replace")
                            if response.status_code == 400 and include_usage and "stream_options" in body.lower():
                                include_usage = False
                                continue
                            error = self._error_from_response(response.status_code, body)
                            if response.status_code in RETRYABLE_STATUS and attempt < self.max_retries:
                                time.sleep(self._retry_delay(attempt, response))
                                attempt += 1
                                continue
                            raise error

                        for line in response.iter_lines():
                            if not line:
                                continue
                            if line.startswith("data:"):
                                line = line[5:].strip()
                            if not line or line == "[DONE]":
                                continue
                            try:
                                chunk = json.loads(line)
                            except ValueError:
                                continue
                            if chunk.get("model"):
                                final_model = chunk["model"]
                            raw_usage = chunk.get("usage")
                            if raw_usage:
                                prompt = int(raw_usage.get("prompt_tokens") or 0)
                                completion = int(raw_usage.get("completion_tokens") or 0)
                                total = int(raw_usage.get("total_tokens") or prompt + completion)
                                final_usage = TokenUsage(prompt, completion, total)
                            for choice in chunk.get("choices") or []:
                                delta = (choice.get("delta") or {}).get("content") or ""
                                if delta:
                                    emitted = True
                                    accumulated.append(delta)
                                    yield StreamEvent(delta=delta, model=final_model)
                                if choice.get("finish_reason"):
                                    yield StreamEvent(finish_reason=choice["finish_reason"], model=final_model)
                if not emitted:
                    raise LLMProviderError("The LLM provider returned an empty stream.")
                if final_usage is None:
                    completion_text = "".join(accumulated)
                    prompt = sum(estimate_tokens(m.get("content", "")) for m in messages)
                    completion_tokens = estimate_tokens(completion_text)
                    final_usage = TokenUsage(prompt, completion_tokens, prompt + completion_tokens)
                yield StreamEvent(usage=final_usage, model=final_model)
                return
            except (LLMProviderError, LLMNotConfiguredError):
                raise
            except httpx.TimeoutException as exc:
                if not emitted and attempt < self.max_retries:
                    time.sleep(self._retry_delay(attempt))
                    attempt += 1
                    continue
                raise LLMProviderError(
                    f"The LLM provider stopped responding after {self.timeout:.0f} seconds."
                ) from exc
            except httpx.HTTPError as exc:
                if not emitted and attempt < self.max_retries:
                    time.sleep(self._retry_delay(attempt))
                    attempt += 1
                    continue
                raise LLMProviderError(f"The LLM stream was interrupted: {exc}") from exc


@lru_cache
def _build_provider(
    provider_name: str, api_key: str, base_url: str, model: str, timeout: float, max_retries: int
) -> BaseLLMProvider:
    if provider_name == "groq":
        return GroqProvider(api_key, base_url, model, timeout, max_retries)
    raise LLMNotConfiguredError(
        f"Unsupported LLM_PROVIDER '{provider_name}'. Supported providers: groq."
    )


_override_provider: BaseLLMProvider | None = None


def get_llm_provider(settings: Settings | None = None) -> BaseLLMProvider:
    global _override_provider
    if _override_provider is not None:
        return _override_provider
    settings = settings or get_settings()
    name = settings.LLM_PROVIDER.lower()
    if name == "groq" and not settings.GROQ_API_KEY.strip():
        raise LLMNotConfiguredError(
            "The language model is not configured. Add GROQ_API_KEY to the backend .env file and restart the API."
        )
    return _build_provider(
        name,
        settings.GROQ_API_KEY.strip(),
        settings.GROQ_BASE_URL,
        settings.GROQ_MODEL,
        settings.LLM_TIMEOUT_SECONDS,
        settings.LLM_MAX_RETRIES,
    )


def configure_provider_for_tests(provider: BaseLLMProvider | None) -> None:
    global _override_provider
    _override_provider = provider


def reset_provider() -> None:
    global _override_provider
    _override_provider = None
    _build_provider.cache_clear()
