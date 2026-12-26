# server-dotnet

A server template: C# on .NET 10, an ASP.NET Core minimal API tested with xUnit. It serves a built
web app and an API under `/api`. It is one of the templates the snackbyte-base hub composes an app
from; in an app it becomes the `server/` folder, serving the `web/` part's build.

It meets the same contract as every server the hub offers, so an app's front end and its deploy
cannot tell which server it has:

- `GET /api/health` → `{ status, uptime, timestamp }`; `GET /api/version` →
  `{ number, commit, buildDate, environment }`.
- `X-Robots-Tag: noindex` on every response when the environment's entry in `environments.json`
  says so.
- Listens on `PORT`: 8080 when unset; anything that is not a port stops startup naming it.
- Serves the built web app from `wwwroot` beside the published server, with `index.html` for any
  path that is not a file or a route. An unknown path under `/api` answers 404
  (`{ "error": "Not found" }`), not the page.
- Input an endpoint's parameters refuse (query, path or body) answers 400 with
  `{ "error": "<where.field: why>" }`. A body the server cannot take as a whole answers in the same
  shape: 413 over the size limit, 415 for its media type or charset.
- The environment is baked at build: `APP_ENV_NAME` names an entry in `environments.json` (this
  folder's, or the app root's one folder up); a name the manifest does not list fails the build.

It stands on its own: it restores, builds and passes its own gate without the hub or any other
template, so it can move into a repository of its own unchanged. It has no choices to resolve at
spin-up (the projects are `Api` and `Api.Tests` in every app). Used alone, remove `template.json`
and this README and rename `README.app.md` to `README.md`.

## Working on the template

Needs the .NET 10 SDK (`global.json` takes any 10.0 SDK).

```bash
dotnet restore
dotnet format --verify-no-changes   # formatting
dotnet build                        # warnings are errors
dotnet test
```

## The .NET release

The server targets one .NET release, set in one place: the SDK `version` in `global.json`
(`10.0.100` is .NET 10, the long-support release every Snackbyte .NET project uses). Its major and minor are the release; the target framework and the test
host's version follow from it.

To run on another release, an older one a client requires for example, change that version, e.g. to
`8.0.100` for .NET 8, and install that SDK. The app's `Dockerfile` builds on a .NET SDK image and
runs on an ASP.NET runtime image, each pinned to a version and its digest: set both to that release
(their newest `8.0.x` tags, for .NET 8), each with the digest `docker pull` prints for it. An image
built with the release out of step stops at restore, naming the SDK `global.json` asks for.

The template moves to each new .NET release when it ships.
