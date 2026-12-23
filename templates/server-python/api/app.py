"""The web application: its routes, and the built web app it serves.

This is the only module that uses the web framework.
"""

import os
from collections.abc import Awaitable, Callable, Mapping
from pathlib import Path

from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException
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
        except HTTPException as error:
            if error.status_code != 404:
                raise
            return await super().get_response("index.html", scope)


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

    @app.get("/api/health")
    async def health() -> Health:
        return read_health()

    @app.get("/api/version")
    async def get_version() -> Version:
        return version

    # Routes match in the order they are added, so every API route goes above this one. An API path
    # none of them answers is a 404, not the web page, so a client gets an error it can act on.
    @app.api_route("/api", methods=ANY_METHOD)
    @app.api_route("/api/{path:path}", methods=ANY_METHOD)
    async def unknown_api_path() -> JSONResponse:
        return JSONResponse({"error": "Not found"}, status_code=404)

    # In development the web part's own dev server serves the page, and there is no build to serve.
    if web_root.is_dir():
        app.mount("/", WebApp(directory=web_root))
    return app
