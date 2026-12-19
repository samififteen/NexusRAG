from pathlib import Path

import fitz
import pandas as pd
import pytest
from docx import Document as DocxDocument
from pptx import Presentation
from pptx.util import Inches

from app.core.exceptions import DocumentProcessingError, UnsupportedFileError
from app.services.extraction import extract_sections


def test_extract_txt_and_markdown_normalizes_whitespace(tmp_path: Path):
    txt = tmp_path / "notes.txt"
    txt.write_text("  Hello\t\tworld  \r\n\r\n\r\nSecond   line  ", encoding="utf-8")
    sections = extract_sections(txt, "txt")
    assert len(sections) == 1
    assert sections[0].text == "Hello world\n\nSecond line"
    assert sections[0].source_location == "file"

    md = tmp_path / "guide.md"
    md.write_text("# Title\n\nSome **markdown** content.", encoding="utf-8")
    md_sections = extract_sections(md, "md")
    assert "Some **markdown** content." in md_sections[0].text


def test_extract_pdf_preserves_page_numbers(tmp_path: Path):
    path = tmp_path / "policy.pdf"
    document = fitz.open()
    page1 = document.new_page()
    page1.insert_text((72, 72), "Remote work policy: employees may work remotely three days per week.")
    page2 = document.new_page()
    page2.insert_text((72, 72), "Expense policy: submit receipts within thirty days.")
    document.save(str(path))
    document.close()

    sections = extract_sections(path, "pdf")
    assert len(sections) == 2
    assert "three days per week" in sections[0].text
    assert sections[0].page_number == 1
    assert sections[0].source_location == "page 1"
    assert sections[1].page_number == 2
    assert "receipts" in sections[1].text


def test_extract_docx_paragraphs_tables_and_headings(tmp_path: Path):
    path = tmp_path / "handbook.docx"
    document = DocxDocument()
    document.add_heading("Leave Policy", level=1)
    document.add_paragraph("Full-time employees receive 20 vacation days each year.")
    table = document.add_table(rows=2, cols=2)
    table.cell(0, 0).text = "Region"
    table.cell(0, 1).text = "Holidays"
    table.cell(1, 0).text = "UK"
    table.cell(1, 1).text = "8"
    document.save(str(path))

    sections = extract_sections(path, "docx")
    assert len(sections) == 1
    text = sections[0].text
    assert "Leave Policy" in text
    assert "20 vacation days" in text
    assert "UK | 8" in text
    assert sections[0].page_number is None


def test_extract_pptx_preserves_slide_numbers(tmp_path: Path):
    path = tmp_path / "deck.pptx"
    presentation = Presentation()
    slide = presentation.slides.add_slide(presentation.slide_layouts[6])
    box = slide.shapes.add_textbox(Inches(1), Inches(1), Inches(5), Inches(1))
    box.text_frame.text = "Quarterly roadmap: launch the knowledge platform in Q3."
    presentation.save(str(path))

    sections = extract_sections(path, "pptx")
    assert len(sections) == 1
    assert sections[0].page_number == 1
    assert sections[0].source_location == "slide 1"
    assert "launch the knowledge platform" in sections[0].text


def test_extract_csv_batches_rows_with_source_locations(tmp_path: Path):
    path = tmp_path / "employees.csv"
    frame = pd.DataFrame(
        {
            "name": [f"Employee {i}" for i in range(1, 20)],
            "department": ["Engineering"] * 19,
            "location": ["Remote"] * 19,
        }
    )
    frame.to_csv(path, index=False)

    sections = extract_sections(path, "csv")
    assert len(sections) == 2
    assert sections[0].source_location == "rows 2-16"
    assert "Row 2 — name: Employee 1" in sections[0].text
    assert "department: Engineering" in sections[0].text
    assert sections[1].source_location == "rows 17-20"
    assert "Row 20" in sections[1].text
    assert sections[0].page_number is None


def test_extract_errors_are_clear(tmp_path: Path):
    with pytest.raises(UnsupportedFileError):
        extract_sections(tmp_path / "x.bin", "bin")

    empty = tmp_path / "empty.txt"
    empty.write_text("   \n\t", encoding="utf-8")
    with pytest.raises(DocumentProcessingError, match="No readable text"):
        extract_sections(empty, "txt")

    broken = tmp_path / "broken.pdf"
    broken.write_bytes(b"this is not a pdf")
    with pytest.raises(DocumentProcessingError, match="Could not open PDF"):
        extract_sections(broken, "pdf")

    missing = tmp_path / "missing.docx"
    with pytest.raises(DocumentProcessingError, match="missing"):
        extract_sections(missing, "docx")
