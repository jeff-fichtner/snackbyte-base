// The Python server's release is the one its .python-version names. Its packages are resolved for
// that release alone, and the image recipe the hub gives a Python app builds and runs on it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from './helpers';

const read = (rel: string) => readFileSync(join(repoRoot, rel), 'utf8');

describe('the Python release', () => {
  const release = read('templates/server-python/.python-version').trim();

  it('is named by .python-version', () => {
    expect(release).toMatch(/^3\.\d+$/);
  });

  it('is the only one the project accepts and its lockfile resolves for', () => {
    expect(read('templates/server-python/pyproject.toml')).toContain(
      `requires-python = "==${release}.*"`,
    );
    expect(read('templates/server-python/uv.lock')).toContain(`requires-python = "==${release}.*"`);
  });

  it('is the release the Python image recipe builds and runs on, in one image', () => {
    const images = [
      ...read('hub/files/Dockerfile.python').matchAll(/^FROM (python:(\d+\.\d+)\.\d+\S*)/gm),
    ];
    expect(images.map((match) => match[2])).toEqual([release, release]);
    expect(new Set(images.map((match) => match[1])).size).toBe(1);
  });
});
