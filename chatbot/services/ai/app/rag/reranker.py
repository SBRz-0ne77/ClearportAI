from app.rag.retrieval_client import RetrievedChunk


def filter_and_rerank(
    chunks: list[RetrievedChunk],
    query: str,
    min_score: float = 0.15,
    max_chunks: int = 5,
) -> list[RetrievedChunk]:
    """Filter low-relevance chunks and rerank using lexical + semantic hybrid boost."""
    query_terms = {t.lower() for t in query.split() if len(t) > 2}
    reranked: list[RetrievedChunk] = []

    for chunk in chunks:
        text_lower = chunk.text.lower()
        overlap = sum(1 for term in query_terms if term in text_lower)
        lexical_boost = min(0.25, overlap * 0.05)
        combined_score = round(chunk.score + lexical_boost, 4)
        if combined_score >= min_score or chunk.score >= min_score:
            reranked.append(chunk.model_copy(update={"score": combined_score}))

    reranked.sort(key=lambda c: c.score, reverse=True)
    return reranked[:max_chunks]
