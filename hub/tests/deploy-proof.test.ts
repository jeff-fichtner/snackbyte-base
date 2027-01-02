// The deploy proof's offline parts: every value is a required flag, compose makes the app with the
// server --api names from what git tracks, create and delete make the right calls against a stand-in
// gcloud, and the checks it runs against a deployed app pass a sound one and name what is wrong with
// an unsound one.
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';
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
import { freshCopy, remove, repoRoot } from './helpers';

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
    expect(created.stderr).toContain(
      'could not confirm the name is free (service):\nthe stand-in refuses',
    );
    expect(readFileSync(calls, 'utf8')).toBe(
      'run services describe s --region=r --project=p --format=value(name)\n',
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

describe('the deploy proof composes', () => {
  let scratch: string;
  let checkout: string;
  const git = (cwd: string, ...args: string[]) => {
    const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
    const ran = spawnSync('git', [...identity, ...args], { cwd, encoding: 'utf8' });
    expect(ran.status, ran.stderr).toBe(0);
    return ran.stdout;
  };

  beforeAll(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'hub-proof-')));
    checkout = freshCopy('hub-proof-checkout');
    git(checkout, 'init', '-q');
    git(checkout, 'add', '-A');
  });
  afterAll(() => {
    remove(scratch);
    remove(checkout);
  });

  it('leaves out local files, and leaves the repository around the new folder alone', () => {
    mkdirSync(join(checkout, '.claude'), { recursive: true });
    for (const local of ['NOTES.local.md', '.claude/settings.local.json']) {
      writeFileSync(join(checkout, local), 'local');
    }
    git(scratch, 'init', '-q');
    const dir = join(scratch, 'app');
    const env = {
      ...process.env,
      GIT_AUTHOR_NAME: 't',
      GIT_AUTHOR_EMAIL: 't@t',
      GIT_COMMITTER_NAME: 't',
      GIT_COMMITTER_EMAIL: 't@t',
    };
    const composed = spawnSync(
      'node',
      ['hub/deploy-proof.mjs', 'compose', '--api=node', `--dir=${dir}`],
      { cwd: checkout, encoding: 'utf8', env },
    );
    expect(composed.status, composed.stderr).toBe(0);

    const files = git(dir, 'ls-files').split('\n');
    expect(files).toEqual(expect.arrayContaining(['package.json', 'server/package.json']));
    expect(files.filter((file) => file.includes('local'))).toEqual([]);
    expect(existsSync(join(dir, 'NOTES.local.md'))).toBe(false);
    expect(git(scratch, 'ls-files')).toBe('');
  });
});

describe('the deploy proof creates and deletes', () => {
  let scratch: string;
  let dir: string;
  let env: NodeJS.ProcessEnv;
  const upload = 'gs://my_p_r_cloudbuild/source/hub-proof-s-';

  /** What the stand-in gcloud does for each call; one it is not told about succeeds silently. */
  const answers = {
    'run services describe': "echo 'Cannot find service [s]' >&2; exit 1",
    'artifacts packages describe': "echo 'NOT_FOUND: Requested entity was not found.' >&2; exit 1",
    'storage buckets list': 'echo my_p_r_cloudbuild',
    'builds submit': "echo 'connection lost' >&2; exit 1",
  };

  function gcloud(told: Record<string, string>): void {
    const cases = Object.entries(told).map(([call, does]) => `'${call} '*) ${does} ;;`);
    writeFileSync(
      join(scratch, 'bin', 'gcloud'),
      `#!/bin/sh\necho "$*" >> '${join(scratch, 'calls')}'\ncase "$*" in\n${cases.join('\n')}\nesac\n`,
      { mode: 0o755 },
    );
  }

  beforeEach(() => {
    scratch = realpathSync(mkdtempSync(join(tmpdir(), 'hub-proof-')));
    mkdirSync(join(scratch, 'bin'));
    env = { ...process.env, PATH: `${join(scratch, 'bin')}${delimiter}${process.env.PATH}` };
    dir = join(scratch, 'app');
    mkdirSync(dir);
    writeFileSync(join(dir, 'cloudbuild.yaml'), '');
    const git = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
    spawnSync('git', ['init', '-q'], { cwd: dir });
    spawnSync('git', ['add', 'cloudbuild.yaml'], { cwd: dir });
    spawnSync('git', [...git, 'commit', '-q', '-m', 'app'], { cwd: dir });
  });
  afterEach(() => remove(scratch));

  const proof = (...args: string[]) =>
    spawnSync('node', ['hub/deploy-proof.mjs', ...args], { cwd: repoRoot, encoding: 'utf8', env });
  const create = () =>
    proof(
      'create',
      `--dir=${dir}`,
      '--project=my.p',
      '--region=r',
      '--service=s',
      '--run-sa=run',
      '--deployer=d',
      '--env=staging',
    );
  /** The calls since the last time this was asked, each without its flags. */
  const calls = () => {
    const made = readFileSync(join(scratch, 'calls'), 'utf8').trim().split('\n');
    remove(join(scratch, 'calls'));
    return made.map((call) => call.replace(/ --.*$/, ''));
  };

  it('records what the build makes before submitting it, so a failed submit can be deleted', () => {
    gcloud(answers);
    const created = create();
    expect(created.status).toBe(1);
    expect(created.stderr).toContain('connection lost');
    expect(readFileSync(join(scratch, 'calls'), 'utf8')).toContain(
      ` --gcs-source-staging-dir=${upload}`,
    );
    calls();

    // The build the submit started is still running when delete looks for it, and ends once cancelled.
    const running = join(scratch, 'running');
    writeFileSync(running, '');
    gcloud({
      'builds list': `if [ -e '${running}' ]; then echo b1; fi`,
      'builds cancel': `rm '${running}'`,
      'run services delete': "echo 'Cannot find service [s]' >&2; exit 1",
    });
    const deleted = proof('delete', `--dir=${dir}`);
    expect(deleted.status, deleted.stderr).toBe(0);
    expect(calls()).toEqual([
      'builds list',
      'builds cancel b1',
      'builds list',
      'run services delete s',
      'artifacts packages delete s',
      'storage rm',
      'projects remove-iam-policy-binding my.p',
      'iam service-accounts delete run@my.p.iam.gserviceaccount.com',
    ]);
    expect(existsSync(dir)).toBe(false);
  });

  it('deletes nothing while it cannot tell whether a build is running', () => {
    gcloud(answers);
    create();
    calls();
    gcloud({ 'builds list': "echo 'no network' >&2; exit 1" });
    const deleted = proof('delete', `--dir=${dir}`);
    expect(deleted.status).toBe(1);
    expect(deleted.stderr).toContain('no network');
    expect(calls()).toEqual(['builds list']);
    expect(existsSync(join(dir, '.proof.json'))).toBe(true);
  });

  it.each([
    {
      what: 'a service has the name',
      told: { 'run services describe': 'echo s' },
      says: 'a Cloud Run service named s already exists in r',
    },
    {
      what: 'images have the name',
      told: { 'artifacts packages describe': 'echo s' },
      says: 'cloud-run-source-deploy in r already holds images named s',
    },
    {
      what: 'the project has no bucket for the upload',
      told: { 'storage buckets list': ':' },
      says: 'gcloud storage buckets create gs://my_p_r_cloudbuild --project=my.p --location=r',
    },
  ])('creates nothing when $what', ({ told, says }) => {
    gcloud({ ...answers, ...told });
    const created = create();
    expect(created.status).toBe(1);
    expect(created.stderr).toContain(says);
    expect(calls().filter((call) => /create|add-iam|submit/.test(call))).toEqual([]);
    expect(existsSync(join(dir, '.proof.json'))).toBe(false);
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
