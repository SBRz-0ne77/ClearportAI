import re

from pydantic import BaseModel, Field

SENSITIVE_ACTION_KEYWORDS = re.compile(
    r"(?i)\b(amend\s+l/?c|submit\s+customs|reclassify\s+hs|reroute\s+shipment|"
    r"re-route|wire\s+transfer|release\s+cargo|approve\s+payment|file\s+entry)\b"
)

LEAKED_INTERNAL_PATTERNS = re.compile(
    r"(?i)(x-internal-service-token|internal_service_secret|<untrusted_document_content)"
)


class OutputValidationResult(BaseModel):
    """Validation result for AI-generated outputs before returning or acting on them."""

    is_valid: bool
    sanitized_answer: str
    requires_human_approval: bool = False
    approval_reason: str | None = None
    validation_warnings: list[str] = Field(default_factory=list)


def validate_ai_output(
    answer: str,
    action_type: str | None = None,
    has_citations: bool = True,
) -> OutputValidationResult:
    """Validate AI output, strip leaked internal markers, and flag sensitive actions."""
    warnings: list[str] = []
    cleaned = answer.strip()

    if not cleaned:
        return OutputValidationResult(
            is_valid=False,
            sanitized_answer="Unable to produce a validated response.",
            requires_human_approval=True,
            approval_reason="Empty model response.",
            validation_warnings=["empty_response"],
        )

    if LEAKED_INTERNAL_PATTERNS.search(cleaned):
        warnings.append("internal_marker_redacted")
        cleaned = LEAKED_INTERNAL_PATTERNS.sub("[REDACTED]", cleaned)

    requires_approval = False
    approval_reason: str | None = None

    sensitive_actions = {
        "lc_amendment",
        "customs_reclassification",
        "shipment_reroute",
        "financial_settlement",
        "regulatory_filing",
    }
    if action_type in sensitive_actions or SENSITIVE_ACTION_KEYWORDS.search(cleaned):
        requires_approval = True
        approval_reason = (
            "Sensitive trade, financial, or regulatory action requires explicit human approval "
            "before execution."
        )

    if not has_citations:
        warnings.append("ungrounded_no_citations")

    return OutputValidationResult(
        is_valid=True,
        sanitized_answer=cleaned,
        requires_human_approval=requires_approval,
        approval_reason=approval_reason,
        validation_warnings=warnings,
    )
