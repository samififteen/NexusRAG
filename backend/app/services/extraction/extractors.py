"""Text extraction for PDF, DOCX, PPTX, CSV, TXT and Markdown files.

Every extractor returns a list of sections. Sections preserve page/slide/row
locators so the chunker and citations can point back to the original source.
"""
from dataclasses import dataclass
from pathlib import Path

from app.core.exceptions import DocumentProcessingError, UnsupportedFileError
from app.core.logging import get_logger
from app.utils.text import normalize_text

logger = get_logger(__name__)


@dataclass
class ExtractedSection:
    text: str
    page_number: int | None = None
    source_location: str | None = None


def _decode_text(path: Path) -> str:
    raw = path.read_bytes()
    for encoding in ("utf-8-sig", "utf-16", "latin-1"):
        try:
            return raw.decode(encoding)
        except (UnicodeDecodeError, UnicodeError):
            continue
    return raw.decode("utf-8", errors="replace")


def _extract_pdf(path: Path) -> list[ExtractedSection]:
    import fitz  # PyMuPDF

    try:
        doc = fitz.open(str(path))
    except Exception as exc:
        raise DocumentProcessingError(f"Could not open PDF: {exc}") from exc
    try:
        if doc.needs_pass:
            raise DocumentProcessingError("This PDF is password protected and cannot be processed.")
        sections: list[ExtractedSection] = []
        for number, page in enumerate(doc, start=1):
            text = normalize_text(page.get_text("text"))
            if text:
                sections.append(ExtractedSection(text=text, page_number=number, source_location=f"page {number}"))
        return sections
    finally:
        doc.close()


def _extract_docx(path: Path) -> list[ExtractedSection]:
    from docx import Document as DocxDocument

    try:
        document = DocxDocument(str(path))
    except Exception as exc:
        raise DocumentProcessingError(f"Could not open DOCX: {exc}") from exc
    parts: list[str] = []
    for paragraph in document.paragraphs:
        text = paragraph.text.strip()
        if not text:
            continue
        style = (paragraph.style.name or "").lower() if paragraph.style is not None else ""
        if style.startswith("heading"):
            parts.append(f"\n{text}\n")
        else:
            parts.append(text)
    for table in document.tables:
        rows: list[str] = []
        for row in table.rows:
            cells = [" ".join(cell.text.split()) for cell in row.cells]
            if any(cells):
                rows.append(" | ".join(cells))
        if rows:
            parts.append("\n".join(rows))
    text = normalize_text("\n".join(parts))
    return [ExtractedSection(text=text, source_location="document")] if text else []


def _extract_pptx(path: Path) -> list[ExtractedSection]:
    from pptx import Presentation

    try:
        presentation = Presentation(str(path))
    except Exception as exc:
        raise DocumentProcessingError(f"Could not open PPTX: {exc}") from exc
    sections: list[ExtractedSection] = []
    for number, slide in enumerate(presentation.slides, start=1):
        blocks: list[str] = []
        for shape in slide.shapes:
            if getattr(shape, "has_text_frame", False):
                text = shape.text_frame.text.strip()
                if text:
                    blocks.append(text)
            if getattr(shape, "has_table", False):
                for row in shape.table.rows:
                    cells = [" ".join(cell.text.split()) for cell in row.cells]
                    if any(cells):
                        blocks.append(" | ".join(cells))
        text = normalize_text("\n".join(blocks))
        if text:
            sections.append(ExtractedSection(text=text, page_number=number, source_location=f"slide {number}"))
    return sections


def _extract_csv(path: Path) -> list[ExtractedSection]:
    import pandas as pd

    last_error: Exception | None = None
    frame = None
    for encoding in ("utf-8-sig", "utf-8", "latin-1"):
        try:
            frame = pd.read_csv(path, dtype=str, keep_default_na=False, encoding=encoding)
            break
        except UnicodeDecodeError as exc:
            last_error = exc
        except Exception as exc:
            raise DocumentProcessingError(f"Could not parse CSV: {exc}") from exc
    if frame is None:
        raise DocumentProcessingError(f"Could not decode CSV: {last_error}")
    if frame.empty or len(frame.columns) == 0:
        raise DocumentProcessingError("The CSV file has no rows to process.")

    columns = [str(col).strip() or f"column_{i + 1}" for i, col in enumerate(frame.columns)]
    rows = frame.values.tolist()
    batch_size = 15
    sections: list[ExtractedSection] = []
    for start in range(0, len(rows), batch_size):
        batch = rows[start : start + batch_size]
        lines = [", ".join(columns)]
        for offset, row in enumerate(batch):
            row_number = start + offset + 2  # header is row 1
            values = []
            for col, value in zip(columns, row, strict=False):
                cleaned = " ".join(str(value).split())
                if cleaned:
                    values.append(f"{col}: {cleaned}")
            if values:
                lines.append(f"Row {row_number} — " + "; ".join(values))
        if len(lines) > 1:
            first_row = start + 2
            last_row = start + len(batch) + 1
            location = f"rows {first_row}-{last_row}" if last_row > first_row else f"row {first_row}"
            sections.append(ExtractedSection(text=normalize_text("\n".join(lines)), source_location=location))
    return sections


def extract_sections(path: Path, file_ext: str) -> list[ExtractedSection]:
    """Extract normalized sections from a supported document."""
    ext = file_ext.lower().lstrip(".")
    if ext not in {"pdf", "docx", "pptx", "csv", "txt", "md"}:
        raise UnsupportedFileError(f"Unsupported file type: .{ext}")
    if not path.exists():
        raise DocumentProcessingError("The stored document file is missing.")
    if ext == "pdf":
        sections = _extract_pdf(path)
    elif ext == "docx":
        sections = _extract_docx(path)
    elif ext == "pptx":
        sections = _extract_pptx(path)
    elif ext == "csv":
        sections = _extract_csv(path)
    elif ext in {"txt", "md"}:
        text = normalize_text(_decode_text(path))
        sections = [ExtractedSection(text=text, source_location="file")] if text else []
    else:
        raise UnsupportedFileError(f"Unsupported file type: .{ext}")

    cleaned = [s for s in sections if s.text and s.text.strip()]
    if not cleaned:
        raise DocumentProcessingError(
            "No readable text was found in this document. Scanned PDFs without a text layer are not supported."
        )
    return cleaned
