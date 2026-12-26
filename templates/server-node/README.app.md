# APP_NAME server

The server: Node + Express + TypeScript. In production it serves the built web app from `public/`
(and, when the app has one, the API under `/api`).

## Scripts

```bash
npm run dev          # the server, restarting on change
npm run build        # dist/
npm start            # run the built server (serves ./public)
npm run lint         # ESLint
npm run format       # Prettier (write)
npm run typecheck    # tsc
npm test             # Vitest
npm run check:all    # format check + lint + typecheck + env files + tests
```

## How it fits

- **Environment identity.** The build reads `APP_ENV_NAME` and bakes that environment's entry from
  `environments.json` into `src/env.generated.ts`, so the server reports the environment its image
  was built for: at `/api/version`, through `src/env.ts` for server code, and with
  `X-Robots-Tag: noindex` on every response when the entry says so.
- **`PORT`.** The port it listens on: injected by the platform in production, 8080 when unset, and
  anything that is not a port stops startup naming it (`src/config.ts`).
- **`.env` and `environments.json`** are read from this folder, or, when this is the `server/` part
  of a larger app, from the app's root (the folder above).

## Adding an endpoint

An endpoint is a function in its own file under `src/routes/`, given a route in
`src/routes/index.ts`.

1. Write the function the way `src/routes/health.ts` does, and add its route to `registerRoutes`:
   `app.get('/api/devices', listDevices)`. For an error, answer with the status and the body an
   unknown API path gets: `res.status(404).json({ error: 'No such device' })`.
2. One that takes a JSON body names the parser in its route:
   `app.post('/api/devices', express.json(), addDevice)`. Without the parser, or when the request's
   `Content-Type` is not JSON, `req.body` is undefined.
3. Check what it takes in the function itself: nothing checks the type of a query, path or body value
   before the function runs. What the server does refuse for you is input it cannot read, with an
   `error` that says where and why:
   - a body that is not JSON: 400, `{ "error": "body: Unexpected end of JSON input" }`
   - a path value that cannot be decoded: 400, `{ "error": "path: Failed to decode param '%zz'" }`
   - a body over the parser's size limit: 413, and one in an unknown charset or encoding: 415, both
     starting `body: `

   The reason can quote part of what was sent. `express.json()` takes only an object or an array. An
   empty body is not refused: `req.body` is then `{}` or undefined, depending on the client.

4. Test it in `tests/app/` the way `server-smoke.test.ts` does: start the app with `listenLocally`,
   call it with supertest, and check the status and the JSON.

An error an endpoint throws is answered with its status's name alone, and its stack trace is logged:
its message never reaches the client. One with no status is a 500,
`{ "error": "Internal Server Error" }`. The error of an upstream service's client carries that service's
status: an endpoint that lets a 401 from one through answers its own caller 401, so catch it and answer
with your own. This is `src/routes/errors.ts`, which `src/server.ts` mounts
after the routes.
