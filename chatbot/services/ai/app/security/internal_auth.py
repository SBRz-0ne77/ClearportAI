import hmac

from fastapi import Depends, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.core.config import Settings, get_settings


class CallerContext(BaseModel):
    """Deterministic caller identity and permissions passed from the Express Gateway.

    The LLM never determines or mutates these permissions.
    """

    user_id: str = Field(..., min_length=1)
    organization_id: str = Field(..., min_length=1)
    roles: list[str] = Field(default_factory=list)
    access_labels: list[str] = Field(default_factory=lambda: ["standard"])
    correlation_id: str = "req-unknown"
    is_service_worker: bool = False


async def verify_internal_caller(
    x_internal_service_token: str | None = Header(default=None),
    x_user_id: str | None = Header(default=None),
    x_organization_id: str | None = Header(default=None),
    x_user_roles: str | None = Header(default=None),
    x_access_labels: str | None = Header(default=None),
    x_correlation_id: str | None = Header(default=None),
    x_service_worker: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> CallerContext:
    """Verify internal service-to-service token and extract deterministic caller context."""
    if settings.require_internal_auth and (
        not x_internal_service_token
        or not hmac.compare_digest(x_internal_service_token, settings.internal_service_secret)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing internal service authentication token.",
        )

    if not x_user_id or not x_organization_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Deterministic user_id and organization_id headers are required.",
        )

    roles = [r.strip() for r in (x_user_roles or "").split(",") if r.strip()]
    labels = [lbl.strip() for lbl in (x_access_labels or "standard").split(",") if lbl.strip()]

    return CallerContext(
        user_id=x_user_id.strip(),
        organization_id=x_organization_id.strip(),
        roles=roles,
        access_labels=labels,
        correlation_id=(x_correlation_id or "req-unknown").strip(),
        is_service_worker=(x_service_worker or "").lower() == "true",
    )
