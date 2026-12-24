import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('measure.ts label validation', () => {
  it('a crash while writing leaves no partial record at the final path', () => {
    mkdirSync('.tmp/bench/methodOutputs', { recursive: true });
    const record = '.tmp/bench/methodOutputs/review3-crash.json';
    // Preload: any write into the bench directory creates its file empty and then kills the process (a crash mid-write).
    const preload = resolve('.tmp/bench/review3-crash-preload.cjs');
    writeFileSync(preload, `const fs = require('node:fs');
const real = fs.writeFileSync;
fs.writeFileSync = function (file, data, opts) {
  if (String(file).includes('bench/methodOutputs/')) { fs.closeSync(fs.openSync(file, 'wx')); process.exit(9); }
  return real.call(this, file, data, opts);
};
require('node:module').syncBuiltinESMExports();
`);
    const clean = () => {
      for (const f of readdirSync('.tmp/bench/methodOutputs')) if (f.startsWith('review3-crash.json')) rmSync(`.tmp/bench/methodOutputs/${f}`, { force: true });
    };
    clean();
    try {
      const run = spawnSync('npx', ['vite-node', 'scripts/bench/methodOutputs/measure.ts', 'review3-crash'], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ''} --require "${preload}"`.trim() } });
      expect(run.status).toBe(9);
      expect(existsSync(record)).toBe(false);
    } finally { clean(); rmSync(preload, { force: true }); }
  }, 180_000);
});
