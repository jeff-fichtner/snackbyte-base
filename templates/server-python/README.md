# server-python

A server template: Python 3.14 and FastAPI, tested with pytest and managed with uv. It serves a built
web app and an API under `/api`. It is one of the templates the snackbyte-base hub composes an app
from; in an app it becomes the `server/` folder, serving the `web/` part's build.

It meets the same contract as every server the hub offers, so an app's front end and its deploy
cannot tell which server it has:

- `GET /api/health` → `{ status, uptime, timestamp }`; `GET /api/version` →
  `{ number, commit, buildDate, environment }`.
- `X-Robots-Tag: noindex` on every response when the environment's entry in `environments.json`
  says so.
- Listens on `PORT`: 8080 when unset; anything that is not a port stops startup naming it.
- Serves the built web app from `wwwroot` beside the built server, with `index.html` for any path
  that is not a file or a route. An unknown path under `/api` answers 404
  (`{ "error": "Not found" }`), not the page.
- Input an endpoint's types refuse (query, path, header, cookie or body) answers 422 with
  `{ "error": "<which field and why>" }`.
- The environment is baked at build: `APP_ENV_NAME` names an entry in `environments.json` (this
  folder's, or the app root's one folder up); a name the manifest does not list fails the build.
- A server built for an environment starts only with the version, commit and date its deploy sets
  (`APP_VERSION`, `BUILD_GIT_COMMIT`, `BUILD_DATE`), and names the one that is missing.

It stands on its own: it installs, builds and passes its own gate without the hub or any other
template, so it can move into a repository of its own unchanged. It has no choices to resolve at
spin-up (the package is `api` in every app). Used alone, remove `template.json` and this README and
rename `README.app.md` to `README.md`.

## Working on the template

Needs [uv](https://docs.astral.sh/uv/), which fetches Python 3.14 itself when the machine has none.

```bash
uv sync --locked
uv run --locked ruff format --check   # formatting
uv run --locked ruff check            # lint
uv run --locked mypy                  # types, in strict mode
uv run --locked pytest
```

## What it is built with

- **FastAPI**, served by **uvicorn**. `api/app.py` is the only module of the server that uses the
  framework; `api/__main__.py` starts uvicorn, and `tests/support.py` makes the test client.
- **uv**, with every package pinned in `uv.lock`.
- **mypy** in strict mode for types. Strict refuses a function without annotations, so nothing goes
  unchecked by being left untyped, and FastAPI's own code is checked with it in strict mode.
- **ruff** for formatting and lint, **pytest** for tests, and **httpx2**, which the framework's test
  client is built on.
- **watchfiles** to restart the server in development when its code changes. uvicorn's own `--reload`
  can hang when two stop signals reach it together, as they do when `npm run dev` is stopped, and
  leave the server holding its port.

## The Python release

The server runs on one Python release, named in `.python-version`, in `requires-python`
(`pyproject.toml`, and `uv.lock` with it), and in the app's `Dockerfile`.

It is 3.14, the newest release that every package in `uv.lock` supports. 3.15 is newer, but
pydantic-core, the compiled package FastAPI checks requests and responses with, does not declare
support for it yet. Python 3.14 gets security fixes until October 2030.

To move to another release, change `.python-version` and `requires-python`, run `uv lock`, and set
both `python` images in the app's `Dockerfile` to that release, each with the digest `docker pull`
prints for it.
