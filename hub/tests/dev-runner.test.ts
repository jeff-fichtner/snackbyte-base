// The composed app's `npm run dev` leaves nothing running, however it ends: a part that stops, a
// Ctrl-C, or the terminal closing. A process that outlives it holds its port, and the next
// `npm run dev` cannot start.
import { describe, it, expect, afterEach } from 'vitest';
import { spawnSync, type ChildProcess } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freshCopy, linkInstalls, remove, runInit, startGroup, waitFor } from './helpers';

interface Running {
  pid: number;
  parent: number;
  command: string;
}

/** Every process on this machine. */
function processes(): Running[] {
  const { stdout } = spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  return stdout.split('\n').flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/);
    return match ? [{ pid: Number(match[1]), parent: Number(match[2]), command: match[3] }] : [];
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
  // A terminal sends both of these to the whole process group of the command it runs.
  'Ctrl-C is pressed': (dev: ChildProcess) => process.kill(-dev.pid!, 'SIGINT'),
  'the terminal closes': (dev: ChildProcess) => process.kill(-dev.pid!, 'SIGHUP'),
};

describe.each([
  { api: 'node', template: 'server-node', vitePort: 8276, apiPort: 8277 },
  { api: 'dotnet', template: 'server-dotnet', vitePort: 8278, apiPort: 8279 },
])('npm run dev (--api=$api)', ({ api, template, vitePort, apiPort }) => {
  let dir: string | undefined;
  let started: Running[] = [];

  afterEach(() => {
    // Whatever a failed test left behind.
    for (const { pid, command } of started) {
      if (stillRunning([{ pid, parent: 0, command }]).length) process.kill(pid, 'SIGKILL');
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
      started = [{ pid: dev.pid!, parent: process.pid, command: 'npm' }];
      try {
        await waitFor(`http://localhost:${vitePort}/api/health`, 120_000);
      } catch (error) {
        started = treeOf(dev.pid!);
        throw new Error(`${(error as Error).message}\n${readFileSync(log, 'utf8')}`);
      }
      started = treeOf(dev.pid!);

      end(dev, started);
      await expect.poll(() => stillRunning(started), { timeout: 10_000 }).toEqual([]);
    },
    150_000,
  );
});
