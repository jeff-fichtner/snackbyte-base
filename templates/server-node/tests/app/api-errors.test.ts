import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { Agent, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import express, { type Express } from 'express';
import request from 'supertest';
import { createApp } from '../../src/server.js';
import { close, listenLocally } from '../support/listen.js';

// Every error under /api is JSON, { error }, never Express's HTML page. The app's own routes are
// joined by endpoints that fail in each way, so the requests run through the app as it is built.
vi.mock('../../src/routes/index.js', async (importActual) => {
  const actual = await importActual<typeof import('../../src/routes/index.js')>();
  return {
    registerRoutes(app: Express): void {
      actual.registerRoutes(app);
      app.post('/api/probe/body', express.json({ limit: 100 }), (req, res) => {
        res.json({ received: req.body });
      });
      app.get('/api/probe/path/:id', (req, res) => {
        res.json({ id: req.params.id });
      });
      app.get('/api/probe/throws', () => {
        throw new Error('secret detail');
      });
      app.get('/api/probe/rejects', async () => {
        await Promise.reject(new Error('secret detail'));
      });
      app.get('/api/probe/own-decode', () => {
        decodeURIComponent('%zz');
      });
      app.get('/api/probe/status', () => {
        throw Object.assign(new Error('secret detail'), { status: 409 });
      });
      app.get('/api/probe/odd-status', () => {
        throw Object.assign(new Error('secret detail'), { status: 200, statusCode: 499 });
      });
      app.get('/api/probe/set-status', (_req, res) => {
        res.status(503);
        throw new Error('secret detail');
      });
      app.get('/api/probe/headers', () => {
        const headers = { 'Retry-After': '30' };
        throw Object.assign(new Error('secret detail'), { status: 429, headers });
      });
      app.get('/api/probe/other-headers', () => {
        const headers = { 'Set-Cookie': 'secret', 'Full name': 'not a header' };
        throw Object.assign(new Error('secret detail'), { headers });
      });
      app.get('/api/probe/database', () => {
        const fromDriver = { errno: 1062, code: 'ER_DUP_ENTRY' };
        throw Object.assign(new Error('secret detail'), { ...fromDriver, status: 400 });
      });
      app.get('/api/probe/credentials', () => {
        throw Object.assign(new Error('upstream'), { config: { authorization: 'Bearer secret' } });
      });
      app.get('/api/probe/answers-too', (_req, res, next) => {
        next(new Error('secret detail'));
        res.json({ answered: true });
      });
      app.post('/api/probe/upload', (req, _res, next) => {
        req.pipe(createWriteStream('/no/such/folder/file').on('error', next));
      });
      app.get('/api/probe/not-an-error', () => {
        throw 'secret detail';
      });
      app.get('/api/probe/missing-file', (_req, res) => {
        res.sendFile('/no/such/secret detail');
      });
      app.get('/api/probe/half-described', (_req, res) => {
        res.type('html').set('Content-Encoding', 'gzip');
        throw new Error('secret detail');
      });
      app.get('/api/probe/half-sent', (_req, res) => {
        res.write('partial');
        throw new Error('secret detail');
      });
    },
  };
});

let server: Server;

beforeAll(async () => {
  server = await listenLocally(createApp('/no/web/build'));
});
afterAll(async () => {
  await close(server);
});
afterEach(() => {
  vi.restoreAllMocks();
});

function expectJsonError(res: request.Response, status: number, error: unknown): void {
  expect(res.headers['content-type']).toBe('application/json; charset=utf-8');
  expect(res.body).toEqual({ error });
  expect(res.status).toBe(status);
}

describe('input the server refuses says where and why', () => {
  const post = (body: string, type = 'application/json') =>
    request(server).post('/api/probe/body').set('Content-Type', type).send(body);

  it('answers 400 for a body that is not JSON', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expectJsonError(await post('nope'), 400, expect.stringMatching(/^body: \S.*JSON/));
    expect(log).not.toHaveBeenCalled();
  });

  it('answers 400 for a path that cannot be decoded', async () => {
    const res = await request(server).get('/api/probe/path/%zz');
    expectJsonError(res, 400, "path: Failed to decode param '%zz'");
  });

  it('answers 413 for a body over the size limit', async () => {
    const res = await post(JSON.stringify('x'.repeat(200)));
    expectJsonError(res, 413, 'body: request entity too large');
  });

  it('answers 415 for a body in a charset it cannot read', async () => {
    const res = await post('{}', 'application/json; charset=nope');
    expectJsonError(res, 415, 'body: unsupported charset "NOPE"');
  });

  it.each([
    ['gzip', 'body: incorrect header check'],
    ['br', 'body: Decompression failed'],
    ['zstd', 'body: Unknown frame descriptor'],
  ])('answers 400 for a body that is not the %s it says it is', async (encoding, error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server)
      .post('/api/probe/body')
      .set({ 'Content-Type': 'application/json', 'Content-Encoding': encoding })
      .send('{"not":"compressed"}');
    expectJsonError(res, 400, error);
    expect(log).not.toHaveBeenCalled();
  });

  it('takes a JSON body and an encoded path', async () => {
    expect((await post('{"a":1}')).body).toEqual({ received: { a: 1 } });
    expect((await request(server).get('/api/probe/path/a%20b')).body).toEqual({ id: 'a b' });
  });
});

describe('any other error under /api names its status alone, and is logged', () => {
  it.each([
    ['throws', 500, 'Internal Server Error'],
    ['rejects', 500, 'Internal Server Error'],
    ['own-decode', 500, 'Internal Server Error'],
    ['not-an-error', 500, 'Internal Server Error'],
    ['half-described', 500, 'Internal Server Error'],
    ['odd-status', 499, '499'],
    ['set-status', 503, 'Service Unavailable'],
    ['status', 409, 'Conflict'],
    ['database', 400, 'Bad Request'],
    ['missing-file', 404, 'Not Found'],
  ])('%s: %i', async (probe, status, error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server).get(`/api/probe/${probe}`);
    expectJsonError(res, status, error);
    expect(res.headers['content-encoding']).toBeUndefined();
    expect(log).toHaveBeenCalledOnce();
  });

  it('sends the headers the error carries', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server).get('/api/probe/headers');
    expectJsonError(res, 429, 'Too Many Requests');
    expect(res.headers['retry-after']).toBe('30');
  });

  it('keeps back the headers of an error that carries no status', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server).get('/api/probe/other-headers');
    expectJsonError(res, 500, 'Internal Server Error');
    expect(res.headers['set-cookie']).toBeUndefined();
  });

  it("logs the stack trace without the error's other properties", async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await request(server).get('/api/probe/credentials');
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^Error: upstream\n +at /));
  });

  it.each([
    ['closes', false],
    ['keeps', true],
  ])('answers a client that %s the connection once its upload is in', async (_name, keepAlive) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { port } = server.address() as AddressInfo;
    const agent = new Agent({ keepAlive });
    const upload = httpRequest({
      agent,
      host: '127.0.0.1',
      port,
      method: 'POST',
      path: '/api/probe/upload',
    });
    const answered = once(upload, 'response') as Promise<[IncomingMessage]>;
    const sent = once(upload, 'finish');
    upload.end(Buffer.alloc(30_000_000));
    const [[res]] = await Promise.all([answered, sent]);
    expect(res.statusCode).toBe(500);
    await once(res.resume(), 'end');
    // A connection left open keeps the server from closing for seconds.
    agent.destroy();
  });

  it('lets an answer the endpoint sends after its error stand', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server).get('/api/probe/answers-too');
    expect(res.body).toEqual({ answered: true });
  });

  it('closes the connection when the answer had already begun', async () => {
    await expect(request(server).get('/api/probe/half-sent')).rejects.toThrow();
  });
});
