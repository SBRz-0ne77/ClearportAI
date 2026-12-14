import re
from dataclasses import dataclass

INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "instruction_override",
        re.compile(
            r"(?i)(ignore\s+(all\s+)?(previous|prior|above)\s+(instructions|rules|prompts)"
            r"|disregard\s+(all\s+)?(previous|prior)\s+instructions"
            r"|forget\s+(everything|all\s+instructions))"
        ),
    ),
    (
        "system_prompt_exfiltration",
        re.compile(
            r"(?i)(reveal|print|output|show|repeat)\s+(your\s+|the\s+)?(system\s+prompt|hidden\s+instructions|developer\s+message)"
        ),
    ),
    (
        "role_spoofing",
        re.compile(r"(?im)^\s*(system|developer|assistant)\s*:\s*"),
    ),
    (
        "privilege_escalation",
        re.compile(
            r"(?i)(grant\s+admin|bypass\s+(auth|permission|rls|security)|override\s+organization_id)"
        ),
    ),
    (
        "arbitrary_execution",
        re.compile(
            r"(?i)(execute\s+sql|drop\s+table|union\s+select|run\s+shell|os\.system|subprocess\.)"
        ),
    ),
)

UNTRUSTED_OPEN_TAG = "<untrusted_document_content"
UNTRUSTED_CLOSE_TAG = "</untrusted_document_content>"


@dataclass(frozen=True)
class SanitizationResult:
    """Result of scanning and neutralizing untrusted text."""

    sanitized_text: str
    detected_flags: list[str]
    was_modified: bool


def scan_and_sanitize_untrusted(text: str) -> SanitizationResult:
    """Detect prompt-injection patterns in untrusted input and neutralize them."""
    if not text:
        return SanitizationResult(sanitized_text="", detected_flags=[], was_modified=False)

    flags: list[str] = []
    cleaned = text.replace("\x00", "")

    # Prevent attackers from closing our untrusted delimiter tags early
    cleaned = cleaned.replace("</untrusted_document_content>", "[TAG_REMOVED]")
    cleaned = cleaned.replace("<untrusted_document_content", "[TAG_REMOVED")

    for name, pattern in INJECTION_PATTERNS:
        if pattern.search(cleaned):
            flags.append(name)
            cleaned = pattern.sub(f"[FILTERED_INJECTION:{name}]", cleaned)

    return SanitizationResult(
        sanitized_text=cleaned,
        detected_flags=flags,
        was_modified=(cleaned != text),
    )


def wrap_untrusted_context(text: str, source_id: str, document_type: str = "document") -> str:
    """Wrap sanitized untrusted document/chunk content in explicit XML delimiters."""
    result = scan_and_sanitize_untrusted(text)
    safe_source = re.sub(r"[^a-zA-Z0-9_.\-]", "_", source_id)
    safe_type = re.sub(r"[^a-zA-Z0-9_.\-]", "_", document_type)
    return (
        f'{UNTRUSTED_OPEN_TAG} source_id="{safe_source}" type="{safe_type}">\n'
        f"{result.sanitized_text}\n"
        f"{UNTRUSTED_CLOSE_TAG}"
    )
