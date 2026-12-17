// Guards `measure.ts --label`: a label must name a file inside .tmp/bench/frame, never a path that escapes it.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

const script = resolve(import.meta.dirname, 'measure.ts');
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/** Async so the vitest worker keeps answering its RPC while the script runs. */
function runWithLabel(label: string): Promise<{ status: number | null; output: string }> {
  return new Promise((done) => {
    const child = spawn('npx', ['vite-node', script, '--label', label], { timeout: 240_000 });
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString(); });
    child.on('close', (status) => done({ status, output }));
  });
}

describe('frame bench --label', () => {
  for (const shape of ['absolute', 'parent-relative'] as const) {
    it(`refuses an ${shape} label path and leaves the target file untouched`, async () => {
      const dir = mkdtempSync(join(tmpdir(), 'frame-bench-label-'));
      dirs.push(dir);
      const target = join(dir, 'target.json');
      writeFileSync(target, 'sentinel');
      const stem = target.slice(0, -'.json'.length);
      const label = shape === 'absolute' ? stem : `../../../../../../../../../../..${stem}`;
      const result = await runWithLabel(label);
      expect(readFileSync(target, 'utf8')).toBe('sentinel');
      expect(result.status).not.toBe(0);
      expect(result.output).toMatch(/label/iu);
    }, 300_000);
  }
});
