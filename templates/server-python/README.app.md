# APP_NAME server

The server: Python 3.14 and FastAPI (`api/`), tested with pytest (`tests/`) and managed with
[uv](https://docs.astral.sh/uv/). In production it serves the built web app from `wwwroot` beside the
built server, and the API under `/api`.

## Commands

Needs uv, which fetches Python 3.14 itself when the machine has none. From this folder:

```bash
uv sync --locked                                  # install, exactly as uv.lock pins it
uv run --locked watchfiles "python -m api" api    # the server, restarting on change
uv run --locked ruff format                       # formatting (--check to verify only)
uv run --locked ruff check                        # lint
uv run --locked mypy                              # types, in strict mode
uv run --locked pytest
uv run --locked python build.py                   # the built server, in out/
```

From the app root, `npm run dev`, `npm run check:all`, `npm run build` and `npm start` run these for
you, alongside the web part.

`uv add <package>` adds a dependency and updates `uv.lock`; commit both files. `--locked` stops any
command here when the two disagree.

## How it fits

- **Environment identity.** `build.py` reads `APP_ENV_NAME`, checks it names an entry in
  `environments.json`, and writes that entry into the built copy's `api/baked.py`, so the server
  reports the environment its image was built for: at `/api/version`, to server code
  (`from api.baked import ENVIRONMENT`, then `ENVIRONMENT.is_("staging")`), and with
  `X-Robots-Tag: noindex` on every response when the entry says so. With no `APP_ENV_NAME` (local
  development and tests) it is the `local` identity.
- **`PORT`.** The port it listens on: injected by the platform in production, 8080 when unset, and
  anything that is not a port stops startup naming it (`api/config.py`).
- **Version.** `/api/version` reports `APP_VERSION`, `BUILD_GIT_COMMIT` and `BUILD_DATE`, which the
  deploy sets. A server built for an environment does not start without them. A local one reports
  `0.0.0-dev`.
- **`environments.json`** is read from this folder, or, when this is the `server/` part of a larger
  app, from the app's root (the folder above). This server reads no `.env`: the app's `npm run dev`
  passes it the app's environment, and run on its own it takes a secret through
  `op run --env-file=<file> -- uv run --locked python -m api`.

## Adding an endpoint

An endpoint is a function in its own module under `api/`, given a route in `api/app.py`, the way
`/api/health` is:

1. Write the function in a module of its own (`api/health.py` is the pattern): a `TypedDict` for the
   body it returns, and a function that returns it.
2. Give it a route in `create_app`, above `unknown_api_path`, which answers every API path no route
   above it does: `@app.get("/api/devices")`, with `@app.post` and the others for other methods. For
   an error, `raise HTTPException(404, "No such device")`: the client gets that status and
   `{ "error": "No such device" }`, the body an unknown API path gets.
3. Declare what it takes as typed parameters: the path, the query string and the body. Input that
   does not fit is refused before the function runs, with a 422 whose `error` says which field and
   why: `{ "error": "query.severity: Input should be 'Low' or 'High'" }`. The name starts with
   where the value was sent (`path`, `query`, `body`, `header` or `cookie`), a field inside a body is
   `body.owner.city`, and `; ` separates several problems. The reason can quote part of what was sent.
   A body that cannot be read at all, such as one that is not UTF-8, is a 400 in the same shape.
4. Test it in `tests/` the way `test_api.py` does: start the app with `start`, call it with the
   client it gives, and check the status and the JSON.

`api/app.py` is the only module that uses the web framework.

## Adding configuration

Read a variable the server cannot run without in `create_app`, with
`required(variables, "DATABASE_URL")` from `api/config.py`. It takes no default: a missing or blank
value stops startup with an error naming the variable, instead of surfacing later as something else.
Set it for local development in the app's `.env`.

## The Python release

The server runs on one Python release, 3.14, named in three places that move together:
`.python-version`, `requires-python` in `pyproject.toml` (then `uv lock`), and the two `python` images
in the app's `Dockerfile`, each pinned to a version and its digest, which `docker pull` prints. An
image of another release stops at the install, naming the release the project asks for.
