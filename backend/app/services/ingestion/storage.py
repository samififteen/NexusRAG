"""Safe local file storage. Original file names never become filesystem paths."""
from pathlib import Path

from app.core.config import Settings, get_settings
from app.core.exceptions import ValidationError


class LocalStorage:
    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()
        self.root = self.settings.storage_path
        self.root.mkdir(parents=True, exist_ok=True)

    def save_bytes(self, workspace_id: str, document_id: str, ext: str, data: bytes) -> str:
        """Store bytes under a generated path and return the relative path."""
        safe_ws = "".join(ch for ch in workspace_id if ch.isalnum() or ch in "-_")
        safe_doc = "".join(ch for ch in document_id if ch.isalnum() or ch in "-_")
        safe_ext = "".join(ch for ch in ext.lower() if ch.isalnum())
        if not safe_ws or not safe_doc or not safe_ext:
            raise ValidationError("Invalid storage identifiers.")
        directory = self.root / safe_ws / safe_doc
        directory.mkdir(parents=True, exist_ok=True)
        full_path = directory / f"source.{safe_ext}"
        with open(full_path, "xb") as handle:
            handle.write(data)
        return full_path.relative_to(self.root).as_posix()

    def delete(self, relative_path: str) -> None:
        try:
            path = resolve_stored_path(relative_path, self.settings)
        except ValidationError:
            return
        try:
            if path.is_file():
                path.unlink()
            parent = path.parent
            if parent.is_dir() and not any(parent.iterdir()):
                parent.rmdir()
        except OSError:
            pass


def resolve_stored_path(relative_path: str, settings: Settings | None = None) -> Path:
    """Resolve a stored path and guarantee it stays inside the storage root."""
    settings = settings or get_settings()
    root = settings.storage_path.resolve()
    candidate = (root / relative_path).resolve()
    try:
        candidate.relative_to(root)
    except ValueError as exc:
        raise ValidationError("Invalid document storage path.") from exc
    return candidate


def get_storage(settings: Settings | None = None) -> LocalStorage:
    return LocalStorage(settings)
