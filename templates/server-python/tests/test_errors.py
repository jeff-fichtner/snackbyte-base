"""Input an endpoint's types refuse is answered in the shape of every other error."""

from pathlib import Path
from typing import Annotated, Literal, NotRequired, TypedDict

import pytest
from fastapi import Cookie, Header
from fastapi.testclient import TestClient
from pydantic import Json

from api.app import create_app
from api.environment import LOCAL
from tests.support import DEPLOYED

NOT_AN_INTEGER = "Input should be a valid integer, unable to parse string as an integer"


class Owner(TypedDict):
    city: str


class Device(TypedDict):
    name: str
    owner: Owner
    rules: NotRequired[list[Json[int]]]


@pytest.fixture
def client(no_web_root: Path) -> TestClient:
    """The app with endpoints that take input, outside /api, where the app's own routes answer."""
    app = create_app(LOCAL, DEPLOYED, no_web_root)

    @app.get("/devices")
    async def list_devices(severity: Literal["Low", "High"], limit: int = 10) -> None: ...

    @app.get("/devices/{number}")
    async def get_device(number: int) -> None: ...

    @app.post("/devices")
    async def add_device(device: Device) -> None: ...

    @app.get("/sessions")
    async def read_session(
        x_token: Annotated[int, Header()], session: Annotated[int, Cookie()]
    ) -> None: ...

    return TestClient(app)


@pytest.mark.parametrize(
    ("query", "error"),
    [
        ("?severity=Purple", "query.severity: Input should be 'Low' or 'High'"),
        ("", "query.severity: Field required"),
    ],
)
def test_a_refused_query_names_the_field_and_why(
    client: TestClient, query: str, error: str
) -> None:
    response = client.get(f"/devices{query}")

    assert response.status_code == 422
    assert response.json() == {"error": error}


def test_a_refused_path_names_the_field_and_why(client: TestClient) -> None:
    response = client.get("/devices/first")

    assert response.status_code == 422
    assert response.json() == {"error": f"path.number: {NOT_AN_INTEGER}"}


@pytest.mark.parametrize(
    ("body", "error"),
    [
        ('{"owner": {"city": "Oslo"}}', "body.name: Field required"),
        ('{"name": "Door", "owner": {}}', "body.owner.city: Field required"),
        (
            '{"name": "Door", "owner": {"city": "Oslo"}, "rules": ["1", "{"]}',
            "body.rules.1: Invalid JSON: EOF while parsing an object at line 1 column 1",
        ),
        ("", "body: Field required"),
        (
            "{name}",
            "body: JSON decode error at character 1: "
            "Expecting property name enclosed in double quotes",
        ),
    ],
)
def test_a_refused_body_names_the_field_and_why(client: TestClient, body: str, error: str) -> None:
    response = client.post("/devices", content=body, headers={"content-type": "application/json"})

    assert response.status_code == 422
    assert response.json() == {"error": error}


def test_a_refused_header_and_cookie_are_named_by_where_they_were_sent(client: TestClient) -> None:
    response = client.get("/sessions", headers={"x-token": "abc", "cookie": "session=abc"})

    assert response.status_code == 422
    assert response.json() == {
        "error": f"header.x-token: {NOT_AN_INTEGER}; cookie.session: {NOT_AN_INTEGER}"
    }


def test_a_body_that_cannot_be_read_is_a_400_in_the_same_shape(client: TestClient) -> None:
    response = client.post(
        "/devices", content=b'{"name": "\xff"}', headers={"content-type": "application/json"}
    )

    assert response.status_code == 400
    assert response.json() == {"error": "There was an error parsing the body"}


def test_every_refused_field_is_named(client: TestClient) -> None:
    response = client.get("/devices?severity=Purple&limit=ten")

    assert response.json() == {
        "error": f"query.severity: Input should be 'Low' or 'High'; query.limit: {NOT_AN_INTEGER}"
    }
