from typing import Any

from pydantic import BaseModel, Field

from app.document_processing.embeddings import EmbeddingService


class RAGEvalSample(BaseModel):
    question: str = Field(..., min_length=1)
    answer: str = Field(..., min_length=1)
    contexts: list[str] = Field(default_factory=list)
    ground_truth: str | None = None


class RAGEvalResult(BaseModel):
    faithfulness_score: float
    answer_relevancy_score: float
    context_precision_score: float
    hallucination_risk: str
    evaluator: str
    sample_count: int


def _cosine_sim(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = sum(x * x for x in a) ** 0.5
    nb = sum(y * y for y in b) ** 0.5
    return round(dot / (na * nb), 4) if (na > 0 and nb > 0) else 0.0


class RagasEvaluator:
    """Evaluates RAG faithfulness (hallucination) and retrieval relevance.

    Uses Ragas when an LLM judge is configured, and provides a deterministic
    embedding + lexical grounding evaluator for offline CI/pytest runs.
    """

    def __init__(self, embeddings: EmbeddingService) -> None:
        self._embeddings = embeddings

    def evaluate(self, samples: list[RAGEvalSample], use_ragas_llm: bool = False) -> RAGEvalResult:
        if not samples:
            return RAGEvalResult(
                faithfulness_score=0.0,
                answer_relevancy_score=0.0,
                context_precision_score=0.0,
                hallucination_risk="high",
                evaluator="none",
                sample_count=0,
            )

        if use_ragas_llm:
            try:
                from datasets import Dataset
                from ragas import evaluate as ragas_evaluate
                from ragas.metrics import answer_relevancy, context_precision, faithfulness

                ds = Dataset.from_dict(
                    {
                        "question": [s.question for s in samples],
                        "answer": [s.answer for s in samples],
                        "contexts": [s.contexts for s in samples],
                        "ground_truth": [s.ground_truth or "" for s in samples],
                    }
                )
                result: Any = ragas_evaluate(
                    ds, metrics=[faithfulness, answer_relevancy, context_precision]
                )
                f_score = round(float(result["faithfulness"]), 4)
                r_score = round(float(result["answer_relevancy"]), 4)
                c_score = round(float(result["context_precision"]), 4)
                risk = "low" if f_score >= 0.75 else ("medium" if f_score >= 0.5 else "high")
                return RAGEvalResult(
                    faithfulness_score=f_score,
                    answer_relevancy_score=r_score,
                    context_precision_score=c_score,
                    hallucination_risk=risk,
                    evaluator="ragas",
                    sample_count=len(samples),
                )
            except Exception:
                # Fall through to deterministic evaluator when no OpenAI judge key is configured
                pass

        faithfulness_scores: list[float] = []
        relevancy_scores: list[float] = []
        context_scores: list[float] = []

        for s in samples:
            joined_ctx = " ".join(s.contexts)
            ctx_words = {w.lower().strip(".,:;()[]{}") for w in joined_ctx.split() if len(w) > 3}
            ans_words = {w.lower().strip(".,:;()[]{}") for w in s.answer.split() if len(w) > 3}
            q_words = {w.lower().strip(".,:;()[]{}") for w in s.question.split() if len(w) > 3}

            # Faithfulness: fraction of answer content words supported by retrieved contexts
            faith = len(ans_words & ctx_words) / max(1, len(ans_words))
            faithfulness_scores.append(min(1.0, faith * 1.4))

            # Relevancy: embedding similarity between question and answer
            q_vec, a_vec = self._embeddings.embed_texts([s.question, s.answer])
            relevancy_scores.append(max(0.0, _cosine_sim(q_vec, a_vec)))

            # Context precision: overlap of question terms in retrieved contexts
            ctx_prec = len(q_words & ctx_words) / max(1, len(q_words))
            context_scores.append(min(1.0, ctx_prec * 1.2))

        avg_f = round(sum(faithfulness_scores) / len(samples), 4)
        avg_r = round(sum(relevancy_scores) / len(samples), 4)
        avg_c = round(sum(context_scores) / len(samples), 4)
        risk = "low" if avg_f >= 0.7 else ("medium" if avg_f >= 0.45 else "high")

        return RAGEvalResult(
            faithfulness_score=avg_f,
            answer_relevancy_score=avg_r,
            context_precision_score=avg_c,
            hallucination_risk=risk,
            evaluator="deterministic_grounding",
            sample_count=len(samples),
        )
