"""Overlapping, sentence-aware chunking that preserves section metadata."""
from dataclasses import dataclass

from app.services.extraction.extractors import ExtractedSection
from app.utils.text import normalize_text
from app.utils.tokens import estimate_tokens, is_sentence_end


@dataclass
class Chunk:
    content: str
    chunk_index: int
    page_number: int | None
    source_location: str | None
    token_count: int


def _split_section(
    text: str, chunk_size_words: int, overlap_words: int
) -> list[str]:
    words = text.split()
    if not words:
        return []
    if len(words) <= chunk_size_words:
        return [" ".join(words)]

    pieces: list[str] = []
    start = 0
    total = len(words)
    min_boundary = max(1, int(chunk_size_words * 0.6))
    while start < total:
        end = min(start + chunk_size_words, total)
        if end < total:
            # Prefer to end on a sentence boundary inside the last 40% of the window.
            for index in range(end - 1, start + min_boundary - 1, -1):
                if is_sentence_end(words[index]):
                    end = index + 1
                    break
        piece = " ".join(words[start:end]).strip()
        if piece:
            pieces.append(piece)
        if end >= total:
            break
        next_start = max(end - overlap_words, start + 1)
        start = next_start
    return pieces


def chunk_sections(
    sections: list[ExtractedSection],
    chunk_size_words: int = 180,
    overlap_words: int = 35,
) -> list[Chunk]:
    """Split sections into overlapping chunks. Overlap is counted in words."""
    if chunk_size_words < 20:
        raise ValueError("chunk_size_words must be at least 20.")
    if overlap_words < 0:
        raise ValueError("overlap_words cannot be negative.")
    if overlap_words >= chunk_size_words:
        raise ValueError("overlap_words must be smaller than chunk_size_words.")

    chunks: list[Chunk] = []
    index = 0
    for section in sections:
        text = normalize_text(section.text)
        for piece in _split_section(text, chunk_size_words, overlap_words):
            chunks.append(
                Chunk(
                    content=piece,
                    chunk_index=index,
                    page_number=section.page_number,
                    source_location=section.source_location,
                    token_count=estimate_tokens(piece),
                )
            )
            index += 1
    return chunks
