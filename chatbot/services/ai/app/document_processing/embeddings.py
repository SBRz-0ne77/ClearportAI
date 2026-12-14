import hashlib
from typing import Any

import numpy as np

from app.core.config import Settings


class EmbeddingService:
    """Text embedding generator using sentence-transformers with offline test fallback."""

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._model: Any = None

    def _ensure_model(self) -> Any:
        if self._model is None:
            from sentence_transformers import SentenceTransformer

            self._model = SentenceTransformer(
                self._settings.embedding_model_name,
                local_files_only=True,
            )
        return self._model

    def embed_texts(self, texts: list[str]) -> list[list[float]]:
        """Embed a batch of texts into normalized float vectors."""
        if not texts:
            return []

        if self._settings.embedding_backend == "sentence_transformers":
            try:
                model = self._ensure_model()
                vectors = model.encode(texts, normalize_embeddings=True)
                return [vec.tolist() for vec in vectors]
            except Exception:
                # Fallback when model weights are not cached locally in offline/CI environments
                pass

        return [self._deterministic_hash_embedding(t) for t in texts]

    def embed_query(self, query: str) -> list[float]:
        """Embed a single query string."""
        return self.embed_texts([query])[0]

    def _deterministic_hash_embedding(self, text: str) -> list[float]:
        dim = self._settings.embedding_dimension
        vec = np.zeros(dim, dtype=np.float32)
        for token in text.lower().split():
            digest = hashlib.sha256(token.encode("utf-8")).digest()
            idx = int.from_bytes(digest[:4], "little") % dim
            sign = 1.0 if (digest[4] % 2 == 0) else -1.0
            vec[idx] += sign
        norm = float(np.linalg.norm(vec))
        if norm > 0:
            vec = vec / norm
        return vec.tolist()
