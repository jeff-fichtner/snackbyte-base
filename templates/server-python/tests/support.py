"""Starts the app in memory as any environment, so a test can stand in for any the build bakes."""

from collections.abc import Mapping
from pathlib import Path

from fastapi.testclient import TestClient

from api.app import create_app
from api.environment import LOCAL, Environment

STAGING = Environment(name="staging", is_public_face=False, noindex=True)
PRODUCTION = Environment(name="production", is_public_face=True, noindex=False)
DEPLOYED = {
    "APP_VERSION": "1.2.3",
    "BUILD_GIT_COMMIT": "abc1234",
    "BUILD_DATE": "2026-11-16T00:00:00Z",
}


def start(
    web_root: Path,
    environment: Environment = LOCAL,
    variables: Mapping[str, str] = DEPLOYED,
) -> TestClient:
    """A client for the app; a web root that does not exist is an app with no web build."""
    return TestClient(create_app(environment, variables, web_root))
