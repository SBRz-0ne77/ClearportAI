from pydantic import BaseModel, Field

from app.core.config import Settings
from app.document_processing.extractor import ExtractedPage
from app.llm.tokenizer import ModelTokenizer
from app.security.prompt_injection import scan_and_sanitize_untrusted


class DocumentChunk(BaseModel):
    """Metadata-aware and access-labeled chunk ready for pgvector indexing."""

    chunk_id: str
    document_id: str
    organization_id: str
    document_type: str
    page_number: int
    chunk_index: int
    text: str
    token_count: int
    access_labels: list[str] = Field(default_factory=lambda: ["standard"])
    metadata: dict[str, str] = Field(default_factory=dict)
    injection_flags: list[str] = Field(default_factory=list)


class TokenAwareChunker:
    """Splits extracted pages into overlapping token-bounded chunks with access labels."""

    def __init__(self, settings: Settings, tokenizer: ModelTokenizer) -> None:
        self._max_tokens = settings.chunk_max_tokens
        self._overlap = min(settings.chunk_overlap_tokens, max(0, settings.chunk_max_tokens // 2))
        self._tokenizer = tokenizer

    def chunk_pages(
        self,
        document_id: str,
        organization_id: str,
        document_type: str,
        pages: list[ExtractedPage],
        access_labels: list[str],
        extra_metadata: dict[str, str] | None = None,
    ) -> list[DocumentChunk]:
        chunks: list[DocumentChunk] = []
        chunk_counter = 0
        base_meta = extra_metadata or {}

        for page in pages:
            sanitized = scan_and_sanitize_untrusted(page.text)
            token_ids = self._tokenizer.encode(sanitized.sanitized_text)
            if not token_ids:
                continue

            step = max(1, self._max_tokens - self._overlap)
            for start in range(0, len(token_ids), step):
                window = token_ids[start : start + self._max_tokens]
                chunk_text = self._tokenizer.decode(window).strip()
                if not chunk_text:
                    continue

                chunks.append(
                    DocumentChunk(
                        chunk_id=f"{document_id}_p{page.page_number}_c{chunk_counter}",
                        document_id=document_id,
                        organization_id=organization_id,
                        document_type=document_type,
                        page_number=page.page_number,
                        chunk_index=chunk_counter,
                        text=chunk_text,
                        token_count=len(window),
                        access_labels=list(access_labels),
                        metadata={**base_meta, "ocr_used": str(page.used_ocr).lower()},
                        injection_flags=list(sanitized.detected_flags),
                    )
                )
                chunk_counter += 1
                if start + self._max_tokens >= len(token_ids):
                    break

        return chunks
