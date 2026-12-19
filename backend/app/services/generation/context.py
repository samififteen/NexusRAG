"""Context construction for grounded generation."""
import html
from dataclasses import dataclass, field

from app.services.retrieval.types import RetrievedChunk
from app.utils.tokens import content_terms, estimate_tokens


@dataclass
class ContextSource:
    index: int
    chunk: RetrievedChunk


@dataclass
class ContextBundle:
    sources: list[ContextSource] = field(default_factory=list)
    text: str = ""
    token_count: int = 0
    dropped_count: int = 0


def _clean_for_context(text: str) -> str:
    # Untrusted document text must not be able to close the <source> boundary.
    return text.replace("</source", "&lt;/source").replace("<source", "&lt;source").strip()


def _render_source(index: int, chunk: RetrievedChunk) -> str:
    attrs = [f'index="{index}"', f'file="{html.escape(chunk.file_name, quote=True)}"']
    if chunk.page_number is not None:
        attrs.append(f'page="{chunk.page_number}"')
    if chunk.source_location:
        attrs.append(f'location="{html.escape(chunk.source_location, quote=True)}"')
    return f"<source {' '.join(attrs)}>\n{_clean_for_context(chunk.content)}\n</source>"


def _is_near_duplicate(candidate: str, kept_terms: list[set[str]]) -> bool:
    terms = set(content_terms(candidate))
    if not terms:
        return False
    for existing in kept_terms:
        if not existing:
            continue
        overlap = len(terms & existing) / min(len(terms), len(existing))
        if overlap >= 0.9:
            return True
    return False


def build_context(
    chunks: list[RetrievedChunk],
    max_tokens: int = 3200,
    max_chunks: int = 8,
) -> ContextBundle:
    """Deduplicate, token-budget and format retrieved chunks in relevance order."""
    bundle = ContextBundle()
    seen: set[str] = set()
    kept_terms: list[set[str]] = []
    rendered: list[str] = []
    used_tokens = 24  # wrapper overhead

    for chunk in chunks:
        if len(bundle.sources) >= max_chunks:
            bundle.dropped_count += 1
            continue
        fingerprint = " ".join(chunk.content.lower().split())
        if not fingerprint or fingerprint in seen or _is_near_duplicate(chunk.content, kept_terms):
            bundle.dropped_count += 1
            continue

        content = chunk.content
        block_tokens = estimate_tokens(content) + 18
        index = len(bundle.sources) + 1
        if used_tokens + block_tokens > max_tokens:
            if bundle.sources:
                bundle.dropped_count += 1
                continue
            # Always keep something for the first source by trimming to the budget.
            available_chars = max(200, (max_tokens - used_tokens - 18) * 4)
            if len(content) > available_chars:
                chunk = RetrievedChunk(**{**chunk.__dict__, "content": content[:available_chars].rstrip() + "…"})
            block_tokens = max_tokens - used_tokens

        block = _render_source(index, chunk)
        rendered.append(block)
        bundle.sources.append(ContextSource(index=index, chunk=chunk))
        seen.add(fingerprint)
        kept_terms.append(set(content_terms(chunk.content)))
        used_tokens += block_tokens

    bundle.text = "\n\n".join(rendered)
    bundle.token_count = used_tokens if bundle.sources else 0
    return bundle
