"""
Thread-safe sliding-window rate limiter for Hybrid Starter AI Key protection.

Protects the shared server-side Gemini starter key from abuse in Guest Mode
and signed-in Starter Mode, while automatically bypassing limits for users
supplying their own BYOK API key (Google Gemini, OpenAI, or Anthropic).
"""

import threading
import time
from collections import deque
from typing import Deque, Dict, Optional, Tuple

from config import Config
from core.exceptions import GeminiQuotaError


class SlidingWindowRateLimiter:
    """In-memory sliding-window rate limiter keyed by bucket identifier."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: Dict[str, Deque[float]] = {}

    def check_and_record(
        self,
        bucket_key: str,
        limit: int,
        window_seconds: int,
        now: Optional[float] = None,
    ) -> Tuple[bool, int, int]:
        """
        Records a hit if under limit.
        Returns (allowed, remaining, retry_after_seconds).
        """
        ts = now if now is not None else time.monotonic()
        cutoff = ts - window_seconds

        with self._lock:
            q = self._buckets.setdefault(bucket_key, deque())
            while q and q[0] <= cutoff:
                q.popleft()

            if len(q) >= limit:
                retry_after = max(1, int(window_seconds - (ts - q[0])))
                return False, 0, retry_after

            q.append(ts)
            remaining = max(0, limit - len(q))
            return True, remaining, 0

    def reset(self) -> None:
        """Clears all rate-limit counters (useful in automated tests)."""
        with self._lock:
            self._buckets.clear()


starter_ai_limiter = SlidingWindowRateLimiter()


def enforce_starter_ai_rate_limit(
    *,
    key_type: str,
    authenticated: bool,
    uid: Optional[str],
    client_ip: str,
) -> None:
    """
    Enforces starter-key rate limits unless the request uses a personal BYOK key.
    Raises GeminiQuotaError (429) if the caller has exhausted their window quota.
    """
    if key_type == "personal":
        return

    window = Config.RATE_LIMIT_WINDOW_SECONDS
    if authenticated and uid:
        bucket = f"starter:user:{uid}"
        limit = Config.STARTER_AI_RATE_LIMIT
        msg_prefix = "You've reached the hourly starter AI limit"
    else:
        bucket = f"starter:guest:{client_ip or 'unknown'}"
        limit = Config.GUEST_AI_RATE_LIMIT
        msg_prefix = "Guest Mode has reached its hourly starter AI limit"

    allowed, _, retry_after = starter_ai_limiter.check_and_record(
        bucket_key=bucket,
        limit=limit,
        window_seconds=window,
    )
    if not allowed:
        minutes = max(1, (retry_after + 59) // 60)
        raise GeminiQuotaError(
            f"{msg_prefix} ({limit} requests/hour). "
            f"Try again in ~{minutes} min, or sign in and add your own Google Gemini, OpenAI, or Anthropic API key in Profile & Settings for unlimited personal access."
        )
