// The hand-run sweep benchmark must never replace an earlier record: a repeated label leaves the old file as it was
// and the run fails with a message, instead of truncating it. A target left empty or cut short by an interrupted
// write is not a record: the next run with that label keeps it aside (never deleted) and writes a whole record.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

  it('recovers a label whose earlier write was interrupted, keeping the leftover aside', () => {
    for (const leftover of ['', '{\n  "label": "cut-sh']) {
      const label = `interrupted-${process.pid}-${Date.now()}`;
      const file = resolve(outDir, `${label}.json`);
      mkdirSync(outDir, { recursive: true });
      writeFileSync(file, leftover);
      const kept = () => readdirSync(outDir).filter((name) => name.startsWith(`${label}.json.`));
      try {
        const run = spawnSync('npx', ['vite-node', 'scripts/bench/sweep/measure.ts', '--label', label],
          { cwd: repoRoot, encoding: 'utf8', timeout: 170_000 });
        expect(run.status, `${run.stdout}${run.stderr}`).toBe(0);
        const record = JSON.parse(readFileSync(file, 'utf8')) as { label: string; rows: unknown[] };
        expect(record.label).toBe(label);
        expect(record.rows.length).toBeGreaterThan(0);
        expect(kept().map((name) => readFileSync(resolve(outDir, name), 'utf8'))).toEqual([leftover]);
      } finally {
        rmSync(file, { force: true });
        for (const name of kept()) rmSync(resolve(outDir, name), { force: true });
      }
    }
  }, 360_000);
});
