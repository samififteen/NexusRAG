"""Evaluation metrics.

Two metric families are kept strictly separate:
- Measured metrics: deterministic, reference-based lexical checks and timings.
- Judge metrics: scores produced by an LLM judge (model-generated, not measured facts).

No metric is invented when its input is missing.
"""
import json
import re
from typing import Any

from app.utils.tokens import content_terms

MEASURED_KEYS = (
    "context_precision",
    "context_recall",
    "retrieval_hit_rate",
    "lexical_answer_overlap",
    "retrieval_latency_ms",
    "response_latency_ms",
)
JUDGE_KEYS = ("faithfulness", "answer_relevance")


class JudgeParseError(Exception):
    pass


def _keywords(case_keywords: list[str] | None) -> list[str]:
    return [" ".join(str(k).lower().split()) for k in (case_keywords or []) if str(k).strip()]


def compute_measured_metrics(
    *,
    expected_answer: str,
    expected_keywords: list[str] | None,
    contexts: list[str],
    generated_answer: str,
    retrieval_latency_ms: float | None,
    response_latency_ms: float | None,
) -> dict[str, float | None]:
    """Deterministic lexical metrics computed from references, contexts and timings."""
    expected_terms = set(content_terms(expected_answer))
    keywords = _keywords(expected_keywords)
    context_texts = [c.lower() for c in contexts if c]
    combined_context = "\n".join(context_texts)
    context_terms = set(content_terms(combined_context))
    answer_terms = set(content_terms(generated_answer or ""))

    # Context recall (lexical proxy): share of expected-answer content terms found in retrieved context.
    context_recall = (
        len(expected_terms & context_terms) / len(expected_terms) if expected_terms else 0.0
    )

    # Context precision: share of retrieved chunks that contain a relevant signal.
    if context_texts:
        if keywords:
            relevant_chunks = sum(1 for text in context_texts if any(k in text for k in keywords))
        else:
            relevant_chunks = 0
            for text in context_texts:
                chunk_terms = set(content_terms(text))
                coverage = len(chunk_terms & expected_terms) / len(expected_terms) if expected_terms else 0.0
                if coverage >= 0.2:
                    relevant_chunks += 1
        context_precision = relevant_chunks / len(context_texts)
    else:
        context_precision = 0.0

    # Retrieval hit rate: was at least one relevant signal retrieved?
    if keywords:
        hit = any(keyword in combined_context for keyword in keywords)
    else:
        hit = context_recall >= 0.5
    retrieval_hit_rate = 1.0 if hit else 0.0

    lexical_answer_overlap = (
        len(expected_terms & answer_terms) / len(expected_terms) if expected_terms else 0.0
    )

    return {
        "context_precision": round(context_precision, 4),
        "context_recall": round(context_recall, 4),
        "retrieval_hit_rate": round(retrieval_hit_rate, 4),
        "lexical_answer_overlap": round(lexical_answer_overlap, 4),
        "retrieval_latency_ms": None if retrieval_latency_ms is None else round(float(retrieval_latency_ms), 2),
        "response_latency_ms": None if response_latency_ms is None else round(float(response_latency_ms), 2),
    }


def parse_judge_scores(raw: str) -> dict[str, Any]:
    """Parse strict JSON scores from an LLM judge response."""
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise JudgeParseError("Judge response did not contain a JSON object.")
    try:
        data = json.loads(text[start : end + 1])
    except ValueError as exc:
        raise JudgeParseError(f"Judge response was not valid JSON: {exc}") from exc
    if not isinstance(data, dict):
        raise JudgeParseError("Judge response was not a JSON object.")
    scores: dict[str, Any] = {}
    for key in JUDGE_KEYS:
        value = data.get(key)
        if isinstance(value, bool) or not isinstance(value, int | float):
            raise JudgeParseError(f"Judge response is missing a numeric '{key}' score.")
        scores[key] = round(max(0.0, min(1.0, float(value))), 4)
    reasoning = data.get("reasoning")
    if isinstance(reasoning, str) and reasoning.strip():
        scores["reasoning"] = reasoning.strip()[:800]
    return scores


def aggregate_results(results: list[Any]) -> tuple[dict[str, Any], dict[str, Any]]:
    """Average per-case metrics. Accepts EvaluationResult-like objects."""
    measured_values: dict[str, list[float]] = {key: [] for key in MEASURED_KEYS}
    judge_values: dict[str, list[float]] = {key: [] for key in JUDGE_KEYS}
    judge_scored = 0
    judge_failed = 0
    cases_with_errors = 0

    for result in results:
        if getattr(result, "error", None):
            cases_with_errors += 1
        measured = getattr(result, "measured_metrics", None) or {}
        for key in MEASURED_KEYS:
            value = measured.get(key)
            if isinstance(value, int | float) and not isinstance(value, bool):
                measured_values[key].append(float(value))
        judge = getattr(result, "judge_metrics", None)
        if judge:
            judge_scored += 1
            for key in JUDGE_KEYS:
                value = judge.get(key)
                if isinstance(value, int | float) and not isinstance(value, bool):
                    judge_values[key].append(float(value))
        elif getattr(result, "judge_error", None):
            judge_failed += 1

    measured_summary: dict[str, Any] = {}
    for key, values in measured_values.items():
        measured_summary[key] = round(sum(values) / len(values), 4) if values else None

    judge_summary: dict[str, Any] = {}
    for key, values in judge_values.items():
        judge_summary[key] = round(sum(values) / len(values), 4) if values else None
    judge_summary["judge_scored_cases"] = judge_scored
    judge_summary["judge_failed_cases"] = judge_failed

    measured_summary["cases_with_errors"] = cases_with_errors
    measured_summary["total_tokens"] = sum(
        int(getattr(result, "prompt_tokens", 0) or 0) + int(getattr(result, "completion_tokens", 0) or 0)
        for result in results
    )
    return measured_summary, judge_summary
