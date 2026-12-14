from datetime import UTC, datetime
from threading import Lock

from pydantic import BaseModel, Field

from app.core.logging import get_logger

logger = get_logger("clearport.ai.audit")


class AIAuditRecord(BaseModel):
    """Audit metadata for AI requests/responses without storing sensitive document contents."""

    timestamp_utc: str = Field(default_factory=lambda: datetime.now(UTC).isoformat())
    correlation_id: str
    user_id: str
    organization_id: str
    workflow: str
    prompt_version: str
    model_name: str
    llm_backend: str
    input_tokens: int = 0
    output_tokens: int = 0
    estimated_cost_usd: float = 0.0
    latency_ms: float = 0.0
    retrieved_doc_ids: list[str] = Field(default_factory=list)
    guardrail_flags: list[str] = Field(default_factory=list)
    requires_human_approval: bool = False
    status: str = "success"


class AuditLogger:
    """Records AI audit metadata in structured logs and an in-memory buffer."""

    def __init__(self) -> None:
        self._lock = Lock()
        self._records: list[AIAuditRecord] = []

    def record(self, entry: AIAuditRecord) -> None:
        with self._lock:
            self._records.append(entry)
            if len(self._records) > 1000:
                self._records = self._records[-1000:]

        # Log only metadata—never raw document text or full prompts/answers
        logger.info(
            "ai_audit_event",
            extra={"extra_data": entry.model_dump()},
        )

    def recent(self, organization_id: str | None = None, limit: int = 50) -> list[AIAuditRecord]:
        with self._lock:
            items = self._records
            if organization_id:
                items = [r for r in items if r.organization_id == organization_id]
            return list(items[-limit:])

    def clear(self) -> None:
        with self._lock:
            self._records.clear()


audit_logger = AuditLogger()
