// The composed app's `npm run dev` leaves nothing running, however it ends. A process that outlives it
// holds its port, and the next `npm run dev` cannot start.
import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync, type ChildProcess } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { freshCopy, linkInstalls, remove, repoRoot, runInit, startGroup, waitFor } from './helpers';

interface Running {
  pid: number;
  parent: number;
  group: number;
  command: string;
}

/** Every process on this machine. */
function processes(): Running[] {
  const { stdout } = spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,pgid=,command='], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout.split('\n').flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    if (!match) return [];
    const [pid, parent, group] = match.slice(1, 4).map(Number);
    return [{ pid, parent, group, command: match[4] }];
  });
}

/** The process `root` and everything started under it. */
function treeOf(root: number): Running[] {
  const all = processes();
  const tree = all.filter(({ pid }) => pid === root);
  for (const { pid } of tree) tree.push(...all.filter(({ parent }) => parent === pid));
  return tree;
}

/** Those of `started` that still run (a process id given to another command since is not one). */
function stillRunning(started: Running[]): string[] {
  const now = new Map(processes().map(({ pid, command }) => [pid, command]));
  return started.filter(({ pid, command }) => now.get(pid) === command).map((p) => p.command);
}

/** Kills a process, or a whole group given as a negative id, unless it has gone. */
function killLeft(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    /* nothing was left */
  }
}

const ENDINGS = {
  'the web part stops': (_dev: ChildProcess, tree: Running[]) => {
    const vite = tree.find(({ command }) => /node_modules\/\.bin\/vite /.test(command));
    process.kill(vite!.pid, 'SIGKILL');
  },
  // A terminal sends these to the whole process group of the command it runs.
  'Ctrl-C is pressed': (dev: ChildProcess) => process.kill(-dev.pid!, 'SIGINT'),
  'Ctrl-C is pressed again and again': async (dev: ChildProcess) => {
    for (let press = 0; press < 12; press += 1) {
      try {
        process.kill(-dev.pid!, 'SIGINT');
      } catch {
        return; // the whole group has gone
      }
      await new Promise((next) => setTimeout(next, 40));
    }
  },
  'the terminal closes': (dev: ChildProcess) => process.kill(-dev.pid!, 'SIGHUP'),
  'its process group is killed': (dev: ChildProcess) => process.kill(-dev.pid!, 'SIGKILL'),
};

describe.each([
  { api: 'node', template: 'server-node', vitePort: 8276, apiPort: 8277 },
  { api: 'dotnet', template: 'server-dotnet', vitePort: 8278, apiPort: 8279 },
  { api: 'python', template: 'server-python', vitePort: 8280, apiPort: 8281 },
])('npm run dev (--api=$api)', ({ api, template, vitePort, apiPort }) => {
  let dir: string | undefined;
  let started: Running[] = [];
  let group: number | undefined;

  afterEach(() => {
    // Whatever a failed test left behind: its process group, then anything recorded outside it.
    if (group !== undefined) killLeft(-group);
    for (const one of started) {
      if (stillRunning([one]).length) killLeft(one.pid);
    }
    started = [];
    group = undefined;
    remove(dir);
  });

  it.each(Object.entries(ENDINGS))(
    'leaves nothing running when %s',
    async (_name, end) => {
      dir = freshCopy(`hub-dev-stop-${api}`);
      const init = runInit(dir, [`--api=${api}`, '--render=dynamic', '--name=demo']);
      expect(init.status, init.stderr).toBe(0);
      linkInstalls(dir, { web: 'web-react', server: template });
      const log = join(dir, 'dev.log');
      const dev = startGroup(
        dir,
        'npm',
        ['run', 'dev', '--', '--port', String(vitePort), '--strictPort'],
        { ...process.env, PORT: String(apiPort), API_URL: `http://localhost:${apiPort}` },
        log,
      );
      group = dev.pid;
      try {
        await waitFor(`http://localhost:${vitePort}/api/health`, 120_000);
      } catch (error) {
        started = treeOf(dev.pid!);
        throw new Error(`${(error as Error).message}\n${readFileSync(log, 'utf8')}`);
      }
      started = treeOf(dev.pid!);
      // In the terminal's process group, Ctrl-Z pauses every part and none takes what is typed next.
      expect(started.filter(({ group }) => group !== dev.pid)).toEqual([]);

      await end(dev, started);
      await expect.poll(() => stillRunning(started), { timeout: 10_000 }).toEqual([]);
      expect(readFileSync(log, 'utf8')).not.toContain('npm run dev needs');
    },
    150_000,
  );

  // A start script has no job control: all it runs shares one process group with `npm run dev`.
  it.runIf(api === 'node')(
    'leaves alone what it did not start',
    async () => {
      dir = freshCopy('hub-dev-shared');
      const init = runInit(dir, [`--api=${api}`, '--render=dynamic', '--name=demo']);
      expect(init.status, init.stderr).toBe(0);
      linkInstalls(dir, { web: 'web-react', server: template });
      const script = `npm run dev -- --port ${vitePort} --strictPort & sleep 2; (sleep 97 &); wait`;
      const shell = startGroup(dir, 'sh', ['-c', script], {
        ...process.env,
        PORT: String(apiPort),
        API_URL: `http://localhost:${apiPort}`,
      });
      group = shell.pid;
      const other = () =>
        processes().find((one) => one.group === shell.pid && one.command === 'sleep 97');
      await waitFor(`http://localhost:${vitePort}/api/health`, 60_000);
      await expect.poll(other, { timeout: 10_000 }).toBeDefined();
      const tree = treeOf(shell.pid!).filter(({ pid }) => pid !== shell.pid);
      started = [...tree, other()!];

      ENDINGS['the web part stops'](shell, tree);
      await expect.poll(() => stillRunning(tree), { timeout: 10_000 }).toEqual([]);
      expect(other()).toBeDefined();
    },
    90_000,
  );
});

// Parts no server template has, so an app here is only the runner and two parts: one that ends when
// told to, which makes the runner stop the other.
describe('npm run dev, when a part does not stop by itself', () => {
  let dir: string;
  let dev: ChildProcess | undefined;

  /** The processes of the run: all it starts share the process group of `npm run dev`. */
  const running = () =>
    processes()
      .filter(({ group }) => group === dev!.pid)
      .map(({ command }) => command);

  /** Starts an app whose other part runs `command`, resolving once that part has written `up`. */
  async function start(command: string, files: Record<string, string>, env = process.env) {
    dir = realpathSync(mkdtempSync(join(tmpdir(), 'hub-dev-part-')));
    cpSync(join(repoRoot, 'hub/files/scripts'), join(dir, 'scripts'), { recursive: true });
    const wait = "const { existsSync } = require('node:fs');\n";
    const scripts = {
      dev: 'node scripts/dev.mjs',
      'dev:first': 'node first.cjs',
      'dev:other': command,
    };
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo', scripts }));
    writeFileSync(
      join(dir, 'first.cjs'),
      `${wait}setInterval(() => existsSync('end') && process.exit(0), 20);\n`,
    );
    mkdirSync(join(dir, 'other'));
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(join(dir, 'other', name), text, { mode: 0o755 });
    }
    dev = startGroup(dir, 'npm', ['run', 'dev'], { ...env, APP_DIR: dir }, join(dir, 'dev.log'));
    await expect.poll(() => existsSync(join(dir, 'up')), { timeout: 20_000 }).toBe(true);
  }

  /** Ends the first part and resolves with the exit code of `npm run dev`. */
  async function endFirst(): Promise<number | null> {
    const exited = new Promise<number | null>((done) => dev!.once('exit', done));
    writeFileSync(join(dir, 'end'), '');
    return exited;
  }

  afterEach(() => {
    if (dev?.pid !== undefined) killLeft(-dev.pid);
    dev = undefined;
    remove(dir);
  });

  it('kills what a part starts while it is being stopped', async () => {
    await start('node other/busy.cjs', {
      'busy.cjs': [
        "const { spawn } = require('node:child_process');",
        "process.on('SIGTERM', () => setInterval(() => spawn('sleep', ['20']), 25));",
        'setInterval(() => {}, 1000);',
        "require('node:fs').writeFileSync('up', '');",
      ].join('\n'),
    });
    expect(await endFirst()).toBe(0);
    await expect.poll(running, { timeout: 2_000 }).toEqual([]);
  }, 60_000);

  // macOS shows no environment for its own `sh`, and the shell npm runs the part in stops first.
  it('kills a part whose parent has gone and whose environment is not shown', async () => {
    await start('cd other && sh worker.sh', {
      'worker.sh': "trap '' TERM\ntouch ../up\nwhile :; do sleep 1; done\n",
    });
    expect(await endFirst()).toBe(0);
    await expect.poll(running, { timeout: 2_000 }).toEqual([]);
  }, 60_000);

  // Linux reads /proc and runs no `ps`.
  it.runIf(process.platform === 'darwin')(
    'stops the parts and fails when the processes can no longer be listed',
    async () => {
      const bin = realpathSync(mkdtempSync(join(tmpdir(), 'hub-dev-ps-')));
      const ps = '#!/bin/sh\n[ -e "$APP_DIR/end" ] && exit 1\nexec /bin/ps "$@"\n';
      writeFileSync(join(bin, 'ps'), ps, { mode: 0o755 });
      try {
        await start(
          'node other/idle.cjs',
          {
            'idle.cjs': "setInterval(() => {}, 1000);\nrequire('node:fs').writeFileSync('up', '');",
          },
          { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` },
        );
        expect(await endFirst()).toBe(1);
        expect(readFileSync(join(dir, 'dev.log'), 'utf8')).toContain('npm run dev needs `ps`');
        await expect.poll(running, { timeout: 5_000 }).toEqual([]);
      } finally {
        remove(bin);
      }
    },
    60_000,
  );
});
