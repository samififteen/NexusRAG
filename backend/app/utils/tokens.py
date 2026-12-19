"""Token estimation and lexical helpers (provider-independent)."""
import math
import re

_WORD_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9_'\-]*")
_SENTENCE_END_RE = re.compile(r"[.!?][\"')\]]?$")

STOPWORDS = {
    "a", "an", "and", "are", "as", "at", "be", "been", "but", "by", "can", "could", "did", "do",
    "does", "for", "from", "had", "has", "have", "he", "her", "here", "him", "his", "how", "i",
    "if", "in", "into", "is", "it", "its", "may", "me", "might", "more", "most", "my", "no",
    "not", "of", "on", "or", "our", "out", "over", "she", "should", "so", "some", "such", "than",
    "that", "the", "their", "them", "then", "there", "these", "they", "this", "those", "to", "too",
    "under", "up", "us", "was", "we", "were", "what", "when", "where", "which", "while", "who",
    "whom", "why", "will", "with", "would", "you", "your",
}


def estimate_tokens(text: str) -> int:
    """Cheap, provider-independent token estimate (about 4 characters per token)."""
    if not text:
        return 0
    return max(1, math.ceil(len(text) / 4))


def words(text: str) -> list[str]:
    return _WORD_RE.findall(text.lower())


def content_terms(text: str) -> list[str]:
    """Lowercase content words: used for BM25 and lexical evaluation metrics."""
    terms = []
    for word in words(text):
        if word in STOPWORDS or len(word) < 2:
            continue
        if len(word) > 3 and word.endswith("s") and not word.endswith("ss"):
            word = word[:-1]
        terms.append(word)
    return terms


def is_sentence_end(word: str) -> bool:
    return bool(_SENTENCE_END_RE.search(word))
