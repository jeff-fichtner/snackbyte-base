import { once } from 'node:events';
import type { Server } from 'node:http';
import type { Express } from 'express';

/**
 * Starts `app` on 127.0.0.1 at a free port, for supertest to call: `request(server).get('/')`.
 *
 * Handed the app itself, supertest listens on every address and then calls 127.0.0.1. On macOS
 * another program listening on 127.0.0.1 alone can hold that same port, and the request reaches
 * that program instead of the app. Listening on 127.0.0.1 makes the system pick a port nothing
 * there holds. Close the server with `close` when the test is done.
 */
export async function listenLocally(app: Express): Promise<Server> {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

/** Stops a server started by `listenLocally`. */
export function close(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}
