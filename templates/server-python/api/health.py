"""The body of ``/api/health``."""

import time
from datetime import UTC, datetime
from typing import TypedDict

_STARTED = time.monotonic()


class Health(TypedDict):
    status: str
    uptime: float
    timestamp: str


def read_health() -> Health:
    """Liveness: answers while the server is running.

    That is what an uptime check or a platform health probe expects. Extend it with real readiness
    signals as the app grows (database connectivity, dependency checks).
    """
    now = datetime.now(UTC).isoformat(timespec="milliseconds")
    return {
        "status": "ok",
        "uptime": time.monotonic() - _STARTED,
        "timestamp": now.replace("+00:00", "Z"),
    }
