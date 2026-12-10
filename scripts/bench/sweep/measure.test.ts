// The hand-run sweep benchmark must never replace an earlier record: a repeated label leaves the old file as it was
// and the run fails with a message, instead of truncating it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = resolve(import.meta.dirname, '../../..');
const outDir = resolve(repoRoot, '.tmp/bench/sweep');

describe('sweep benchmark output', () => {
  it('keeps an existing record for the same label', () => {
    const label = `keep-${process.pid}-${Date.now()}`;
    const file = resolve(outDir, `${label}.json`);
    mkdirSync(outDir, { recursive: true });
    writeFileSync(file, 'sentinel-do-not-overwrite\n');
    try {
      const run = spawnSync('npx', ['vite-node', 'scripts/bench/sweep/measure.ts', '--label', label],
        { cwd: repoRoot, encoding: 'utf8', timeout: 170_000 });
      expect(readFileSync(file, 'utf8')).toBe('sentinel-do-not-overwrite\n');
      expect(run.status).not.toBe(0);
      expect(`${run.stdout}${run.stderr}`).toMatch(/already holds a record/);
    } finally {
      rmSync(file, { force: true });
    }
  }, 180_000);
});
