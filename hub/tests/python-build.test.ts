// The Python server's build, driven from outside the template the way an app's root scripts drive
// it: in an app that holds the one manifest, the built server reports the environment it was built
// for, and it starts only when its deploy says which version it is.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { remove, repoRoot, startGroup, stop, waitFor } from './helpers';

const template = join(repoRoot, 'templates/server-python');
const BUILT = /(^|\/)(out|\.venv|__pycache__|\.\w+_cache)(\/|$)/;
const RUN = ['run', '--locked', 'python'];

describe('the Python server build', () => {
  let app: string;
  let server: string;
  let running: ChildProcess | undefined;

  beforeEach(() => {
    app = realpathSync(mkdtempSync(join(tmpdir(), 'python-build-')));
    server = join(app, 'server');
    mkdirSync(server);
    cpSync(template, server, {
      recursive: true,
      filter: (src) => !BUILT.test(src.slice(template.length)),
    });
    rmSync(join(server, 'environments.json'));
    cpSync(join(repoRoot, 'environments.json'), join(app, 'environments.json'));
  });
  afterEach(() => {
    stop(running);
    running = undefined;
    remove(app);
  });

  const uv = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
    spawnSync('uv', args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });

  it('refuses an environment the manifest does not list, naming it', () => {
    const build = uv(server, [...RUN, 'build.py'], { APP_ENV_NAME: 'qa' });
    expect(build.status).not.toBe(0);
    expect(build.stderr).toContain("APP_ENV_NAME='qa' is not an environment in");
  });

  it('bakes the environment it is built for, and needs its version to start', async () => {
    const build = uv(server, [...RUN, 'build.py'], { APP_ENV_NAME: 'staging' });
    expect(build.status, build.stderr).toBe(0);
    const out = join(server, 'out');

    const refused = uv(out, [...RUN, '-m', 'api'], { APP_VERSION: '' });
    expect(refused.status).not.toBe(0);
    expect(refused.stderr).toContain('APP_VERSION is required and is not set.');

    const port = 8291;
    running = startGroup(out, 'uv', [...RUN, '-m', 'api'], {
      ...process.env,
      PORT: String(port),
      APP_VERSION: 'v1.2.3-dev',
      BUILD_GIT_COMMIT: 'abc1234',
      BUILD_DATE: '2026-11-17T00:00:00Z',
    });
    await waitFor(`http://localhost:${port}/api/health`, 30_000);
    const res = await fetch(`http://localhost:${port}/api/version`);
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(await res.json()).toEqual({
      number: 'v1.2.3-dev',
      commit: 'abc1234',
      buildDate: '2026-11-17T00:00:00Z',
      environment: 'staging',
    });
  }, 60_000);
});
