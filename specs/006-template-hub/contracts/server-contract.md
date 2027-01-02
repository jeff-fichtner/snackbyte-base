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
| a query, path or body value the endpoint's declared types refuse (server-dotnet) | `400`, JSON `{ "error": "<where.field: why>" }` |
| a body over the server's size limit (server-dotnet) | `413`, JSON `{ "error": "body: <why>" }` |
| a body whose media type the `/api` endpoint does not take, or whose charset is unknown (server-dotnet) | `415`, JSON `{ "error": "body: <why>" }` |
| a file in the web build | that file |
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
`{ "error": "There was an error parsing the body" }`. The Node server has no such rule: it
checks only what an endpoint's own code checks.

A refused input's `error` in the C# server names where the value was sent, then the field, then why:
`query.limit: Input should be a valid Int32`, `path.number: ...`, `body.owner.floor: Field required`,
or `body: ...` for the body as a whole; a header an endpoint declares is named the same way. It names
the first parameter refused, and the required properties missing from one object of a JSON body (the
first few, when there are many), joined with `; `. A field of a class filled from a form is named by
its own name alone, without the classes that hold it. The refused value itself is left out, though a
reason can quote part of it. The status is the framework's own, in every host environment.

The C# server refuses a body as a whole in the same shape. A multipart form cut short is a `400`
(`body: Invalid multipart form: ...`), and so is a form over one of the reader's own limits or without
its boundary (`body: Missing content-type boundary.`). One over the size limit is a `413` that names the limit
(`body: Request body too large. ...`). One of a media type the endpoint does not take, or of none, is
a `415` that names those it takes (`body: Content-Type should be application/json`), and one in an
unknown charset is a `415` too (`body: Content-Type should name a known charset`). A path and method
no endpoint takes stay the `404` of an unknown path, whatever the body's media type. A request with
neither a body nor a `Content-Type` reaches its endpoint: one whose body is optional runs, and for
one whose body is not it is a `400` (`body: Field required`).

Some refusals on the C# server are not in this shape. A value a route constraint refuses
(`{number:int}`) matches no endpoint, so it is the `404` of an unknown path. What an endpoint's own
code refuses with a `BadHttpRequestException`, or a type's own `BindAsync` leaves out, is
`{ "error" }` with that text as it is. A bare status from an endpoint that reads the body itself is
sent as it is. A form the server cannot store keeps the framework's `400` with an empty body. A JSON
body the client stops sending gets no `{ "error" }`: an empty `408` when it stalls, and no answer when
the client closes. In an app that turns anti-forgery on and sends the token in the form, a form that
cannot be read is refused for its token, with a `400`.

With no API (server-node `--api=no`), `/api/...` is not special: it falls through to `index.html`.

With no web build present, the fallback is a 404; the API still answers.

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
