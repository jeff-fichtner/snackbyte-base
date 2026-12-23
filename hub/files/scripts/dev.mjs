/**
 * Dev runner for the whole app. Loads the app's .env once, then starts every part's dev process —
 * each root script named `dev:<part>` in package.json — together. When any one stops, or this runner
 * is told to, it stops them all, with everything they started. Anything after `npm run dev --` goes
 * to the web part's dev server (e.g. `--host` to open it to other devices on the network).
 *
 * .env is committed. Any secret it carries is a 1Password reference (op://…) that only
 * `op run --env-file=.env -- npm run dev` resolves; started without op run, this stops at startup
 * and names the unresolved variable rather than handing a reference to the app as a credential.
 * A variable already set in the environment wins over the file.
 */
import { existsSync, readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertNoOpReferences } from './lib/env-guard.mjs';

if (existsSync('.env')) process.loadEnvFile('.env');
assertNoOpReferences(process.env, 'op run --env-file=.env -- npm run dev');

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
const parts = Object.keys(scripts).filter((name) => name.startsWith('dev:'));
const passThrough = process.argv.slice(2);

const windows = process.platform === 'win32';
/** How long the parts get to stop by themselves after a Ctrl-C, and after being told to stop. */
const CTRL_C_MS = 1_000;
const GRACE_MS = 3_000;

/** The processes in this runner's process group: the one a terminal sends Ctrl-C and Ctrl-Z to. */
function processGroup() {
  const { stdout } = spawnSync('ps', ['-axo', 'pid=,ppid=,pgid='], { encoding: 'utf8' });
  const all = (stdout ?? '').split('\n').map((line) => {
    const [pid, parent, group] = line.trim().split(/\s+/).map(Number);
    return { pid, parent, group };
  });
  const own = all.find(({ pid }) => pid === process.pid)?.group;
  return all.filter(({ group }) => own !== undefined && group === own);
}
const alreadyThere = new Set(windows ? [] : processGroup().map(({ pid }) => pid));

const children = parts.map((script) => {
  const args = [
    'run',
    script,
    ...(script === 'dev:web' && passThrough.length ? ['--', ...passThrough] : []),
  ];
  // npm is a .cmd shim on Windows, which only a shell can start.
  const child = spawn('npm', args, { stdio: 'inherit', shell: windows });
  child.on('exit', (code) => stopAll(code ?? 0));
  return child;
});

/**
 * Everything the parts started that still runs. npm passes a signal on only to its shell, and a
 * shell to nothing, so each process is found and signalled itself. One whose parent has already gone
 * is no longer below this runner; its parent is then outside the group.
 */
function started() {
  const group = processGroup();
  const members = new Set(group.map(({ pid }) => pid));
  const ours = new Set([process.pid, ...children.map(({ pid }) => pid)]);
  for (let size = 0; size !== ours.size; ) {
    size = ours.size;
    for (const { pid, parent } of group) {
      if (alreadyThere.has(pid)) continue;
      if (ours.has(parent) || !members.has(parent)) ours.add(pid);
    }
  }
  ours.delete(process.pid);
  return [...ours];
}

/** Sends `signal` to a process; false when it is gone. */
function send(pid, signal) {
  try {
    return process.kill(pid, signal);
  } catch {
    return false;
  }
}

/** Waits up to `ms` for every one of `pids` to go. */
async function gone(pids, ms) {
  const deadline = Date.now() + ms;
  while (pids.some((pid) => send(pid, 0)) && Date.now() < deadline) await sleep(50);
}

let stopping = false;
/** Stops every part, then exits with `code`. A second call changes nothing. */
async function stopAll(code, afterCtrlC = false) {
  if (stopping) return;
  stopping = true;
  if (windows) {
    for (const child of children) child.kill();
    process.exit(code);
  }
  // The terminal sent the Ctrl-C to the parts too, and a second signal can upset a clean stop.
  if (afterCtrlC) await gone(started(), CTRL_C_MS);
  const running = started();
  for (const pid of running) send(pid, 'SIGTERM');
  await gone(running, GRACE_MS);
  // `dotnet watch` outlives SIGTERM, and SIGINT outside a terminal: it stops the server and waits for
  // the next code change.
  for (const pid of started()) send(pid, 'SIGKILL');
  process.exit(code);
}

process.on('SIGINT', () => stopAll(0, true));
process.on('SIGTERM', () => stopAll(0));
