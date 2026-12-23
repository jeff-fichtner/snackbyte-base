// @vitest-environment node
//
// The Cloud Run deploy job in DEPLOY.md declares the GitHub environment it runs in, mapped from the
// branch. That environment is the subject the deployer's Workload Identity binding can name, and
// GitHub reads it before any step runs, so the job holds its own copy of environments.json's
// branch → name map. A copy that disagreed would run a branch's deploy under another environment's
// identity.
//
// The job also maps each environment to the runtime service account its service runs as. The step
// that does it is run here as GitHub would run it, under bash with a manifest beside it: every
// environment gets an account of its own, and one the map lacks stops the job.
import { describe, it, expect } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

// The `deploy:` job of the one yaml block that holds it.
function deployJob(): string {
  const blocks = [
    ...read('templates/deploy-cloud-run/DEPLOY.md').matchAll(/^```yaml\n(.*?)^```/gms),
  ]
    .map((m) => m[1])
    .filter((block) => block.startsWith('deploy:\n'));
  expect(blocks).toHaveLength(1);
  return blocks[0];
}

interface Environment {
  name: string;
  branch: string;
  isPublicFace: boolean;
}

const environments = (JSON.parse(read('environments.json')) as { environments: Environment[] })
  .environments;

// The script of the step with `id: target`: its `run: |` block, dedented.
function targetScript(): string {
  const block = /^ {6}id: target\n {6}run: \|\n((?: {8}.*\n|\n)+)/m.exec(deployJob());
  expect(block, 'the job has no target step with a script').not.toBeNull();
  return block![1].replace(/^ {8}/gm, '');
}

function resolveTarget(branch: string, manifest: Environment[]) {
  const dir = mkdtempSync(join(tmpdir(), 'deploy-target-'));
  try {
    const output = join(dir, 'output.txt');
    writeFileSync(output, '');
    writeFileSync(join(dir, 'environments.json'), JSON.stringify({ environments: manifest }));
    // GitHub's own flags for a `run:` step with no `shell:`.
    const result = spawnSync('bash', ['-e', '-c', targetScript()], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, GITHUB_REF_NAME: branch, GITHUB_OUTPUT: output },
    });
    const outputs = Object.fromEntries(
      readFileSync(output, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]),
    ) as Record<string, string>;
    return { status: result.status, stderr: result.stderr, outputs };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("DEPLOY.md's deploy job", () => {
  it('maps every environment branch to the name environments.json gives it, and no other', () => {
    // Two spaces of indent: the job's own key, not a step's.
    const declared =
      /^ {2}environment: \$\{\{ fromJSON\('(\{.*\})'\)\[github\.ref_name\] \}\}$/m.exec(
        deployJob(),
      );
    expect(declared, 'the job declares no environment mapped from the branch').not.toBeNull();
    expect(JSON.parse(declared![1])).toEqual(
      Object.fromEntries(environments.map((e) => [e.branch, e.name])),
    );
  });

  it('gives every environment in the manifest its own service and runtime account', () => {
    const resolved = environments.map((e) => {
      const target = resolveTarget(e.branch, environments);
      expect(target.status, target.stderr).toBe(0);
      return target.outputs;
    });
    expect(resolved).toEqual([
      {
        app_env_name: 'production',
        service: '<service>',
        run_sa: '<service>-prod-runtime@<project>.iam.gserviceaccount.com',
      },
      {
        app_env_name: 'staging',
        service: '<service>-staging',
        run_sa: '<service>-stg-runtime@<project>.iam.gserviceaccount.com',
      },
    ]);
  });

  it.each([true, false])(
    'stops, naming the environment, when it has no runtime account (public face: %s)',
    (isPublicFace) => {
      const qa = { name: 'qa', branch: 'qa', isPublicFace };
      const target = resolveTarget('qa', [...environments, qa]);
      expect(target.status).toBe(1);
      expect(target.stderr).toContain("environment 'qa'");
      expect(target.outputs).not.toHaveProperty('run_sa');
    },
  );

  it('stops on a branch that is not an environment', () => {
    const target = resolveTarget('feature', environments);
    expect(target.status).toBe(1);
    expect(target.stderr).toContain('Branch is not an environment');
  });

  // The job is pasted into the workflow CONSUMING.md (snackbyte-release-flow-action) gives, whose
  // tagging job is `release`. Needing a job that is not there makes the workflow invalid, and reading
  // the output of one gives an empty tag, which skips the deploy without an error.
  it("hangs off the recipe's `release` job and refers to no other", () => {
    const job = deployJob();
    expect(job).toMatch(/^ {2}needs: release$/m);
    const referenced = [...job.matchAll(/\bneeds\.([\w-]+)\./g)].map((m) => m[1]);
    expect(new Set(referenced)).toEqual(new Set(['release']));
  });
});
