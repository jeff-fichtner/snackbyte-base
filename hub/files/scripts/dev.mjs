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
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { assertNoOpReferences } from './lib/env-guard.mjs';

if (existsSync('.env')) process.loadEnvFile('.env');
assertNoOpReferences(process.env, 'op run --env-file=.env -- npm run dev');

const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
const parts = Object.keys(scripts).filter((name) => name.startsWith('dev:'));
const passThrough = process.argv.slice(2);

const windows = process.platform === 'win32';
/** How long the parts get to stop by themselves before they are ended. */
const GRACE_MS = 3_000;

const children = parts.map((script) => {
  const args = [
    'run',
    script,
    ...(script === 'dev:web' && passThrough.length ? ['--', ...passThrough] : []),
  ];
  // Each part leads its own process group, so a signal reaches everything it started: npm passes one
  // on only to its shell, and a shell to nothing. Windows has no process groups, and there npm is a
  // .cmd shim, which only a shell can start.
  const child = spawn('npm', args, { stdio: 'inherit', shell: windows, detached: !windows });
  child.on('exit', (code) => stopAll('SIGTERM', code ?? 0));
  return child;
});

/** Sends `signal` to everything `child` started; false when none of it is left. */
function signalPart(child, signal) {
  try {
    return process.kill(-child.pid, signal);
  } catch {
    return false;
  }
}

let stopping = false;
/** Stops every part with `signal`, then exits with `code`. A second call changes nothing. */
async function stopAll(signal, code) {
  if (stopping) return;
  stopping = true;
  if (windows) {
    for (const child of children) child.kill();
    process.exit(code);
  }
  let running = children.filter((child) => signalPart(child, signal));
  const deadline = Date.now() + GRACE_MS;
  while (running.length > 0 && Date.now() < deadline) {
    await sleep(50);
    running = running.filter((child) => signalPart(child, 0));
  }
  // `dotnet watch` outlives SIGTERM, and SIGINT outside a terminal: it stops the server and waits for
  // the next code change.
  for (const child of running) signalPart(child, 'SIGKILL');
  process.exit(code);
}

// The parts are outside the terminal's own process group, so its Ctrl-C (SIGINT) and its closing
// (SIGHUP) reach them only from here.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => stopAll(signal, 0));
}
