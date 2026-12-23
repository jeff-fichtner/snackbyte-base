import re
from pathlib import Path

import pytest

from api.config import ConfigurationError
from api.environment import LOCAL, Environment
from api.version import read_version
from tests.support import DEPLOYED, PRODUCTION, STAGING, start


def test_health_answers_ok_with_uptime_and_timestamp(no_web_root: Path) -> None:
    response = start(no_web_root).get("/api/health")

    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    body = response.json()
    assert list(body) == ["status", "uptime", "timestamp"]
    assert body["status"] == "ok"
    assert body["uptime"] >= 0
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z", body["timestamp"])


def test_health_answers_the_head_request_of_an_uptime_monitor(no_web_root: Path) -> None:
    assert start(no_web_root).head("/api/health").status_code == 200


@pytest.mark.parametrize("path", ["/api/health/", "/api/version/"])
def test_a_trailing_slash_is_the_same_api_path(web_root: Path, path: str) -> None:
    client = start(web_root)

    assert client.get(path).json().keys() == client.get(path.rstrip("/")).json().keys()


def test_version_reports_the_deploy_and_the_baked_environment(no_web_root: Path) -> None:
    response = start(no_web_root, STAGING).get("/api/version")

    assert response.status_code == 200
    assert response.json() == {
        "number": "1.2.3",
        "commit": "abc1234",
        "buildDate": "2026-11-16T00:00:00Z",
        "environment": "staging",
    }


def test_a_local_server_needs_no_deploy_and_reports_placeholders() -> None:
    assert read_version(LOCAL, {}) == {
        "number": "0.0.0-dev",
        "commit": "dev",
        "buildDate": "dev",
        "environment": "local",
    }


@pytest.mark.parametrize("name", list(DEPLOYED))
@pytest.mark.parametrize("environment", [STAGING, PRODUCTION])
def test_a_deployed_server_does_not_start_without_its_version(
    no_web_root: Path, environment: Environment, name: str
) -> None:
    variables = {key: value for key, value in DEPLOYED.items() if key != name}

    with pytest.raises(ConfigurationError, match=f"^{name} is required"):
        start(no_web_root, environment, variables)


@pytest.mark.parametrize("path", ["/api/health", "/api/version", "/api/not-a-route"])
def test_noindex_is_sent_for_an_environment_that_asks_for_it(no_web_root: Path, path: str) -> None:
    response = start(no_web_root, STAGING).get(path)

    assert response.headers["x-robots-tag"] == "noindex"


def test_noindex_is_not_sent_for_the_public_face(no_web_root: Path) -> None:
    response = start(no_web_root, PRODUCTION).get("/api/health")

    assert "x-robots-tag" not in response.headers
