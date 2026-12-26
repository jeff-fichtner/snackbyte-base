# Contract: every server template

What a web part, a deploy template and the app's own code can rely on, whichever server the app has.
server-node, server-dotnet and server-python all meet it; their tests assert it.

## HTTP

| Request | Response |
|---------|----------|
| `GET /api/health` (with an API) | `200`, JSON `{ "status": "ok", "uptime": <seconds>, "timestamp": "<ISO 8601>" }` |
| `GET /api/version` (with an API) | `200`, JSON `{ "number", "commit", "buildDate", "environment" }` |
| `GET /` and any path that is not a file or a route | the web build's `index.html` (single-page fallback) |
| an unknown `/api/...` path (with an API) | `404`, JSON `{ "error": "Not found" }` |
| a query, path, header, cookie or body value the endpoint's declared types refuse (server-python) | `422`, JSON `{ "error": "<which field and why>" }` |
| a file in the web build | that file |
| an `/api/...` request with a body that is not JSON, or a path value that cannot be decoded (server-node) | `400`, JSON `{ "error": "<where: why>" }` |
| any other error an `/api/...` endpoint raises (server-node) | its status, or `500`; JSON `{ "error": "<the status's name>" }` |
| every response, when the baked environment has `noindex: true` | header `X-Robots-Tag: noindex` |

`/api/version` fields: `number` is `APP_VERSION` (or `0.0.0` when unset) in a production run and
`0.0.0-dev` otherwise, where "a production run" is each stack's own notion: for the Node server,
`NODE_ENV=production` or `CI=true` (both set in the image and by the Cloud Run deploy); for the C#
server, ASP.NET Core's Production host environment (the default outside a Development launch
profile). In the image both report `APP_VERSION`; a local root `start` reports `0.0.0-dev` (Node) or
`0.0.0` (C#), and the composition tests assert each; `commit` is `BUILD_GIT_COMMIT` or `dev`; `buildDate` is `BUILD_DATE` or `dev`;
`environment` is the baked environment name.

The Python server's notion of a production run is a build made for an environment (`APP_ENV_NAME`
set). It has no fallback there: startup fails naming whichever of `APP_VERSION`, `BUILD_GIT_COMMIT`
and `BUILD_DATE` is missing. A build made for none reports `0.0.0-dev`, `dev` and `dev`.

A refused input's `error` in the Python server names the field by where it is, then says why:
`query.severity: Input should be 'Low' or 'High'`, `path.number: ...`, `body.owner.city: ...`, or
`body: ...` for the body as a whole; a header or cookie an endpoint declares is named the same way.
Several problems are joined with `; `. The refused value itself is left out, though a reason can
quote part of it. A body that cannot be read at all, such as one that is not UTF-8, is a `400` with
`{ "error": "There was an error parsing the body" }`. The other servers have no such rule: outside
development, the C# server answers input it cannot bind with the framework's own `400` and an empty
body, and the Node server checks only what an endpoint's own code checks.

With no API (server-node `--api=no`), `/api/...` is not special: it falls through to `index.html`.

With no web build present, the fallback is a 404; the API still answers.

No error under `/api` on the Node server is an HTML page or shows a stack trace. Input it cannot read
is refused with where it was sent, then why: `body: Unexpected end of JSON input`,
`path: Failed to decode param '%zz'`. A body its parser will not take is refused in the same shape,
`413` over the size limit and `415` for its charset or encoding. The body is read only where a route
names a parser (`express.json()`). The reason is the framework's own and can quote part of what was
sent. Every other error an endpoint raises is answered with its status's name alone. Of an error's
own headers only `Retry-After` and `Content-Range` are sent, and only when it carries a status. Its
stack trace is logged, with its cause's, and its message never reaches the client. An answer that had
already begun is cut off instead. The
Node server does not check the type of a query, path or body value: that is the endpoint's own code.

## Configuration it reads

| Variable | When | Rule |
|----------|------|------|
| `PORT` | startup | unset → 8080; set → a whole number 1–65535, else startup fails naming `PORT` |
| `APP_ENV_NAME` | build | names a manifest entry, baked into the build; unset → `local`; unknown → the build fails naming it and the known names |
| `APP_VERSION`, `BUILD_GIT_COMMIT`, `BUILD_DATE` | runtime | reported by `/api/version` |

## Identity accessor for server code

Node: `env` from `src/env.ts` (`name`, `isPublicFace`, `is(name)`). C#: the `AppEnvironment` service
(`Name`, `IsPublicFace`, `Noindex`, `Is(name)`), injected. Python: `ENVIRONMENT` from `api/baked.py`
(`name`, `is_public_face`, `noindex`, `is_(name)`).
