import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import { createWriteStream } from 'node:fs';
import { once } from 'node:events';
import { Agent, request as httpRequest, type IncomingMessage, type Server } from 'node:http';
import { connect, type AddressInfo, type Socket } from 'node:net';
import { Readable, Writable } from 'node:stream';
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
        throw Object.assign(new Error('secret detail'), {
          status: 200,
          statusCode: 499,
        });
      });
      app.get('/api/probe/set-status', (_req, res) => {
        res.status(503);
        throw new Error('secret detail');
      });
      app.get('/api/probe/headers', () => {
        const headers = { 'Retry-After': '30' };
        throw Object.assign(new Error('secret detail'), {
          status: 429,
          headers,
        });
      });
      app.get('/api/probe/other-headers', () => {
        const headers = { 'Set-Cookie': 'secret', 'Full name': 'not a header' };
        throw Object.assign(new Error('secret detail'), { headers });
      });
      app.get('/api/probe/database', () => {
        const fromDriver = { errno: 1062, code: 'ER_DUP_ENTRY' };
        throw Object.assign(new Error('secret detail'), {
          ...fromDriver,
          status: 400,
        });
      });
      app.get('/api/probe/credentials', () => {
        throw Object.assign(new Error('upstream'), {
          config: { authorization: 'Bearer secret' },
        });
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
      app.get('/api/probe/bad-header', () => {
        const headers = {
          'Retry-After': 'a\nb',
          ':status': '502',
          'X-Detail': 'a\nb',
        };
        throw Object.assign(new Error('secret detail'), {
          status: 409,
          headers,
        });
      });
      // The error of an upstream service's client, with that service's reply in it.
      app.get('/api/probe/upstream', () => {
        const headers = {
          'set-cookie': 'secret',
          'www-authenticate': 'Basic',
          'transfer-encoding': 'chunked',
          'content-encoding': 'gzip',
          'retry-after': 7,
        };
        throw Object.assign(new Error('secret detail'), {
          status: 401,
          headers,
        });
      });
      app.post('/api/probe/forward', async (req) => {
        const body = req as unknown as RequestInit['body'];
        const nowhere = 'http://127.0.0.1:1/';
        await fetch(nowhere, {
          method: 'POST',
          body,
          duplex: 'half',
        } as RequestInit);
      });
      app.post('/api/probe/forward-web', async (req) => {
        const init = { method: 'POST', body: Readable.toWeb(req), duplex: 'half' };
        await fetch('http://127.0.0.1:1/', init as unknown as RequestInit);
      });
      app.post('/api/probe/stuck-pipe', (req, _res, next) => {
        req.pipe(stuck);
        req.once('data', () => next(new Error('secret detail')));
      });
      app.post('/api/probe/form', express.urlencoded({ extended: true, parameterLimit: 1 }));
      app.post('/api/probe/fails-twice', (_req, _res, next) => {
        next(Object.assign(new Error('secret detail'), { status: 400 }));
        throw new Error('secret detail');
      });
      app.get('/api/probe/plain-object', () => {
        throw Object.assign(Object.create(null) as object, {
          status: 404,
          message: 'no such',
        });
      });
      app.get('/api/probe/no-stack', () => {
        throw Object.assign(new Error('bare'), { stack: undefined });
      });
      app.get('/api/probe/cause', () => {
        throw new Error('outer', { cause: new Error('inner') });
      });
      app.get('/api/probe/download', (_req, res) => {
        res.set({
          'Cache-Control': 'public, max-age=31536000',
          'Content-Disposition': 'attachment; filename="report.csv"',
          'Transfer-Encoding': 'chunked',
          'X-Kept': 'yes',
        });
        res.statusMessage = 'All good';
        throw new Error('secret detail');
      });
      app.get('/api/probe/own-unzip', () => {
        const failure = { code: 'Z_BUF_ERROR', status: 502 };
        throw Object.assign(new Error('secret detail'), failure);
      });
      app.get('/api/probe/half-sent', (_req, res) => {
        res.write('partial');
        throw new Error('secret detail');
      });
    },
  };
});

let server: Server;
/** A destination that never takes more than its first piece. */
const stuck = new Writable({ write: () => undefined });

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

  it('answers 415 for a body in an encoding it cannot read', async () => {
    const res = await request(server)
      .post('/api/probe/body')
      .set({ 'Content-Type': 'application/json', 'Content-Encoding': 'compress' })
      .send('{}');
    expectJsonError(res, 415, 'body: unsupported content encoding "compress"');
  });

  it.each([
    ['too many fields', 'a=1&b=2', 413, 'body: too many parameters'],
    ['fields nested too deep', `a${'[b]'.repeat(40)}=1`, 400, 'body: The input exceeded the depth'],
  ])('refuses a form with %s', async (_name, form, status, error) => {
    expectJsonError(await request(server).post('/api/probe/form').send(form), status, error);
  });

  it.each([
    ['gzip', 'body: incorrect header check'],
    ['br', 'body: Decompression failed'],
    ['zstd', 'body: Unknown frame descriptor'],
  ])('answers 400 for a body that is not the %s it says it is', async (encoding, error) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server)
      .post('/api/probe/body')
      .set({
        'Content-Type': 'application/json',
        'Content-Encoding': encoding,
      })
      .send('{"not":"compressed"}');
    expectJsonError(res, 400, error);
    expect(log).not.toHaveBeenCalled();
  });

  it('takes a JSON body and an encoded path', async () => {
    expect((await post('{"a":1}')).body).toEqual({ received: { a: 1 } });
    expect((await request(server).get('/api/probe/path/a%20b')).body).toEqual({
      id: 'a b',
    });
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
    ['bad-header', 409, 'Conflict'],
    ['plain-object', 404, 'Not Found'],
    ['own-unzip', 502, 'Bad Gateway'],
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

  it("keeps back an upstream service's headers, all but how long to wait", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server).get('/api/probe/upstream');
    expectJsonError(res, 401, 'Unauthorized');
    expect(res.headers).not.toHaveProperty('set-cookie');
    expect(res.headers).not.toHaveProperty('www-authenticate');
    expect(res.headers['retry-after']).toBe('7');
  });

  it.each(['forward', 'forward-web', 'stuck-pipe'])(
    'answers when the body is left unread: %s',
    async (probe) => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const res = await request(server).post(`/api/probe/${probe}`).send(Buffer.alloc(5_000_000));
      expectJsonError(res, 500, 'Internal Server Error');
    },
  );

  it('does not end an upload it stopped as if it were whole', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await request(server).post('/api/probe/stuck-pipe').send(Buffer.alloc(5_000_000));
    expect(stuck.writableEnded).toBe(false);
  });

  it('answers the first of two errors', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(server).post('/api/probe/fails-twice').send('some body');
    expectJsonError(res, 400, 'Bad Request');
  });

  it.each([
    ['plain-object', /^Not an Error: no such$/],
    ['no-stack', /^Error: bare$/],
    ['cause', /^Error: outer\n[^]*\nCaused by: Error: inner\n +at /],
  ])('logs what failed: %s', async (probe, line) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await request(server).get(`/api/probe/${probe}`);
    expect(log).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(line));
  });

  it('drops what was said about the answer that was not sent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { port } = server.address() as AddressInfo;
    const sent = httpRequest({ host: '127.0.0.1', port, path: '/api/probe/download' }).end();
    const [raw] = (await once(sent, 'response')) as [IncomingMessage];
    raw.resume();
    expect(raw.statusMessage).toBe('Internal Server Error');
    const res = await request(server).get('/api/probe/download');
    expectJsonError(res, 500, 'Internal Server Error');
    expect(res.headers).not.toHaveProperty('content-disposition');
    expect(res.headers).not.toHaveProperty('transfer-encoding');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-kept']).toBe('yes');
  });

  it('logs nothing for a client that leaves before its body is in', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { port } = server.address() as AddressInfo;
    const connected = once(server, 'connection') as Promise<[Socket]>;
    const socket = connect(port, '127.0.0.1');
    const [served] = await connected;
    const left = new Promise((gone) => served.once('close', gone));
    socket.write(
      'POST /api/probe/body HTTP/1.1\r\nHost: a\r\nContent-Type: application/json\r\n' +
        'Content-Length: 50\r\n\r\n{',
    );
    await once(server, 'request');
    socket.destroy();
    await left;
    await new Promise((next) => setImmediate(next));
    expect(log).not.toHaveBeenCalled();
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
