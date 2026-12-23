"""The server serves a built web app, except under /api, where an unknown path is a 404."""

from pathlib import Path

import pytest

from tests.support import PRODUCTION, STAGING, start


@pytest.mark.parametrize("path", ["/", "/index.html", "/some/client/route", "/assets", "/apiary"])
def test_any_path_that_is_not_a_file_or_route_gets_the_web_app(web_root: Path, path: str) -> None:
    response = start(web_root).get(path)

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/html")
    assert '<div id="root">' in response.text


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/not-a-route"),
        ("GET", "/api"),
        ("GET", "/api/"),
        ("GET", "/api/a/b"),
        ("POST", "/api/not-a-route"),
        ("DELETE", "/api/health"),
    ],
)
def test_an_unknown_api_path_is_not_found_and_not_the_web_app(
    web_root: Path, method: str, path: str
) -> None:
    response = start(web_root).request(method, path)

    assert response.status_code == 404
    assert response.headers["content-type"] == "application/json"
    assert response.text == '{"error":"Not found"}'


def test_a_file_in_the_web_build_is_served_as_itself(web_root: Path) -> None:
    response = start(web_root).get("/assets/app.js")

    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/javascript")
    assert response.text == "console.log('app');"


@pytest.mark.parametrize("path", ["/%2e%2e/outside.txt", "/assets/%2e%2e/%2e%2e/outside.txt"])
def test_a_path_out_of_the_web_build_gets_the_web_app_not_the_file(
    web_root: Path, path: str
) -> None:
    response = start(web_root).get(path)

    assert "not served" not in response.text
    assert '<div id="root">' in response.text


def test_the_api_still_answers_beside_the_web_app(web_root: Path) -> None:
    response = start(web_root).get("/api/health")

    assert response.headers["content-type"] == "application/json"


@pytest.mark.parametrize("path", ["/", "/assets/app.js"])
def test_the_web_app_carries_noindex_only_when_the_environment_asks(
    web_root: Path, path: str
) -> None:
    assert start(web_root, STAGING).get(path).headers["x-robots-tag"] == "noindex"
    assert "x-robots-tag" not in start(web_root, PRODUCTION).get(path).headers


def test_with_no_web_build_a_page_is_not_found_and_the_api_answers(no_web_root: Path) -> None:
    client = start(no_web_root)

    assert client.get("/").status_code == 404
    assert client.get("/api/health").status_code == 200
