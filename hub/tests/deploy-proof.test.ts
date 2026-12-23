// The deploy proof's offline parts: every value is a required flag, compose makes the app with the
// server --api names, create goes as far as its first cloud call, and the checks it runs against a
// deployed app pass a sound one and name what is wrong with an unsound one.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { checkApp, parseFlags } from '../deploy-proof.mjs';
import { remove, repoRoot } from './helpers';

describe('the deploy proof flags', () => {
  it('reads --name=value flags', () => {
    expect(parseFlags(['--dir=/x', '--env=staging'], ['dir', 'env'])).toEqual({
      dir: '/x',
      env: 'staging',
    });
  });

  it('names every missing or empty required flag', () => {
    expect(() => parseFlags(['--dir='], ['dir', 'project'])).toThrow('missing --dir, --project');
  });

  it('refuses a flag it does not know, and a bare word', () => {
    expect(() => parseFlags(['--dir=/x', '--zone=a'], ['dir'])).toThrow('unknown flag --zone');
    expect(() => parseFlags(['dir'], ['dir'])).toThrow('not a --name=value flag');
  });
});

describe('the deploy proof steps before the first cloud call', () => {
  let scratch: string;
  let calls: string;
  let env: NodeJS.ProcessEnv;

  beforeAll(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'hub-proof-')));
    calls = join(scratch, 'gcloud-calls');
    // A stand-in gcloud, first on PATH, that writes down each call and refuses it: no step here
    // reaches the real one.
    const bin = join(scratch, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'gcloud'),
      `#!/bin/sh\necho "$*" >> '${calls}'\necho 'the stand-in refuses' >&2\nexit 1\n`,
    );
    chmodSync(join(bin, 'gcloud'), 0o755);
    env = {
      ...process.env,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    };
  });
  afterAll(() => remove(scratch));

  const proof = (...args: string[]) =>
    spawnSync('node', ['hub/deploy-proof.mjs', ...args], { cwd: repoRoot, encoding: 'utf8', env });
  const target = [
    '--project=p',
    '--region=r',
    '--service=s',
    '--run-sa=run',
    '--deployer=d',
    '--env=staging',
  ];

  it.each([
    { api: 'node', holds: 'server/package.json', image: 'FROM node:' },
    { api: 'dotnet', holds: 'server/global.json', image: 'FROM mcr.microsoft.com/dotnet/' },
    { api: 'python', holds: 'server/pyproject.toml', image: 'FROM python:' },
  ])('composes and commits the $api app, then asks if its service is free', (choice) => {
    const { api, holds, image } = choice;
    const dir = join(scratch, api);
    const composed = proof('compose', `--api=${api}`, `--dir=${dir}`);
    expect(composed.status, composed.stderr).toBe(0);
    expect(composed.stdout).toContain(`composed a React app with the ${api} server in ${dir}`);

    expect(existsSync(join(dir, holds))).toBe(true);
    const dockerfile = readFileSync(join(dir, 'Dockerfile'), 'utf8');
    const runtime = dockerfile.slice(dockerfile.lastIndexOf('\nFROM ') + 1);
    expect(runtime.startsWith(image), runtime.split('\n')[0]).toBe(true);
    const git = (...args: string[]) =>
      spawnSync('git', args, { cwd: dir, encoding: 'utf8' }).stdout;
    expect(git('log', '--format=%s')).toBe('hub deploy proof\n');
    expect(git('status', '--porcelain')).toBe('');
    expect(existsSync(calls)).toBe(false);

    const created = proof('create', `--dir=${dir}`, ...target);
    expect(created.status).toBe(1);
    expect(created.stderr).toContain('could not confirm s is free:\nthe stand-in refuses');
    expect(readFileSync(calls, 'utf8')).toBe(
      'run services describe s --project=p --region=r --format=value(metadata.name)\n',
    );
    expect(existsSync(join(dir, '.proof.json'))).toBe(false);
    remove(calls);
  });

  it.each([
    { what: 'no --api', args: [], says: 'compose: missing --api' },
    {
      what: 'an unknown --api',
      args: ['--api=rust'],
      says: '--api must be one of node, dotnet, python',
    },
    {
      what: 'the choice with no API to check',
      args: ['--api=none'],
      says: '--api must be one of node, dotnet, python',
    },
  ])('refuses $what, and makes nothing', ({ args, says }) => {
    const dir = join(scratch, 'refused');
    const run = proof('compose', ...args, `--dir=${dir}`);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(says);
    expect(existsSync(dir)).toBe(false);
  });
});

interface Fake {
  environment: string;
  number: string;
  robots: string | null;
  auth?: string;
}

describe('the deploy proof checks', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  async function serve(fake: Fake): Promise<string> {
    server = createServer((req, res) => {
      if (fake.auth && req.headers.authorization !== fake.auth) {
        res.writeHead(403).end();
        return;
      }
      const headers: Record<string, string> = fake.robots ? { 'X-Robots-Tag': fake.robots } : {};
      if (req.url === '/api/health') {
        res.writeHead(200, { ...headers, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok', uptime: 1, timestamp: 'now' }));
      } else if (req.url === '/api/version') {
        res.writeHead(200, { ...headers, 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ number: fake.number, environment: fake.environment }));
      } else {
        res.writeHead(200, { ...headers, 'Content-Type': 'text/html' });
        res.end('<html><body><div id="root"><main>hi</main></div></body></html>');
      }
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  const staging = { env: 'staging', tag: 'v0.1.0-dev', noindex: true };

  it('passes a sound staging app, with or without the leading v', async () => {
    const url = await serve({ environment: 'staging', number: '0.1.0-dev', robots: 'noindex' });
    expect(await checkApp({ url, ...staging })).toEqual([]);
    server!.close();
    const url2 = await serve({ environment: 'staging', number: 'v0.1.0-dev', robots: 'noindex' });
    expect(await checkApp({ url: url2, ...staging })).toEqual([]);
  });

  it('sends the identity token it is given', async () => {
    const url = await serve({
      environment: 'staging',
      number: '0.1.0-dev',
      robots: 'noindex',
      auth: 'Bearer t',
    });
    expect(await checkApp({ url, ...staging, headers: { Authorization: 'Bearer t' } })).toEqual([]);
    expect((await checkApp({ url, ...staging })).length).toBeGreaterThan(0);
  });

  it('names a wrong environment and a missing noindex', async () => {
    const url = await serve({ environment: 'production', number: '0.1.0-dev', robots: null });
    const failures = await checkApp({ url, ...staging });
    expect(failures).toHaveLength(2);
    expect(failures[0]).toContain('/api/version reports v0.1.0-dev and staging');
    expect(failures[1]).toContain('noindex on for staging');
  });
});
