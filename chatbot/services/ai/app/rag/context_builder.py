from pydantic import BaseModel, Field

from app.llm.tokenizer import ModelTokenizer
from app.rag.retrieval_client import RetrievedChunk
from app.security.prompt_injection import wrap_untrusted_context


class CitationSource(BaseModel):
    source_id: str
    document_id: str
    page_number: int
    document_type: str
    score: float


class BuiltContext(BaseModel):
    context_text: str
    sources: list[CitationSource] = Field(default_factory=list)
    total_context_tokens: int = 0
    truncated: bool = False


def build_context_within_budget(
    chunks: list[RetrievedChunk],
    tokenizer: ModelTokenizer,
    max_context_tokens: int,
) -> BuiltContext:
    """Pack retrieved chunks into the LLM context window with untrusted delimiters."""
    sections: list[str] = []
    sources: list[CitationSource] = []
    used_tokens = 0
    truncated = False

    for chunk in chunks:
        wrapped = wrap_untrusted_context(
            text=chunk.text,
            source_id=chunk.chunk_id,
            document_type=chunk.document_type,
        )
        tok_count = tokenizer.count_tokens(wrapped)
        if used_tokens + tok_count > max_context_tokens:
            truncated = True
            break

        sections.append(wrapped)
        used_tokens += tok_count
        sources.append(
            CitationSource(
                source_id=chunk.chunk_id,
                document_id=chunk.document_id,
                page_number=chunk.page_number,
                document_type=chunk.document_type,
                score=chunk.score,
            )
        )

    return BuiltContext(
        context_text="\n\n".join(sections),
        sources=sources,
        total_context_tokens=used_tokens,
        truncated=truncated,
    )
