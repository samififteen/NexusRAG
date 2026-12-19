"""ChromaDB vector store adapter. One collection per knowledge base isolates retrieval."""
from functools import lru_cache
from typing import Any

from app.core.config import Settings, get_settings
from app.core.logging import get_logger

logger = get_logger(__name__)


class VectorStoreError(Exception):
    pass


class ChromaVectorStore:
    def __init__(self, settings: Settings | None = None):
        self.settings = settings or get_settings()
        self._client = None

    def _get_client(self):
        if self._client is not None:
            return self._client
        try:
            import chromadb
            from chromadb.config import Settings as ChromaSettings

            path = self.settings.chroma_path
            path.mkdir(parents=True, exist_ok=True)
            self._client = chromadb.PersistentClient(
                path=str(path),
                settings=ChromaSettings(anonymized_telemetry=False),
            )
            logger.info("vector_store_ready", extra={"path": str(path)})
        except Exception as exc:
            raise VectorStoreError(f"Could not initialize the vector store: {exc}") from exc
        return self._client

    def collection_name(self, kb_id: str) -> str:
        safe = "".join(ch if ch.isalnum() or ch in "-_" else "_" for ch in kb_id)
        return f"{self.settings.VECTOR_COLLECTION_PREFIX}{safe}"

    def _collection(self, kb_id: str, create: bool = True):
        client = self._get_client()
        name = self.collection_name(kb_id)
        try:
            if create:
                return client.get_or_create_collection(
                    name=name,
                    metadata={"hnsw:space": "cosine", "kb_id": kb_id},
                )
            return client.get_collection(name=name)
        except Exception as exc:
            raise VectorStoreError(f"Vector collection error: {exc}") from exc

    def count(self, kb_id: str) -> int:
        try:
            return int(self._collection(kb_id, create=False).count())
        except Exception:
            return 0

    def upsert(
        self,
        kb_id: str,
        chunk_ids: list[str],
        embeddings: list[list[float]],
        documents: list[str],
        metadatas: list[dict[str, Any]],
    ) -> None:
        if not chunk_ids:
            return
        try:
            collection = self._collection(kb_id)
            batch_size = 128
            for start in range(0, len(chunk_ids), batch_size):
                end = start + batch_size
                collection.upsert(
                    ids=chunk_ids[start:end],
                    embeddings=embeddings[start:end],
                    documents=documents[start:end],
                    metadatas=metadatas[start:end],
                )
        except VectorStoreError:
            raise
        except Exception as exc:
            raise VectorStoreError(f"Could not store embeddings: {exc}") from exc

    def query(
        self,
        kb_id: str,
        query_embedding: list[float],
        n_results: int,
        document_ids: list[str] | None = None,
    ) -> list[dict[str, Any]]:
        """Return nearest chunks with cosine similarity (1 - distance)."""
        try:
            collection = self._collection(kb_id, create=False)
            total = int(collection.count())
            if total == 0:
                return []
            where = None
            if document_ids:
                where = {"document_id": {"$in": document_ids}}
            count = min(max(1, n_results), total)
            raw = collection.query(
                query_embeddings=[query_embedding],
                n_results=count,
                where=where,
                include=["metadatas", "documents", "distances"],
            )
        except Exception as exc:
            message = str(exc).lower()
            if "does not exist" in message or "not found" in message or "collection" in message and "invalid" in message:
                return []
            raise VectorStoreError(f"Vector search failed: {exc}") from exc

        ids = (raw.get("ids") or [[]])[0]
        metadatas = (raw.get("metadatas") or [[]])[0]
        documents = (raw.get("documents") or [[]])[0]
        distances = (raw.get("distances") or [[]])[0]
        results: list[dict[str, Any]] = []
        for chunk_id, metadata, document, distance in zip(ids, metadatas, documents, distances, strict=False):
            metadata = metadata or {}
            results.append(
                {
                    "chunk_id": chunk_id,
                    "document_id": metadata.get("document_id"),
                    "kb_id": metadata.get("kb_id", kb_id),
                    "content": document or "",
                    "page_number": metadata.get("page_number"),
                    "chunk_index": metadata.get("chunk_index", 0),
                    "source_location": metadata.get("source_location"),
                    "similarity": float(1.0 - float(distance)),
                }
            )
        return results

    def delete_document(self, kb_id: str, document_id: str) -> None:
        try:
            collection = self._collection(kb_id, create=False)
            collection.delete(where={"document_id": document_id})
        except Exception as exc:
            message = str(exc).lower()
            if "does not exist" in message or "not found" in message:
                return
            raise VectorStoreError(f"Could not remove document embeddings: {exc}") from exc

    def delete_kb(self, kb_id: str) -> None:
        try:
            client = self._get_client()
            client.delete_collection(name=self.collection_name(kb_id))
        except Exception as exc:
            message = str(exc).lower()
            if "does not exist" in message or "not found" in message:
                return
            raise VectorStoreError(f"Could not remove knowledge base vectors: {exc}") from exc


@lru_cache
def get_vector_store() -> ChromaVectorStore:
    return ChromaVectorStore(get_settings())


def reset_vector_store_cache() -> None:
    """Clear the cached store and Chroma's shared client registry (used by tests)."""
    get_vector_store.cache_clear()
    try:
        from chromadb.api.shared_system_client import SharedSystemClient

        SharedSystemClient.clear_system_cache()
    except Exception:  # pragma: no cover - best-effort cleanup for test isolation
        pass
