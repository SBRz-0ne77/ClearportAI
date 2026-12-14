from typing import Any

from pydantic import BaseModel, Field

from app.core.config import Settings
from app.document_processing.chunker import DocumentChunk, TokenAwareChunker
from app.document_processing.cleaner import clean_text, extract_trade_metadata
from app.document_processing.embeddings import EmbeddingService
from app.document_processing.extractor import DocumentExtractor, ExtractedPage
from app.llm.tokenizer import ModelTokenizer


class IndexedChunkRecord(BaseModel):
    chunk: DocumentChunk
    embedding: list[float]


class DocumentIngestionResult(BaseModel):
    document_id: str
    organization_id: str
    filename: str
    document_type: str
    page_count: int
    ocr_pages: int
    total_tokens: int
    extracted_metadata: dict[str, Any] = Field(default_factory=dict)
    chunks: list[IndexedChunkRecord] = Field(default_factory=list)
    guardrail_flags: list[str] = Field(default_factory=list)


class DocumentIntelligencePipeline:
    """End-to-end document ingestion pipeline matching doc_processing_and_RAG_architecture.png."""

    def __init__(
        self,
        settings: Settings,
        tokenizer: ModelTokenizer,
        embeddings: EmbeddingService,
    ) -> None:
        self._settings = settings
        self._extractor = DocumentExtractor(settings)
        self._chunker = TokenAwareChunker(settings, tokenizer)
        self._embeddings = embeddings

    def process(
        self,
        document_id: str,
        organization_id: str,
        filename: str,
        content: bytes,
        mime_type: str = "application/pdf",
        document_type: str = "trade_document",
        access_labels: list[str] | None = None,
    ) -> DocumentIngestionResult:
        labels = access_labels or ["standard"]
        extracted = self._extractor.extract(filename=filename, content=content, mime_type=mime_type)

        cleaned_pages = [
            ExtractedPage(
                page_number=p.page_number,
                text=clean_text(p.text),
                used_ocr=p.used_ocr,
                ocr_engine=p.ocr_engine,
            )
            for p in extracted.pages
        ]
        full_cleaned = "\n\n".join(p.text for p in cleaned_pages if p.text)
        trade_meta = extract_trade_metadata(full_cleaned)

        chunks = self._chunker.chunk_pages(
            document_id=document_id,
            organization_id=organization_id,
            document_type=document_type,
            pages=cleaned_pages,
            access_labels=labels,
            extra_metadata={"filename": filename},
        )
        vectors = self._embeddings.embed_texts([c.text for c in chunks])
        indexed = [
            IndexedChunkRecord(chunk=chunk, embedding=vec)
            for chunk, vec in zip(chunks, vectors, strict=True)
        ]

        flags = sorted({flag for c in chunks for flag in c.injection_flags})
        return DocumentIngestionResult(
            document_id=document_id,
            organization_id=organization_id,
            filename=filename,
            document_type=document_type,
            page_count=len(cleaned_pages),
            ocr_pages=sum(1 for p in cleaned_pages if p.used_ocr),
            total_tokens=sum(c.token_count for c in chunks),
            extracted_metadata=trade_meta,
            chunks=indexed,
            guardrail_flags=flags,
        )
