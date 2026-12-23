// The hub stages the composed app in git and commits nothing, so the app's checks, which read git's
// list of tracked files, see the app as it is on disk.
import { describe, it, expect } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { copyRepo, freshCopy, remove, runInit } from './helpers';

const ident = ['-c', 'user.email=t@t', '-c', 'user.name=t'];
const CHOICES = ['--api=dotnet', '--render=dynamic', '--name=demo'];

/** Keeps the version lookup off the network: the template's URL points nowhere. */
const offline: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_COUNT: '1',
  GIT_CONFIG_KEY_0: 'url./nonexistent/unreachable.git.insteadOf',
  GIT_CONFIG_VALUE_0: 'https://github.com/jeff-fichtner/snackbyte-base.git',
};

/** Makes `dir` a repository whose first commit holds a copy of this repo at `app`. */
function asRepo(dir: string, app: string): (...a: string[]) => string {
  mkdirSync(app, { recursive: true });
  copyRepo(app);
  const git = (...a: string[]) => execFileSync('git', a, { cwd: dir, encoding: 'utf8' });
  git('init', '-q');
  git('add', '-A');
  git(...ident, 'commit', '-qm', 'seed');
  return git;
}

function inScratch(name: string, body: (dir: string) => void): void {
  const dir = freshCopy(`hub-stage-${name}`);
  try {
    body(dir);
  } finally {
    remove(dir);
  }
}

describe('the spin-up in git', () => {
  it("is staged, not committed, so the app's env check passes straight away", () => {
    inScratch('repo', (outer) => {
      const app = join(outer, 'app');
      const git = asRepo(outer, app);
      const run = runInit(app, CHOICES, offline);
      expect(run.status, run.stderr).toBe(0);
      expect(run.stdout).toMatch(/Staged the spin-up in git; nothing is committed\./);

      const status = git('status', '--porcelain', '--', 'app').split('\n').filter(Boolean);
      expect(status.filter((line) => line[1] !== ' ')).toEqual([]);
      expect(git('rev-list', '--count', 'HEAD').trim()).toBe('1');
      const tracked = git('ls-files', '--', 'app').split('\n').filter(Boolean);
      expect(tracked.filter((file) => !existsSync(join(outer, file)))).toEqual([]);

      const check = spawnSync('node', ['scripts/check-env-files.mjs'], {
        cwd: app,
        encoding: 'utf8',
      });
      expect(check.status, check.stderr).toBe(0);
    });
  });

  it("leaves files outside the app's folder unstaged", () => {
    inScratch('nested', (outer) => {
      const app = join(outer, 'app');
      const git = asRepo(outer, app);
      writeFileSync(join(outer, 'notes.txt'), 'not part of the app\n');
      expect(runInit(app, CHOICES, offline).status).toBe(0);
      expect(git('status', '--porcelain', '--', 'notes.txt').trim()).toBe('?? notes.txt');
    });
  });

  it('leaves behind a Python environment installed before composing', () => {
    inScratch('venv', (dir) => {
      mkdirSync(join(dir, 'templates/server-python/.venv'));
      const run = runInit(dir, ['--api=python', '--render=dynamic', '--name=demo'], offline);
      expect(run.status, run.stderr).toBe(0);
      expect(existsSync(join(dir, 'server/pyproject.toml'))).toBe(true);
      expect(existsSync(join(dir, 'server/.venv'))).toBe(false);
    });
  });

  it('says to make a repository first when the folder is not one', () => {
    inScratch('plain', (dir) => {
      const run = runInit(dir, CHOICES, offline);
      expect(run.status, run.stderr).toBe(0);
      expect(run.stderr).toMatch(/not a git repository[\s\S]*git init && git add -A/);
    });
  });
});
