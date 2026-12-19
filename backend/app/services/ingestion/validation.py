"""Upload validation: allowed types, safe names, size limits."""
from pathlib import Path

from app.core.config import Settings, get_settings
from app.core.exceptions import FileTooLargeError, UnsupportedFileError, ValidationError

MIME_TYPES = {
    "pdf": "application/pdf",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "csv": "text/csv",
    "txt": "text/plain",
    "md": "text/markdown",
}


def clean_file_name(file_name: str | None) -> str:
    if not file_name or "\x00" in file_name:
        raise ValidationError("A valid file name is required.")
    name = Path(file_name.replace("\\", "/")).name.strip()
    if not name or name in {".", ".."}:
        raise ValidationError("A valid file name is required.")
    if len(name) > 255:
        raise ValidationError("File name is too long (maximum 255 characters).")
    return name


def validate_upload(file_name: str | None, size_bytes: int, settings: Settings | None = None) -> tuple[str, str, str]:
    """Return (clean_name, extension, mime_type) or raise a domain error."""
    settings = settings or get_settings()
    name = clean_file_name(file_name)
    ext = Path(name).suffix.lower().lstrip(".")
    if not ext or ext not in settings.allowed_extensions:
        allowed = ", ".join(sorted(settings.allowed_extensions))
        raise UnsupportedFileError(f"Unsupported file type. Allowed extensions: {allowed}.")
    if size_bytes <= 0:
        raise ValidationError("The uploaded file is empty.")
    if size_bytes > settings.max_upload_bytes:
        raise FileTooLargeError(
            f"File is too large. The maximum upload size is {settings.MAX_UPLOAD_SIZE_MB} MB."
        )
    return name, ext, MIME_TYPES.get(ext, "application/octet-stream")
