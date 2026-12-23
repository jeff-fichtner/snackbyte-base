// The composed app's `npm run dev` leaves nothing running, however it ends. A process that outlives it
// holds its port, and the next `npm run dev` cannot start.
import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshCopy, linkInstalls, remove, runInit, startGroup, waitFor } from './helpers';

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

  afterEach(() => {
    // Whatever a failed test left behind.
    for (const one of started) {
      if (stillRunning([one]).length) process.kill(one.pid, 'SIGKILL');
    }
    started = [];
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
