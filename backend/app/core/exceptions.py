"""Domain exceptions with HTTP-friendly messages."""
from fastapi import HTTPException, status


class NexusError(Exception):
    """Base exception for service-layer failures."""

    status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
    code = "nexus_error"

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class NotFoundError(NexusError):
    status_code = status.HTTP_404_NOT_FOUND
    code = "not_found"


class PermissionDeniedError(NexusError):
    status_code = status.HTTP_403_FORBIDDEN
    code = "forbidden"


class ValidationError(NexusError):
    status_code = status.HTTP_400_BAD_REQUEST
    code = "validation_error"


class ConflictError(NexusError):
    status_code = status.HTTP_409_CONFLICT
    code = "conflict"


class UnsupportedFileError(ValidationError):
    status_code = status.HTTP_415_UNSUPPORTED_MEDIA_TYPE
    code = "unsupported_file"


class FileTooLargeError(ValidationError):
    status_code = status.HTTP_413_REQUEST_ENTITY_TOO_LARGE
    code = "file_too_large"


class LLMNotConfiguredError(NexusError):
    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    code = "llm_not_configured"


class LLMProviderError(NexusError):
    status_code = status.HTTP_502_BAD_GATEWAY
    code = "llm_provider_error"


class EmbeddingError(NexusError):
    status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
    code = "embedding_error"


class DocumentProcessingError(NexusError):
    status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
    code = "document_processing_error"


def http_error(exc: NexusError) -> HTTPException:
    return HTTPException(
        status_code=exc.status_code,
        detail={"code": exc.code, "message": exc.message},
    )
