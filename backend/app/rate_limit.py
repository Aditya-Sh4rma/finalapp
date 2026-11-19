"""Small in-process per-user rate limiter for sensitive routes.

The app runs a single Uvicorn worker, so an in-memory bucket is sufficient.
Keys always include the authenticated Telegram user id, never a body field.
"""
import time
from collections import defaultdict, deque

from backend.app.utils import ApiError

_buckets: dict[tuple[str, int], deque[float]] = defaultdict(deque)


def hit(scope: str, user_id: int, limit: int, window_seconds: float) -> None:
    now = time.monotonic()
    bucket = _buckets[(scope, int(user_id))]
    cutoff = now - window_seconds
    while bucket and bucket[0] <= cutoff:
        bucket.popleft()
    if len(bucket) >= limit:
        raise ApiError(429, "RATE_LIMITED", "Too many requests. Try again later.")
    bucket.append(now)


def reset() -> None:
    """Test helper."""
    _buckets.clear()
