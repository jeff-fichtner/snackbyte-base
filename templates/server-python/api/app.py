"""The web application: its routes, and the built web app it serves.

This is the only module that uses the web framework.
"""

import os
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as RoutingError
from starlette.types import Scope

from api.baked import ENVIRONMENT
from api.environment import Environment
from api.health import Health, read_health
from api.version import Version, read_version

WEB_ROOT = Path(__file__).resolve().parent.parent / "wwwroot"
"""Where the built web app sits in production: ``wwwroot`` beside this package."""

ANY_METHOD = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]


class WebApp(StaticFiles):
    """The built web app: its files, and index.html for any path that is not one of them.

    The page is what makes client-side routes work when they are opened directly.
    """

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            return await super().get_response(path, scope)
        except RoutingError as error:
            if error.status_code != 404:
                raise
            return await super().get_response("index.html", scope)


def describe_refusal(refusal: RequestValidationError) -> str:
    """Which part of the request each problem is in, and why it was refused.

    ``query.severity: Input should be 'Low' or 'High'``, with ``; `` between problems. The
    refused value itself is left out, though a reason can quote part of it.
    """
    problems = []
    for problem in refusal.errors():
        place, why = problem["loc"], problem["msg"]
        # A body that is not JSON has no fields: its place is the character reading stopped at. The
        # message tells it from a field that holds JSON, which has the same type and its own place.
        if problem["type"] == "json_invalid" and why == "JSON decode error":
            why = f"{why} at character {place[-1]}: {problem['ctx']['error']}"
            place = place[:-1]
        problems.append(f"{'.'.join(map(str, place))}: {why}")
    return "; ".join(problems)


def create_app(
    environment: Environment = ENVIRONMENT,
    variables: Mapping[str, str] = os.environ,
    web_root: Path = WEB_ROOT,
) -> FastAPI:
    """The app for one environment. Configuration is read here, so a bad value stops startup."""
    version = read_version(environment, variables)
    # The interactive API docs are off: they would answer on /docs and /redoc in every environment.
    app = FastAPI(openapi_url=None)

    # A non-public environment (e.g. staging) serves exactly like production but must not be indexed
    # by search engines, or it competes with production as duplicate content. Middleware runs for
    # every response: the API, the web app and the 404s.
    @app.middleware("http")
    async def noindex(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        if environment.noindex:
            response.headers["X-Robots-Tag"] = "noindex"
        return response

    # An API path with a trailing slash is the same path without it.
    @app.middleware("http")
    async def trailing_slash(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        path = request.scope["path"]
        if path.startswith("/api/"):
            request.scope["path"] = path.rstrip("/")
        return await call_next(request)

    # Every error is answered as {"error": "..."}: what an endpoint raises as an HTTPException, what
    # the framework itself raises (a RoutingError, which HTTPException extends), and input that does
    # not fit the types an endpoint declares.
    @app.exception_handler(RoutingError)
    async def answer_error(request: Request, error: RoutingError) -> JSONResponse:
        return JSONResponse({"error": error.detail}, error.status_code, error.headers)

    @app.exception_handler(RequestValidationError)
    async def answer_refused_input(
        request: Request, refusal: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse({"error": describe_refusal(refusal)}, 422)

    # HEAD too: uptime monitors ask with it.
    @app.api_route("/api/health", methods=["GET", "HEAD"])
    async def health() -> Health:
        return read_health()

    @app.get("/api/version")
    async def get_version() -> Version:
        return version

    # Routes match in the order they are added, so every API route goes above this one. An API path
    # none of them answers is a 404, not the web page, so a client gets an error it can act on.
    @app.api_route("/api", methods=ANY_METHOD)
    @app.api_route("/api/{path:path}", methods=ANY_METHOD)
    async def unknown_api_path() -> None:
        raise HTTPException(404, "Not found")

    # In development the web part's own dev server serves the page, and there is no build to serve.
    if web_root.is_dir():
        app.mount("/", WebApp(directory=web_root))
    return app
