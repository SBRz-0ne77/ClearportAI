import time
from collections import defaultdict, deque
from threading import Lock

from fastapi import HTTPException, status

from app.core.config import Settings


class UsageLimiter:
    """In-memory sliding-window rate & token limiter per user and per organization.

    Designed with a clean interface so it can be backed by Redis in multi-replica deployments.
    """

    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._lock = Lock()
        self._user_requests: dict[str, deque[float]] = defaultdict(deque)
        self._org_requests: dict[str, deque[float]] = defaultdict(deque)
        self._user_tokens: dict[str, deque[tuple[float, int]]] = defaultdict(deque)
        self._org_tokens: dict[str, deque[tuple[float, int]]] = defaultdict(deque)

    def _prune(self, dq: deque, cutoff: float) -> None:
        while dq:
            head = dq[0]
            ts = head[0] if isinstance(head, tuple) else head
            if ts < cutoff:
                dq.popleft()
            else:
                break

    def check_and_consume_request(self, user_id: str, organization_id: str) -> None:
        """Enforce per-user and per-organization request limits."""
        now = time.monotonic()
        cutoff = now - self._settings.rate_limit_window_seconds

        with self._lock:
            u_req = self._user_requests[user_id]
            o_req = self._org_requests[organization_id]
            self._prune(u_req, cutoff)
            self._prune(o_req, cutoff)

            if len(u_req) >= self._settings.user_max_requests_per_window:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Per-user AI request limit exceeded.",
                )
            if len(o_req) >= self._settings.org_max_requests_per_window:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Per-organization AI request limit exceeded.",
                )

            u_tokens = self._user_tokens[user_id]
            o_tokens = self._org_tokens[organization_id]
            self._prune(u_tokens, cutoff)
            self._prune(o_tokens, cutoff)

            if sum(t for _, t in u_tokens) >= self._settings.user_max_tokens_per_window:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Per-user AI token budget exceeded.",
                )
            if sum(t for _, t in o_tokens) >= self._settings.org_max_tokens_per_window:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Per-organization AI token budget exceeded.",
                )

            u_req.append(now)
            o_req.append(now)

    def record_tokens(self, user_id: str, organization_id: str, total_tokens: int) -> None:
        """Record consumed tokens after inference completes."""
        if total_tokens <= 0:
            return
        now = time.monotonic()
        with self._lock:
            self._user_tokens[user_id].append((now, total_tokens))
            self._org_tokens[organization_id].append((now, total_tokens))

    def reset(self) -> None:
        """Clear tracked usage (intended for tests)."""
        with self._lock:
            self._user_requests.clear()
            self._org_requests.clear()
            self._user_tokens.clear()
            self._org_tokens.clear()
