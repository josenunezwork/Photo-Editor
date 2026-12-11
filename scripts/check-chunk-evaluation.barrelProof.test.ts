import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

/**
 * w-chunkevalbarrel: the load-time proof follows same-chunk barrels (`export { X } from`, `export *`, import then
 * re-export) to the module that defines X, so a top-level read of X defined across an allowed cycle fails even when
 * it is imported through a barrel of the reader's own chunk.
 */
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
// Guarded so the failing-first run on the old script fails on its verdicts, not on a missing export.
beforeEach(() => {
  if ('loadTimeProofCounters' in checker) Object.assign(checker.loadTimeProofCounters, { cycles: 0, crossImports: 0 });
  if ('barrelProofCounters' in checker) Object.assign((checker as unknown as { barrelProofCounters: object }).barrelProofCounters, { followed: 0 });
});

const barrelCount = (): number => ((checker as unknown as { barrelProofCounters?: { followed: number } }).barrelProofCounters?.followed ?? 0);

/** A fake build: `src/` modules, and a dist whose chunks map back to those modules through hidden sourcemaps. */
function fakeBuild(sources: Record<string, string>, chunks: Record<string, { file: string; modules: string[]; imports: string[] }>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-barrel-'));
  roots.push(root);
  for (const [path, text] of Object.entries(sources)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const dist = join(root, 'dist');
  mkdirSync(join(dist, '.vite'), { recursive: true });
  const manifest: Manifest = {};
  for (const [key, chunk] of Object.entries(chunks)) {
    manifest[key] = { file: chunk.file, imports: chunk.imports };
    const js = join(dist, chunk.file);
    mkdirSync(dirname(js), { recursive: true });
    writeFileSync(js, '');
    const up = chunk.file.split('/').length;
    writeFileSync(`${js}.map`, JSON.stringify({ version: 3, sources: chunk.modules.map(module => `${'../'.repeat(up)}${module}`), mappings: '' }));
  }
  writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify(manifest));
  return dist;
}

/** alpha holds the reader and its barrel; beta defines the constant and calls back into alpha. */
const pair = {
  alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: ['src/a.ts', 'src/barrel.ts'], imports: ['beta'] },
  beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha'] },
};
const allowList = [['alpha', 'beta']] as const;
const beta = "import { refused } from './a';\nexport const REFUSALS = ['x'] as const;\nexport type Kind = 'x';\nexport function check(): boolean { return refused('x'); }\n";

async function run(dist: string, list: readonly (readonly string[])[] = allowList): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await checker.runChunkEvaluationCli(['--whole-manifest', dist], {}, { full: () => Promise.reject(new Error('no browser')), log: line => { lines.push(line); } }, list);
  return { code, out: lines.join('\n') };
}

describe('--whole-manifest load-time proof follows same-chunk barrels', () => {
  it('(1) fails new Set(X) at top level when X comes through a same-chunk barrel from the other chunk', async () => {
    const dist = fakeBuild({
      'src/a.ts': "import { REFUSALS } from './barrel';\nexport const REFUSED = new Set(REFUSALS);\nexport function refused(id: string): boolean { return REFUSED.has(id); }\n",
      'src/barrel.ts': "export type { Kind } from './b';\nexport { REFUSALS } from './b';\n",
      'src/b.ts': beta,
    }, pair);
    const verdict = await run(dist);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads REFUSALS imported from .*src\/b\.ts \(chunk beta\) through barrel .*src\/barrel\.ts/u);
    expect(verdict.out).not.toContain('allowed (0 load-time reads)');
    expect(barrelCount()).toBe(1);
  });

  it('(1b) follows import-then-re-export and a renamed re-export', async () => {
    const dist = fakeBuild({
      'src/a.ts': "import { LIST } from './barrel';\nexport const REFUSED = new Set(LIST);\nexport function refused(id: string): boolean { return REFUSED.has(id); }\n",
      'src/barrel.ts': "import { REFUSALS } from './b';\nexport { REFUSALS as LIST };\n",
      'src/b.ts': beta,
    }, pair);
    const verdict = await run(dist);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads LIST imported from .*src\/b\.ts \(chunk beta\) through barrel .*src\/barrel\.ts/u);
  });

  it('(2) passes the same barrel read inside a function, and counts the followed barrel', async () => {
    const dist = fakeBuild({
      'src/a.ts': "import { REFUSALS } from './barrel';\nimport type { Kind } from './barrel';\nexport function refused(id: Kind | string): boolean { return new Set<string>(REFUSALS).has(id); }\n",
      'src/barrel.ts': "export type { Kind } from './b';\nexport { REFUSALS } from './b';\n",
      'src/b.ts': beta,
    }, pair);
    const verdict = await run(dist);
    expect(verdict.code).toBe(0);
    expect(verdict.out).toContain('allowed (0 load-time reads): assets/alpha-AAAAAAAA.js → assets/beta-BBBBBBBB.js → assets/alpha-AAAAAAAA.js');
    // Rule 12: the production path followed the barrel and counted it as a cross-chunk import.
    expect(barrelCount()).toBe(1);
    expect(checker.loadTimeProofCounters).toEqual({ cycles: 1, crossImports: 2 });
  });

  it('(3) follows an export * chain two barrels deep (one elided from the sourcemap) and terminates on a re-export loop', async () => {
    const chain = fakeBuild({
      'src/a.ts': "import { REFUSALS } from './barrel';\nexport const REFUSED = new Set(REFUSALS);\nexport function refused(id: string): boolean { return REFUSED.has(id); }\n",
      'src/barrel.ts': "export * from './inner';\nexport const OWN = 1;\n",
      'src/inner.ts': "export * from './nothing';\nexport * from './b';\n",
      'src/nothing.ts': 'export const OTHER = 2;\n',
      'src/b.ts': beta,
    }, pair);
    const chained = await run(chain);
    expect(chained.code).toBe(1);
    expect(chained.out).toMatch(/src\/a\.ts:2 reads REFUSALS imported from .*src\/b\.ts \(chunk beta\) through barrel .*src\/barrel\.ts → .*src\/inner\.ts/u);

    const loop = fakeBuild({
      'src/a.ts': "import { GHOST } from './barrel';\nimport { REFUSALS } from './b';\nexport const G = [GHOST];\nexport function refused(id: string): boolean { return (REFUSALS as readonly string[]).includes(id); }\n",
      'src/barrel.ts': "export * from './loop';\nexport { GHOST } from './loop';\n",
      'src/loop.ts': "export * from './barrel';\nexport { GHOST } from './barrel';\n",
      'src/b.ts': beta,
    }, pair);
    const looped = await run(loop);
    expect(looped.code).toBe(0);
    expect(looped.out).toContain('allowed (0 load-time reads)');
  });

  it('(4) a cycle removed from the production list now fails as unlisted', async () => {
    const dist = fakeBuild({
      'src/a.ts': "import { B } from './b';\nexport function a() { return B; }\n",
      'src/b.ts': "import { a } from './a';\nexport const B = 1;\nexport function b() { return a(); }\n",
    }, {
      engine: { file: 'assets/engine-EEEEEEEE.js', modules: ['src/a.ts'], imports: ['drawableDifference'] },
      drawableDifference: { file: 'assets/drawableDifference-DDDDDDDD.js', modules: ['src/b.ts'], imports: ['engine'] },
    });
    const verdict = await run(dist, checker.EVALUATION_SAFE_IMPORT_CYCLES);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toContain('Static import cycles across the manifest (1):');
    expect(checker.isEvaluationSafeCycle(['assets/marketplace-batch-MMMMMMMM.js', 'assets/project-method-PPPPPPPP.js'])).toBe(false);
  });
});
