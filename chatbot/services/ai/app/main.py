import uuid
from typing import Any

from fastapi import Depends, FastAPI, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ValidationError

from app.core.config import Settings, get_settings
from app.core.logging import correlation_id_ctx, get_logger
from app.document_processing.embeddings import EmbeddingService
from app.document_processing.pipeline import DocumentIntelligencePipeline
from app.evaluation.ragas_eval import RagasEvaluator, RAGEvalResult, RAGEvalSample
from app.llm.inference_router import InferenceRouter
from app.llm.tokenizer import ModelTokenizer
from app.rag.retrieval_client import InMemoryScopedVectorStore, RetrievalCoordinator
from app.security.audit import AIAuditRecord, audit_logger
from app.security.internal_auth import CallerContext, verify_internal_caller
from app.security.rate_limiter import UsageLimiter
from app.security.tool_registry import ToolPermissionError, execute_allowlisted_tool
from app.workflows.agent_router import AgentChatRequest, AgentRouter
from app.workflows.audit_graph import (
    DocumentAuditWorkflow,
    PacketAuditRequest,
    PacketAuditResponse,
)
from app.workflows.rag_graph import RAGQueryResponse, RAGWorkflow

logger = get_logger("clearport.ai.api")


class ServiceContainer:
    """Composition root for the Clearport AI FastAPI service."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.tokenizer = ModelTokenizer(settings)
        self.embeddings = EmbeddingService(settings)
        self.vector_store = InMemoryScopedVectorStore()
        self.retrieval = RetrievalCoordinator(settings, self.vector_store)
        self.router = InferenceRouter(settings, self.tokenizer)
        self.limiter = UsageLimiter(settings)
        self.doc_pipeline = DocumentIntelligencePipeline(settings, self.tokenizer, self.embeddings)
        self.rag_workflow = RAGWorkflow(
            settings=settings,
            tokenizer=self.tokenizer,
            embeddings=self.embeddings,
            retrieval=self.retrieval,
            router=self.router,
            limiter=self.limiter,
        )
        self.audit_workflow = DocumentAuditWorkflow(self.limiter)
        self.agent_router = AgentRouter(self.rag_workflow)
        self.evaluator = RagasEvaluator(self.embeddings)


_container: ServiceContainer | None = None


def get_container(settings: Settings = Depends(get_settings)) -> ServiceContainer:
    global _container
    if _container is None:
        _container = ServiceContainer(settings)
    return _container


def reset_container_for_tests(settings: Settings | None = None) -> ServiceContainer:
    global _container
    resolved = settings or get_settings()
    _container = ServiceContainer(resolved)
    app.dependency_overrides[get_settings] = lambda: resolved
    audit_logger.clear()
    return _container


app = FastAPI(
    title="Clearport AI Service",
    version="0.1.0",
    description="Independent Python FastAPI service for RAG, OCR, Document Intelligence, and AI Guardrails.",
)


@app.middleware("http")
async def correlation_middleware(request: Request, call_next: Any) -> Any:
    cid = request.headers.get("X-Correlation-ID") or f"cid-{uuid.uuid4().hex[:12]}"
    token = correlation_id_ctx.set(cid)
    try:
        response = await call_next(request)
        response.headers["X-Correlation-ID"] = cid
        return response
    finally:
        correlation_id_ctx.reset(token)


class RAGQueryRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=4000)
    document_ids: list[str] | None = None
    use_remote_backend: bool = False


class ToolExecuteRequest(BaseModel):
    tool_name: str = Field(..., min_length=1, max_length=100)
    arguments: dict[str, Any] = Field(default_factory=dict)


class EvaluateRAGRequest(BaseModel):
    samples: list[RAGEvalSample] = Field(..., min_length=1)
    use_ragas_llm: bool = False


class DocumentIngestResponse(BaseModel):
    document_id: str
    organization_id: str
    filename: str
    page_count: int
    ocr_pages: int
    chunk_count: int
    total_tokens: int
    extracted_metadata: dict[str, Any]
    guardrail_flags: list[str]


@app.get("/health")
async def health(settings: Settings = Depends(get_settings)) -> dict[str, str]:
    return {
        "status": "ok",
        "service": settings.app_name,
        "llm_backend": settings.llm_backend,
        "embedding_backend": settings.embedding_backend,
    }


@app.post("/api/v1/documents/ingest", response_model=DocumentIngestResponse)
async def ingest_document(
    document_id: str = Form(...),
    document_type: str = Form(default="trade_document"),
    access_labels: str = Form(default="standard"),
    file: UploadFile = File(...),
    caller: CallerContext = Depends(verify_internal_caller),
    container: ServiceContainer = Depends(get_container),
) -> DocumentIngestResponse:
    container.limiter.check_and_consume_request(caller.user_id, caller.organization_id)
    content = await file.read()
    if not content:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded file is empty.")

    labels = [lbl.strip() for lbl in access_labels.split(",") if lbl.strip()] or ["standard"]
    result = container.doc_pipeline.process(
        document_id=document_id,
        organization_id=caller.organization_id,
        filename=file.filename or "document.txt",
        content=content,
        mime_type=file.content_type or "application/octet-stream",
        document_type=document_type,
        access_labels=labels,
    )
    chunk_count = container.vector_store.upsert_ingestion(result)
    audit_logger.record(
        AIAuditRecord(
            correlation_id=caller.correlation_id,
            user_id=caller.user_id,
            organization_id=caller.organization_id,
            workflow="document_ingest",
            prompt_version="n/a",
            model_name=container.settings.embedding_model_name,
            llm_backend=container.settings.embedding_backend,
            input_tokens=result.total_tokens,
            retrieved_doc_ids=[document_id],
            guardrail_flags=result.guardrail_flags,
        )
    )
    return DocumentIngestResponse(
        document_id=result.document_id,
        organization_id=result.organization_id,
        filename=result.filename,
        page_count=result.page_count,
        ocr_pages=result.ocr_pages,
        chunk_count=chunk_count,
        total_tokens=result.total_tokens,
        extracted_metadata=result.extracted_metadata,
        guardrail_flags=result.guardrail_flags,
    )


@app.post("/api/v1/rag/query", response_model=RAGQueryResponse)
async def rag_query(
    body: RAGQueryRequest,
    caller: CallerContext = Depends(verify_internal_caller),
    container: ServiceContainer = Depends(get_container),
) -> RAGQueryResponse:
    return await container.rag_workflow.run(
        caller=caller,
        query=body.query,
        prompt_name="rag_qa",
        document_ids=body.document_ids,
        use_remote_backend=body.use_remote_backend,
    )


@app.post("/api/v1/audit/packet", response_model=PacketAuditResponse)
async def audit_packet(
    body: PacketAuditRequest,
    caller: CallerContext = Depends(verify_internal_caller),
    container: ServiceContainer = Depends(get_container),
) -> PacketAuditResponse:
    return await container.audit_workflow.run(caller=caller, req=body)


@app.post("/api/v1/agents/chat", response_model=RAGQueryResponse)
async def agent_chat(
    body: AgentChatRequest,
    caller: CallerContext = Depends(verify_internal_caller),
    container: ServiceContainer = Depends(get_container),
) -> RAGQueryResponse:
    return await container.agent_router.chat(caller=caller, req=body)


@app.post("/api/v1/tools/execute")
async def execute_tool(
    body: ToolExecuteRequest,
    caller: CallerContext = Depends(verify_internal_caller),
    container: ServiceContainer = Depends(get_container),
) -> JSONResponse:
    container.limiter.check_and_consume_request(caller.user_id, caller.organization_id)
    try:
        output = execute_allowlisted_tool(body.tool_name, body.arguments)
        return JSONResponse(status_code=200, content={"tool": body.tool_name, "result": output})
    except ToolPermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc)) from exc
    except ValidationError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=exc.errors()
        ) from exc


@app.post("/api/v1/evaluate/rag", response_model=RAGEvalResult)
async def evaluate_rag(
    body: EvaluateRAGRequest,
    caller: CallerContext = Depends(verify_internal_caller),
    container: ServiceContainer = Depends(get_container),
) -> RAGEvalResult:
    container.limiter.check_and_consume_request(caller.user_id, caller.organization_id)
    return container.evaluator.evaluate(body.samples, use_ragas_llm=body.use_ragas_llm)


@app.get("/api/v1/audit/logs")
async def get_audit_logs(
    limit: int = 50,
    caller: CallerContext = Depends(verify_internal_caller),
) -> dict[str, Any]:
    # Strictly scoped to caller.organization_id (never cross-tenant)
    records = audit_logger.recent(organization_id=caller.organization_id, limit=limit)
    return {
        "organization_id": caller.organization_id,
        "count": len(records),
        "records": [r.model_dump() for r in records],
    }
