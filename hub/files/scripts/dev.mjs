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
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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

/** Set in every part's environment, and so in all it starts: how a process is known as this run's. */
const MARK = 'DEV_RUN_ID';
const mark = `${MARK}=${randomUUID()}`;

/** Every running process: its id, its parent's, its process group, and whether it holds the mark. */
function processes() {
  if (process.platform === 'linux') {
    return readdirSync('/proc').flatMap((pid) => {
      if (!/^\d+$/.test(pid)) return [];
      let stat;
      try {
        stat = readFileSync(`/proc/${pid}/stat`, 'latin1');
      } catch {
        return []; // gone since the listing
      }
      // "pid (name) state parent group ...", and a name may hold spaces and parentheses.
      const [state, parent, group] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      if (state === 'Z') return [];
      let marked = false;
      try {
        marked = readFileSync(`/proc/${pid}/environ`, 'latin1').includes(mark);
      } catch {
        /* another user's process, or gone */
      }
      return [{ pid: Number(pid), parent: Number(parent), group: Number(group), marked }];
    });
  }
  const args = ['-axEww', '-o', 'pid=,ppid=,pgid=,stat=,command='];
  let ps;
  // A Ctrl-C while the parts are stopping ends this `ps` as well, so it is asked again.
  do {
    ps = spawnSync('ps', args, { encoding: 'latin1', maxBuffer: 256 * 1024 * 1024 });
  } while (ps.signal !== null);
  if (ps.status !== 0) {
    throw new Error(`npm run dev needs \`ps\` to stop what it starts: ${ps.error ?? ps.stderr}`);
  }
  return ps.stdout.split('\n').flatMap((line) => {
    const [pid, parent, group, state] = line.trim().split(/\s+/, 4);
    if (!pid || Number(pid) === ps.pid || state.startsWith('Z')) return [];
    const marked = line.includes(mark);
    return [{ pid: Number(pid), parent: Number(parent), group: Number(group), marked }];
  });
}

/** This runner's process group: the one a terminal sends Ctrl-C and Ctrl-Z to. */
const ownGroup = windows ? undefined : processes().find(({ pid }) => pid === process.pid).group;

const children = parts.map((script) => {
  const args = [
    'run',
    script,
    ...(script === 'dev:web' && passThrough.length ? ['--', ...passThrough] : []),
  ];
  // npm is a .cmd shim on Windows, which only a shell can start.
  const child = spawn('npm', args, {
    stdio: 'inherit',
    shell: windows,
    env: { ...process.env, [MARK]: mark.slice(MARK.length + 1) },
  });
  child.on('exit', (code) => stopAll(code ?? 0));
  return child;
});

/** What the last look-up by `started` found. */
let found = new Set();

/**
 * Everything the parts started that still runs, in this process group. npm passes a signal on only to
 * its shell, and a shell to nothing, so each process is found and signalled itself. The mark finds one
 * whose parent has gone; being below this runner finds one whose environment macOS does not show, and
 * having been found before keeps it found once its parent has gone too.
 */
function started() {
  const group = processes().filter((one) => one.group === ownGroup && one.pid !== process.pid);
  const ours = new Set(
    group.filter(({ pid, marked }) => marked || found.has(pid)).map(({ pid }) => pid),
  );
  for (let size = -1; size !== ours.size; ) {
    size = ours.size;
    for (const { pid, parent } of group) {
      if (parent === process.pid || ours.has(parent)) ours.add(pid);
    }
  }
  found = ours;
  return [...ours];
}

/** Sends `signal` to each of `pids`. */
function signalAll(signal, pids) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      /* gone since it was listed */
    }
  }
}

/**
 * Kills everything the parts started. A process can start another while the list is read, so all are
 * paused first, until a look-up finds none that still runs free: a paused process starts nothing.
 */
function killAll() {
  const paused = new Set();
  try {
    for (;;) {
      const running = started().filter((pid) => !paused.has(pid));
      if (running.length === 0) return;
      signalAll('SIGSTOP', running);
      for (const pid of running) paused.add(pid);
    }
  } finally {
    signalAll('SIGKILL', paused); // also when the look-up fails: nothing is left paused
  }
}

/** Waits up to `ms` for everything the parts started to go. */
async function allGone(ms) {
  const deadline = Date.now() + ms;
  while (started().length > 0 && Date.now() < deadline) await sleep(50);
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
  try {
    // The terminal sent the Ctrl-C to the parts too, and a second signal can upset a clean stop.
    if (afterCtrlC) await allGone(CTRL_C_MS);
    signalAll('SIGTERM', started());
    await allGone(GRACE_MS);
    // `dotnet watch` outlives SIGTERM, and SIGINT outside a terminal: it stops the server and waits
    // for the next code change.
    killAll();
  } catch (error) {
    // Without the list of processes, only the parts themselves can be told to stop.
    console.error(error.message);
    for (const child of children) child.kill();
    process.exit(1);
  }
  process.exit(code);
}

process.on('SIGINT', () => stopAll(0, true));
process.on('SIGTERM', () => stopAll(0));
