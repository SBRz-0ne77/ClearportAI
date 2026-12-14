from typing import Literal

from pydantic import BaseModel, Field

from app.security.internal_auth import CallerContext
from app.workflows.rag_graph import RAGQueryResponse, RAGWorkflow

AgentSlug = Literal[
    "lc-auditor",
    "hs-tariff-classifier",
    "port-delay-forecaster",
    "cost-optimizer",
]


class AgentChatRequest(BaseModel):
    agent: AgentSlug
    message: str = Field(..., min_length=1, max_length=4000)
    document_ids: list[str] | None = None
    use_remote_backend: bool = False


class AgentRouter:
    """Dispatches requests to Clearport AI's 4 specialized trade compliance agents."""

    def __init__(self, rag_workflow: RAGWorkflow) -> None:
        self._rag = rag_workflow

    async def chat(self, caller: CallerContext, req: AgentChatRequest) -> RAGQueryResponse:
        return await self._rag.run(
            caller=caller,
            query=req.message,
            prompt_name=req.agent,
            document_ids=req.document_ids,
            use_remote_backend=req.use_remote_backend,
        )
