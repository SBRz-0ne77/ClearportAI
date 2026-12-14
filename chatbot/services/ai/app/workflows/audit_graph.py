import time
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph
from pydantic import BaseModel, Field

from app.security.audit import AIAuditRecord, audit_logger
from app.security.internal_auth import CallerContext
from app.security.prompt_injection import scan_and_sanitize_untrusted
from app.security.rate_limiter import UsageLimiter
from app.security.tool_registry import execute_allowlisted_tool


class PacketAuditRequest(BaseModel):
    shipment_id: str = Field(..., min_length=2, max_length=64)
    lc_field_45a: str = Field(..., min_length=1, max_length=4000)
    invoice_description: str = Field(..., min_length=1, max_length=4000)
    lc_latest_shipment_date: str | None = None
    bl_shipment_date: str | None = None
    packing_list_gross_weight_kg: float | None = Field(default=None, ge=0)
    bl_gross_weight_kg: float | None = Field(default=None, ge=0)
    product_description: str = Field(..., min_length=2, max_length=1000)
    declared_hs_code: str | None = Field(default=None, pattern=r"^\d{4}\.\d{2}\.\d{2}$")


class PacketAuditResponse(BaseModel):
    shipment_id: str
    discrepancy_count: int
    discrepancies: list[dict[str, str]]
    hs_classification: dict[str, Any]
    corrected_invoice_description: str
    requires_human_approval: bool = True
    approval_reason: str
    guardrail_flags: list[str] = Field(default_factory=list)
    latency_ms: float


class AuditGraphState(TypedDict, total=False):
    caller: CallerContext
    req: PacketAuditRequest
    sanitized_45a: str
    sanitized_invoice: str
    sanitized_product: str
    guardrail_flags: list[str]
    ucp_result: dict[str, Any]
    hs_result: dict[str, Any]
    corrected_draft: str
    started_at: float
    latency_ms: float


class DocumentAuditWorkflow:
    """4-step LangGraph workflow matching Clearport AI's Document Audit UI."""

    def __init__(self, limiter: UsageLimiter) -> None:
        self._limiter = limiter
        self._graph = self._build_graph()

    def _build_graph(self) -> Any:
        graph = StateGraph(AuditGraphState)
        graph.add_node("extract_line_items", self._node_extract_and_sanitize)
        graph.add_node("check_ucp600_rules", self._node_check_ucp600)
        graph.add_node("check_hs_codes", self._node_check_hs_codes)
        graph.add_node("draft_corrections", self._node_draft_corrections)

        graph.add_edge(START, "extract_line_items")
        graph.add_edge("extract_line_items", "check_ucp600_rules")
        graph.add_edge("check_ucp600_rules", "check_hs_codes")
        graph.add_edge("check_hs_codes", "draft_corrections")
        graph.add_edge("draft_corrections", END)
        return graph.compile()

    async def _node_extract_and_sanitize(self, state: AuditGraphState) -> dict[str, Any]:
        caller = state["caller"]
        self._limiter.check_and_consume_request(caller.user_id, caller.organization_id)
        req = state["req"]
        s45a = scan_and_sanitize_untrusted(req.lc_field_45a)
        sinv = scan_and_sanitize_untrusted(req.invoice_description)
        sprod = scan_and_sanitize_untrusted(req.product_description)
        flags = sorted(set(s45a.detected_flags + sinv.detected_flags + sprod.detected_flags))
        return {
            "sanitized_45a": s45a.sanitized_text,
            "sanitized_invoice": sinv.sanitized_text,
            "sanitized_product": sprod.sanitized_text,
            "guardrail_flags": flags,
        }

    async def _node_check_ucp600(self, state: AuditGraphState) -> dict[str, Any]:
        req = state["req"]
        result = execute_allowlisted_tool(
            "lc_ucp600_check",
            {
                "lc_field_45a": state["sanitized_45a"],
                "invoice_description": state["sanitized_invoice"],
                "lc_latest_shipment_date": req.lc_latest_shipment_date,
                "bl_shipment_date": req.bl_shipment_date,
                "packing_list_gross_weight_kg": req.packing_list_gross_weight_kg,
                "bl_gross_weight_kg": req.bl_gross_weight_kg,
            },
        )
        return {"ucp_result": result}

    async def _node_check_hs_codes(self, state: AuditGraphState) -> dict[str, Any]:
        req = state["req"]
        result = execute_allowlisted_tool(
            "hs_tariff_lookup",
            {
                "product_description": state["sanitized_product"],
                "declared_hs_code": req.declared_hs_code,
            },
        )
        return {"hs_result": result}

    async def _node_draft_corrections(self, state: AuditGraphState) -> dict[str, Any]:
        caller = state["caller"]
        latency_ms = round((time.perf_counter() - state["started_at"]) * 1000, 2)
        audit_logger.record(
            AIAuditRecord(
                correlation_id=caller.correlation_id,
                user_id=caller.user_id,
                organization_id=caller.organization_id,
                workflow="document_packet_audit",
                prompt_version="1.0.0",
                model_name="deterministic_rules_v1",
                llm_backend="allowlisted_tools",
                latency_ms=latency_ms,
                guardrail_flags=state.get("guardrail_flags", []),
                requires_human_approval=True,
            )
        )
        return {
            "corrected_draft": state["sanitized_45a"],
            "latency_ms": latency_ms,
        }

    async def run(self, caller: CallerContext, req: PacketAuditRequest) -> PacketAuditResponse:
        final_state: AuditGraphState = await self._graph.ainvoke(
            {
                "caller": caller,
                "req": req,
                "started_at": time.perf_counter(),
            }
        )
        ucp = final_state["ucp_result"]
        return PacketAuditResponse(
            shipment_id=req.shipment_id,
            discrepancy_count=ucp["discrepancy_count"],
            discrepancies=ucp["discrepancies"],
            hs_classification=final_state["hs_result"],
            corrected_invoice_description=final_state["corrected_draft"],
            requires_human_approval=True,
            approval_reason=(
                "Trade compliance corrections, L/C amendments, and HS reclassifications "
                "require human approval before submission."
            ),
            guardrail_flags=final_state.get("guardrail_flags", []),
            latency_ms=final_state.get("latency_ms", 0.0),
        )
