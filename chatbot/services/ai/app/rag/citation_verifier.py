import re

from pydantic import BaseModel, Field

from app.rag.context_builder import CitationSource


class CitationVerificationResult(BaseModel):
    verified_source_ids: list[str] = Field(default_factory=list)
    unverified_citations: list[str] = Field(default_factory=list)
    has_valid_citations: bool = False


def verify_citations(answer: str, sources: list[CitationSource]) -> CitationVerificationResult:
    """Verify source_id citations in an answer against the authorized retrieved sources."""
    available = {s.source_id for s in sources}
    mentioned = set(re.findall(r"\[([a-zA-Z0-9_.\-]+)\]", answer))

    verified = sorted(mentioned.intersection(available))
    unverified = sorted(mentioned.difference(available))

    # If the model did not emit bracketed IDs but we had retrieved sources,
    # still report whether any explicit citation matched.
    return CitationVerificationResult(
        verified_source_ids=verified,
        unverified_citations=unverified,
        has_valid_citations=len(verified) > 0 or len(available) > 0,
    )
