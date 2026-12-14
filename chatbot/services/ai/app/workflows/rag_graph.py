import time
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from app.core.config import Settings
from app.document_processing.embeddings import EmbeddingService
from app.llm.inference_router import InferenceRouter
from app.llm.provider_adapter import LLMRequest
from app.llm.tokenizer import ModelTokenizer
from app.prompts.registry import get_prompt
from app.rag.citation_verifier import verify_citations
from app.rag.context_builder import CitationSource, build_context_within_budget
from app.rag.reranker import filter_and_rerank
from app.rag.retrieval_client import RetrievalCoordinator, RetrievedChunk
from app.security.audit import AIAuditRecord, audit_logger
from app.security.internal_auth import CallerContext
from app.security.output_validator import validate_ai_output
from app.security.prompt_injection import scan_and_sanitize_untrusted
from app.security.rate_limiter import UsageLimiter


class RAGState(TypedDict, total=False):
    caller: CallerContext
    query: str
    sanitized_query: str
    prompt_name: str
    prompt_version: str
    document_ids: list[str] | None
    use_remote_backend: bool
    query_tokens: int
    query_embedding: list[float]
    retrieved_chunks: list[RetrievedChunk]
    reranked_chunks: list[RetrievedChunk]
    context_text: str
    sources: list[CitationSource]
    context_tokens: int
    raw_answer: str
    validated_answer: str
    requires_human_approval: bool
    approval_reason: str | None
    verified_citations: list[str]
    guardrail_flags: list[str]
    model_name: str
    llm_backend: str
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: float
    started_at: float
    latency_ms: float


class RAGQueryResponse(BaseModel):
    answer: str
    sources: list[CitationSource] = Field(default_factory=list)
    verified_citations: list[str] = Field(default_factory=list)
    requires_human_approval: bool = False
    approval_reason: str | None = None
    guardrail_flags: list[str] = Field(default_factory=list)
    prompt_version: str
    model_name: str
    llm_backend: str
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: float
    latency_ms: float


class RAGWorkflow:
    """LangGraph-orchestrated RAG pipeline matching RAG_query_flow.png."""

    def __init__(
        self,
        settings: Settings,
        tokenizer: ModelTokenizer,
        embeddings: EmbeddingService,
        retrieval: RetrievalCoordinator,
        router: InferenceRouter,
        limiter: UsageLimiter,
    ) -> None:
        self._settings = settings
        self._tokenizer = tokenizer
        self._embeddings = embeddings
        self._retrieval = retrieval
        self._router = router
        self._limiter = limiter
        self._graph = self._build_graph()

    def _build_graph(self) -> Any:
        graph = StateGraph(RAGState)
        graph.add_node("authorize_and_sanitize", self._node_authorize_and_sanitize)
        graph.add_node("tokenize_and_embed", self._node_tokenize_and_embed)
        graph.add_node("retrieve_scoped", self._node_retrieve_scoped)
        graph.add_node("rerank_and_build_context", self._node_rerank_and_build_context)
        graph.add_node("generate_response", self._node_generate_response)
        graph.add_node("validate_and_verify", self._node_validate_and_verify)
        graph.add_node("audit_and_track_cost", self._node_audit_and_track_cost)

        graph.add_edge(START, "authorize_and_sanitize")
        graph.add_edge("authorize_and_sanitize", "tokenize_and_embed")
        graph.add_edge("tokenize_and_embed", "retrieve_scoped")
        graph.add_edge("retrieve_scoped", "rerank_and_build_context")
        graph.add_edge("rerank_and_build_context", "generate_response")
        graph.add_edge("generate_response", "validate_and_verify")
        graph.add_edge("validate_and_verify", "audit_and_track_cost")
        graph.add_edge("audit_and_track_cost", END)
        return graph.compile()

    async def _node_authorize_and_sanitize(self, state: RAGState) -> dict[str, Any]:
        caller = state["caller"]
        self._limiter.check_and_consume_request(caller.user_id, caller.organization_id)
        sanitized = scan_and_sanitize_untrusted(state["query"])
        prompt = get_prompt(state.get("prompt_name", "rag_qa"))
        return {
            "sanitized_query": sanitized.sanitized_text,
            "guardrail_flags": list(sanitized.detected_flags),
            "prompt_version": prompt.version,
        }

    async def _node_tokenize_and_embed(self, state: RAGState) -> dict[str, Any]:
        q = state["sanitized_query"]
        q_tokens = self._tokenizer.count_tokens(q)
        q_emb = self._embeddings.embed_query(q)
        return {"query_tokens": q_tokens, "query_embedding": q_emb}

    async def _node_retrieve_scoped(self, state: RAGState) -> dict[str, Any]:
        chunks = await self._retrieval.retrieve(
            caller=state["caller"],
            query_text=state["sanitized_query"],
            query_embedding=state["query_embedding"],
            top_k=self._settings.retrieval_top_k,
            document_ids=state.get("document_ids"),
            use_remote_backend=state.get("use_remote_backend", False),
        )
        return {"retrieved_chunks": chunks}

    async def _node_rerank_and_build_context(self, state: RAGState) -> dict[str, Any]:
        reranked = filter_and_rerank(
            chunks=state.get("retrieved_chunks", []),
            query=state["sanitized_query"],
            min_score=self._settings.retrieval_min_score,
            max_chunks=5,
        )
        # Reserve budget for system prompt + query + output tokens
        available_budget = max(
            512,
            self._settings.llm_max_context_tokens
            - self._settings.llm_max_output_tokens
            - state.get("query_tokens", 0)
            - 400,
        )
        built = build_context_within_budget(reranked, self._tokenizer, available_budget)
        return {
            "reranked_chunks": reranked,
            "context_text": built.context_text,
            "sources": built.sources,
            "context_tokens": built.total_context_tokens,
        }

    async def _node_generate_response(self, state: RAGState) -> dict[str, Any]:
        prompt = get_prompt(state.get("prompt_name", "rag_qa"))
        ctx = state.get("context_text", "")
        user_msg = (
            f"Question: {state['sanitized_query']}\n\n"
            f"Authorized Retrieved Context:\n{ctx if ctx else '(No matching documents found.)'}"
        )
        resp = await self._router.route_and_generate(
            LLMRequest(
                system_prompt=prompt.system_prompt,
                user_prompt=user_msg,
                temperature=self._settings.llm_temperature,
                max_output_tokens=self._settings.llm_max_output_tokens,
                workflow=prompt.name,
            )
        )
        return {
            "raw_answer": resp.text,
            "model_name": resp.model_name,
            "llm_backend": resp.backend,
            "input_tokens": resp.input_tokens,
            "output_tokens": resp.output_tokens,
            "estimated_cost_usd": resp.estimated_cost_usd,
        }

    async def _node_validate_and_verify(self, state: RAGState) -> dict[str, Any]:
        sources = state.get("sources", [])
        cite_check = verify_citations(state["raw_answer"], sources)
        out_check = validate_ai_output(
            answer=state["raw_answer"],
            has_citations=cite_check.has_valid_citations,
        )
        flags = list(state.get("guardrail_flags", []))
        flags.extend(out_check.validation_warnings)
        return {
            "validated_answer": out_check.sanitized_answer,
            "requires_human_approval": out_check.requires_human_approval,
            "approval_reason": out_check.approval_reason,
            "verified_citations": cite_check.verified_source_ids,
            "guardrail_flags": sorted(set(flags)),
        }

    async def _node_audit_and_track_cost(self, state: RAGState) -> dict[str, Any]:
        caller = state["caller"]
        total_tokens = state.get("input_tokens", 0) + state.get("output_tokens", 0)
        self._limiter.record_tokens(caller.user_id, caller.organization_id, total_tokens)
        latency_ms = round((time.perf_counter() - state["started_at"]) * 1000, 2)

        doc_ids = sorted({s.document_id for s in state.get("sources", [])})
        audit_logger.record(
            AIAuditRecord(
                correlation_id=caller.correlation_id,
                user_id=caller.user_id,
                organization_id=caller.organization_id,
                workflow=state.get("prompt_name", "rag_qa"),
                prompt_version=state.get("prompt_version", "1.0.0"),
                model_name=state.get("model_name", self._settings.llm_model_name),
                llm_backend=state.get("llm_backend", self._settings.llm_backend),
                input_tokens=state.get("input_tokens", 0),
                output_tokens=state.get("output_tokens", 0),
                estimated_cost_usd=state.get("estimated_cost_usd", 0.0),
                latency_ms=latency_ms,
                retrieved_doc_ids=doc_ids,
                guardrail_flags=state.get("guardrail_flags", []),
                requires_human_approval=state.get("requires_human_approval", False),
            )
        )
        return {"latency_ms": latency_ms}

    async def run(
        self,
        caller: CallerContext,
        query: str,
        prompt_name: str = "rag_qa",
        document_ids: list[str] | None = None,
        use_remote_backend: bool = False,
    ) -> RAGQueryResponse:
        final_state: RAGState = await self._graph.ainvoke(
            {
                "caller": caller,
                "query": query,
                "prompt_name": prompt_name,
                "document_ids": document_ids,
                "use_remote_backend": use_remote_backend,
                "started_at": time.perf_counter(),
            }
        )
        return RAGQueryResponse(
            answer=final_state["validated_answer"],
            sources=final_state.get("sources", []),
            verified_citations=final_state.get("verified_citations", []),
            requires_human_approval=final_state.get("requires_human_approval", False),
            approval_reason=final_state.get("approval_reason"),
            guardrail_flags=final_state.get("guardrail_flags", []),
            prompt_version=final_state.get("prompt_version", "1.0.0"),
            model_name=final_state.get("model_name", self._settings.llm_model_name),
            llm_backend=final_state.get("llm_backend", self._settings.llm_backend),
            input_tokens=final_state.get("input_tokens", 0),
            output_tokens=final_state.get("output_tokens", 0),
            estimated_cost_usd=final_state.get("estimated_cost_usd", 0.0),
            latency_ms=final_state.get("latency_ms", 0.0),
        )
