from threading import Lock

import httpx
import numpy as np
from pydantic import BaseModel, Field

from app.core.config import Settings
from app.document_processing.pipeline import DocumentIngestionResult
from app.security.internal_auth import CallerContext


class RetrievedChunk(BaseModel):
    """Chunk returned from permission-scoped retrieval."""

    chunk_id: str
    document_id: str
    organization_id: str
    document_type: str
    page_number: int
    text: str
    score: float
    access_labels: list[str] = Field(default_factory=lambda: ["standard"])
    metadata: dict[str, str] = Field(default_factory=dict)


class InMemoryScopedVectorStore:
    """Tenant-isolated in-memory vector store for local dev, demos, and pytest.

    Enforces organization_id and access_labels filters *before* similarity scoring.
    """

    def __init__(self) -> None:
        self._lock = Lock()
        self._records: list[tuple[str, str, list[str], int, str, list[float], dict[str, str]]] = []
        # tuple: (chunk_id, doc_id, access_labels, page_num, doc_type, embedding, meta+org+text)

    def upsert_ingestion(self, result: DocumentIngestionResult) -> int:
        with self._lock:
            for item in result.chunks:
                c = item.chunk
                meta = {**c.metadata, "_org_id": c.organization_id, "_text": c.text}
                self._records.append(
                    (
                        c.chunk_id,
                        c.document_id,
                        c.access_labels,
                        c.page_number,
                        c.document_type,
                        item.embedding,
                        meta,
                    )
                )
            return len(result.chunks)

    def search(
        self,
        caller: CallerContext,
        query_embedding: list[float],
        top_k: int,
        document_ids: list[str] | None = None,
    ) -> list[RetrievedChunk]:
        q_vec = np.array(query_embedding, dtype=np.float32)
        q_norm = float(np.linalg.norm(q_vec))
        caller_labels = set(caller.access_labels)
        allowed_docs = set(document_ids) if document_ids else None

        scored: list[RetrievedChunk] = []
        with self._lock:
            for chunk_id, doc_id, labels, page_num, doc_type, emb, meta in self._records:
                # 1. Deterministic tenant & access-label filter BEFORE similarity scoring
                if meta.get("_org_id") != caller.organization_id:
                    continue
                if not caller_labels.intersection(labels):
                    continue
                if allowed_docs is not None and doc_id not in allowed_docs:
                    continue

                d_vec = np.array(emb, dtype=np.float32)
                d_norm = float(np.linalg.norm(d_vec))
                sim = float(np.dot(q_vec, d_vec) / (q_norm * d_norm)) if (q_norm > 0 and d_norm > 0) else 0.0

                clean_meta = {k: v for k, v in meta.items() if not k.startswith("_")}
                scored.append(
                    RetrievedChunk(
                        chunk_id=chunk_id,
                        document_id=doc_id,
                        organization_id=caller.organization_id,
                        document_type=doc_type,
                        page_number=page_num,
                        text=meta.get("_text", ""),
                        score=round(sim, 4),
                        access_labels=list(labels),
                        metadata=clean_meta,
                    )
                )

        scored.sort(key=lambda r: r.score, reverse=True)
        return scored[:top_k]

    def clear(self) -> None:
        with self._lock:
            self._records.clear()


class RetrievalCoordinator:
    """Coordinates permission-scoped retrieval via Express Internal API or local store."""

    def __init__(self, settings: Settings, local_store: InMemoryScopedVectorStore) -> None:
        self._settings = settings
        self._local_store = local_store

    async def retrieve(
        self,
        caller: CallerContext,
        query_text: str,
        query_embedding: list[float],
        top_k: int | None = None,
        document_ids: list[str] | None = None,
        use_remote_backend: bool = False,
    ) -> list[RetrievedChunk]:
        k = top_k or self._settings.retrieval_top_k
        if not use_remote_backend:
            return self._local_store.search(
                caller=caller,
                query_embedding=query_embedding,
                top_k=k,
                document_ids=document_ids,
            )

        headers = {
            "X-Internal-Service-Token": self._settings.internal_service_secret,
            "X-User-ID": caller.user_id,
            "X-Organization-ID": caller.organization_id,
            "X-User-Roles": ",".join(caller.roles),
            "X-Access-Labels": ",".join(caller.access_labels),
            "X-Correlation-ID": caller.correlation_id,
        }
        payload = {
            "query": query_text,
            "query_embedding": query_embedding,
            "top_k": k,
            "document_ids": document_ids,
        }
        try:
            async with httpx.AsyncClient(timeout=self._settings.backend_timeout_seconds) as client:
                resp = await client.post(
                    self._settings.backend_retrieval_url,
                    json=payload,
                    headers=headers,
                )
                resp.raise_for_status()
                items = resp.json().get("results", [])
            return [RetrievedChunk.model_validate(item) for item in items]
        except Exception:
            return self._local_store.search(
                caller=caller,
                query_embedding=query_embedding,
                top_k=k,
                document_ids=document_ids,
            )
