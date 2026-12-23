// @vitest-environment node
//
// The Cloud Run deploy job in DEPLOY.md declares the GitHub environment it runs in, mapped from the
// branch. That environment is the subject the deployer's Workload Identity binding can name, and
// GitHub reads it before any step runs, so the job holds its own copy of environments.json's
// branch → name map. A copy that disagreed would run a branch's deploy under another environment's
// identity.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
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

describe("DEPLOY.md's deploy job", () => {
  it('maps every environment branch to the name environments.json gives it, and no other', () => {
    // Two spaces of indent: the job's own key, not a step's.
    const declared =
      /^ {2}environment: \$\{\{ fromJSON\('(\{.*\})'\)\[github\.ref_name\] \}\}$/m.exec(
        deployJob(),
      );
    expect(declared, 'the job declares no environment mapped from the branch').not.toBeNull();
    const manifest = JSON.parse(read('environments.json')) as {
      environments: { name: string; branch: string }[];
    };
    expect(JSON.parse(declared![1])).toEqual(
      Object.fromEntries(manifest.environments.map((e) => [e.branch, e.name])),
    );
  });
});
