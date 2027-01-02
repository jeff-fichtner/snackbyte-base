# APP_NAME server

The server: C# on .NET 10, an ASP.NET Core minimal API (`src/Api`) tested with xUnit
(`tests/Api.Tests`). In production it serves the built web app from `wwwroot` beside the published
server, and the API under `/api`.

## Commands

Needs the .NET 10 SDK (see `global.json`, and "The .NET release" below). From this folder:

```bash
dotnet watch --project src/Api run   # the server, restarting on change
dotnet format --verify-no-changes    # formatting
dotnet build                         # warnings are errors
dotnet test
dotnet publish src/Api -c Release -o out
```

From the app root, `npm run dev`, `npm run check:all`, `npm run build` and `npm start` run these for
you, alongside the web part.

## How it fits

- **Environment identity.** The build reads `APP_ENV_NAME`, checks it names an entry in
  `environments.json`, and bakes it into the assembly; at startup `AppEnvironment` reads that entry,
  so the server reports the environment its image was built for: at `/api/version`, to server code
  through the injected `AppEnvironment` (`environment.Is("staging")`), and with
  `X-Robots-Tag: noindex` on every response when the entry says so. With no `APP_ENV_NAME` (local
  development and tests) it is the `local` identity.
- **`PORT`.** The port it listens on: injected by the platform in production, 8080 when unset, and
  anything that is not a port stops startup naming it (`Port.cs`).
- **`environments.json`** is read from this folder, or, when this is the `server/` part of a larger
  app, from the app's root (the folder above). This server reads no `.env`: the app's `npm run dev`
  passes it the app's environment, and run on its own it takes a secret through
  `op run --env-file=<file> -- dotnet run`.
- **Version.** `/api/version` reports `APP_VERSION`, `BUILD_GIT_COMMIT` and `BUILD_DATE`, which the
  deploy sets; outside a production host the number is `0.0.0-dev`.

## Adding an endpoint

An endpoint is a handler in its own file under `src/Api`, mapped in `Program.cs`, the way
`/api/health` is:

1. Write the handler as a static class in `src/Api` (`Health.cs` is the pattern): a record for the
   body it returns and a static method that returns it. The method takes what it needs as
   parameters: route values and query strings by name, services such as `AppEnvironment` by type.
2. Map it in `Program.cs` beside `/api/health`, e.g. `app.MapGet("/api/devices", Devices.List);`,
   with `app.MapPost` and the others for other methods. For an answer other than 200, return
   `Results.NotFound(new { error = "..." })`, `Results.Conflict(...)` and the like: the
   `/api/{**path}` fallback answers an unmapped API path with that same `{ error }` body, and it
   needs no change for a new endpoint.
3. Give what it takes the types it must have. Input that does not fit is refused before the method
   runs, with a 400 whose `error` says which field and why:
   `{ "error": "query.limit: Input should be a valid Int32" }`. The name starts with where the value
   was sent (`path`, `query`, `body` or `header`), and a field inside a body is `body.owner.floor`.
   Only the first parameter refused is named. The reason can quote part of what was sent.
   - Leave a route value's type to the parameter (`/api/devices/{number}`, `int number`): a constraint
     in the route (`{number:int}`) makes a value that does not fit an unmapped path, a 404.
   - A field a JSON body must hold is a `required` property; one left out is otherwise its type's
     default. A `null` sent for a `required` string or class still reaches the method, and `required`
     does nothing on a class filled from a form: check those in the method.
   - `RefusedInput.cs` writes these answers. A body the server cannot read is refused in the same
     shape: a multipart form cut short is a 400, one over the server's size limit a 413
     (`{ "error": "body: Request body too large. ..." }`), and one in an unknown charset a 415.
   - A body sent as another media type than the endpoint takes, or with no `Content-Type`, is a 415
     that names the ones it takes: `{ "error": "body: Content-Type should be application/json" }`
     (`RefusedMediaType.cs`, asked by the `/api/{**path}` fallback).
   - A body is optional when its parameter can be null (`Device? device`). A request with no body then
     reaches the method, with or without a `Content-Type` (`NoBody.cs`). Where the body is not
     optional, it is a 400: `{ "error": "body: Field required" }`.
   - An endpoint that takes the `HttpRequest` and reads the body itself gives its own answers: a bare
     status it returns is sent as it is.
4. Test it in `tests/Api.Tests` the way `EndpointTests.cs` does: start the app with `ApiFactory`,
   call it with the client it gives, and check the status and the JSON.

## The .NET release

The server targets one .NET release, set in one place: the SDK `version` in `global.json`
(`10.0.100` is .NET 10, the long-support release every Snackbyte .NET project uses). Its major and minor are the release; the target framework and the test
host's version follow from it.

To run on another release, an older one a client requires for example, change that version, e.g. to
`8.0.100` for .NET 8, and install that SDK. The app's `Dockerfile` builds on a .NET SDK image and
runs on an ASP.NET runtime image, each pinned to a version and its digest: set both to that release
(their newest `8.0.x` tags, for .NET 8), each with the digest `docker pull` prints for it. An image
built with the release out of step stops at restore, naming the SDK `global.json` asks for.
