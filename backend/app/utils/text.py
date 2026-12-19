"""Text normalization and highlighting helpers."""
import hashlib
import re
import unicodedata

_CONTROL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")
_INLINE_SPACE_RE = re.compile(r"[ \t\f\v]+")
_MULTI_NEWLINE_RE = re.compile(r"\n{3,}")


def normalize_text(text: str) -> str:
    text = unicodedata.normalize("NFKC", text or "")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = text.replace("\u00a0", " ").replace("\u200b", "")
    text = _CONTROL_RE.sub("", text)
    lines = [_INLINE_SPACE_RE.sub(" ", line).strip() for line in text.split("\n")]
    text = "\n".join(lines)
    text = _MULTI_NEWLINE_RE.sub("\n\n", text)
    return text.strip()


def content_hash(data: bytes | str) -> str:
    if isinstance(data, str):
        data = data.encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def truncate(text: str, limit: int) -> str:
    text = text.strip()
    if len(text) <= limit:
        return text
    return text[: max(0, limit - 1)].rstrip() + "…"


def find_highlights(text: str, query: str, max_highlights: int = 5) -> list[str]:
    """Return short passages around query term matches (plain text, client escapes it)."""
    terms = [t for t in re.findall(r"[A-Za-z0-9][A-Za-z0-9_'\-]*", query.lower()) if len(t) >= 3]
    if not terms:
        return []
    lower = text.lower()
    passages: list[str] = []
    occupied: list[tuple[int, int]] = []
    for term in sorted(set(terms), key=len, reverse=True):
        for match in re.finditer(re.escape(term), lower):
            start = max(0, match.start() - 70)
            end = min(len(text), match.end() + 110)
            if any(not (end < a or start > b) for a, b in occupied):
                continue
            occupied.append((start, end))
            snippet = text[start:end].strip()
            passages.append(("…" if start > 0 else "") + snippet + ("…" if end < len(text) else ""))
            if len(passages) >= max_highlights:
                return passages
    return passages
