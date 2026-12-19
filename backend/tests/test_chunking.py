import pytest

from app.services.chunking import chunk_sections
from app.services.extraction import ExtractedSection


def test_chunking_creates_overlapping_windows_and_metadata():
    words = [f"word{i}" for i in range(130)]
    sections = [ExtractedSection(text=" ".join(words), page_number=4, source_location="page 4")]
    chunks = chunk_sections(sections, chunk_size_words=50, overlap_words=10)

    assert len(chunks) == 3
    assert [chunk.chunk_index for chunk in chunks] == [0, 1, 2]
    assert all(chunk.page_number == 4 for chunk in chunks)
    assert all(chunk.source_location == "page 4" for chunk in chunks)
    assert all(chunk.token_count > 0 for chunk in chunks)

    first_words = chunks[0].content.split()
    second_words = chunks[1].content.split()
    assert len(first_words) == 50
    assert first_words[-10:] == second_words[:10]
    # Cover the whole document without losing the tail.
    assert chunks[-1].content.split()[-1] == "word129"


def test_chunking_prefers_sentence_boundaries():
    sentence = "This is a complete sentence with several words in it. "
    text = sentence * 12
    chunks = chunk_sections([ExtractedSection(text=text, source_location="file")], chunk_size_words=45, overlap_words=8)
    assert len(chunks) >= 2
    for chunk in chunks[:-1]:
        assert chunk.content.rstrip().endswith(".")


def test_chunking_handles_short_sections_and_multiple_pages():
    sections = [
        ExtractedSection(text="Short page one.", page_number=1, source_location="page 1"),
        ExtractedSection(text="Short page two.", page_number=2, source_location="page 2"),
    ]
    chunks = chunk_sections(sections, chunk_size_words=50, overlap_words=10)
    assert len(chunks) == 2
    assert [chunk.page_number for chunk in chunks] == [1, 2]
    assert [chunk.chunk_index for chunk in chunks] == [0, 1]


def test_chunking_validates_configuration():
    sections = [ExtractedSection(text="hello world")]
    with pytest.raises(ValueError):
        chunk_sections(sections, chunk_size_words=50, overlap_words=50)
    with pytest.raises(ValueError):
        chunk_sections(sections, chunk_size_words=10, overlap_words=2)
    with pytest.raises(ValueError):
        chunk_sections(sections, chunk_size_words=50, overlap_words=-1)
