import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

/**
 * w-chunkevalns: the load-time proof follows `import * as ns from './barrel'` (a barrel of the reader's own chunk) to
 * the members read at module top level (`ns.X`, `ns['X']`); a namespace that escapes (passed whole, spread, computed
 * member) reads every export of the barrel.
 */
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
type Counter = { followed: number };
// Guarded so the failing-first run on the old script fails on its verdicts, not on a missing export.
const namespaceCounter = (): Counter | undefined => (checker as unknown as { namespaceProofCounters?: Counter }).namespaceProofCounters;
beforeEach(() => {
  Object.assign(checker.loadTimeProofCounters, { cycles: 0, crossImports: 0 });
  Object.assign(checker.barrelProofCounters, { followed: 0 });
  const counter = namespaceCounter();
  if (counter) counter.followed = 0;
});
const namespaceCount = (): number => namespaceCounter()?.followed ?? 0;

function fakeBuild(sources: Record<string, string>, chunks: Record<string, { file: string; modules: string[]; imports: string[] }>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-ns-'));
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

/** alpha holds the reader, its barrel and a light module; beta defines the heavy constant and calls back into alpha. */
const pair = {
  alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: ['src/a.ts', 'src/barrel.ts', 'src/light.ts'], imports: ['beta'] },
  beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha'] },
};
const allowList = [['alpha', 'beta']] as const;
const sources = (reader: string): Record<string, string> => ({
  'src/a.ts': reader,
  'src/barrel.ts': "export type { Kind } from './b';\nexport { HEAVY as heavy } from './b';\nexport * from './light';\n",
  'src/light.ts': 'export const light = 1;\n',
  'src/b.ts': "import { refused } from './a';\nexport const HEAVY = ['x'] as const;\nexport type Kind = 'x';\nexport function check(): boolean { return refused('x'); }\n",
});
const tail = "export function refused(id: string): boolean { return id === 'y'; }\n";

async function run(dist: string): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await checker.runChunkEvaluationCli(['--whole-manifest', dist], {}, { full: () => Promise.reject(new Error('no browser')), log: line => { lines.push(line); } }, allowList);
  return { code, out: lines.join('\n') };
}

describe('--whole-manifest load-time proof follows namespace imports of a same-chunk barrel', () => {
  it('(1) fails ns.heavy at top level, naming the member and the barrel', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nexport const HEAVY_SET = new Set(ns.heavy);\n${tail}`), pair));
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads ns\.heavy imported from .*src\/b\.ts \(chunk beta\) through barrel .*src\/barrel\.ts/u);
    expect(namespaceCount()).toBe(1);
  });

  it("(1b) fails ns['heavy'] at top level", async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nexport const HEAVY_SET = new Set(ns['heavy']);\n${tail}`), pair));
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads ns\.heavy imported from .*src\/b\.ts/u);
  });

  it('(2) passes ns.light at top level and a type-position ns.Kind (light stays in the reader chunk)', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nimport { HEAVY } from './b';\nexport const L: number = ns.light;\nexport let k: ns.Kind | undefined;\nexport function refused(id: string): boolean { return (HEAVY as readonly string[]).includes(id); }\n`), pair));
    expect(verdict.code).toBe(0);
    expect(verdict.out).toContain('allowed (0 load-time reads)');
    expect(namespaceCount()).toBe(0);
  });

  it('(3) passes ns.heavy read only inside a function, and counts it as a cross-chunk import through the barrel', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nexport function refused(id: string): boolean { return (ns.heavy as readonly string[]).includes(id); }\n`), pair));
    expect(verdict.code).toBe(0);
    expect(verdict.out).toContain('allowed (0 load-time reads): assets/alpha-AAAAAAAA.js → assets/beta-BBBBBBBB.js → assets/alpha-AAAAAAAA.js (2 cross-chunk imports scanned, 1 through barrels)');
    // Rule 12: the namespace branch ran and resolved ns.heavy to the other chunk.
    expect(namespaceCount()).toBe(1);
    expect(checker.loadTimeProofCounters).toEqual({ cycles: 1, crossImports: 2 });
  });

  it('(4) fn(ns) at top level escapes and counts as every export, so heavy fails', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nfunction keys(value: object): string[] { return Object.keys(value); }\nexport const K = keys(ns);\n${tail}`), pair));
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:3 reads ns whole \(so heavy\) imported from .*src\/b\.ts \(chunk beta\) through barrel .*src\/barrel\.ts/u);
    expect(verdict.out).not.toMatch(/so light\)/u);
    expect(namespaceCount()).toBe(1);
  });

  it('(4b) a spread and a computed member escape too', async () => {
    const spread = await run(fakeBuild(sources(`import * as ns from './barrel';\nexport const ALL = { ...ns };\n${tail}`), pair));
    expect(spread.code).toBe(1);
    expect(spread.out).toMatch(/src\/a\.ts:2 reads ns whole \(so heavy\)/u);
    const computed = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst key = 'light' as keyof typeof ns;\nexport const V = ns[key];\n${tail}`), pair));
    expect(computed.code).toBe(1);
    expect(computed.out).toMatch(/src\/a\.ts:3 reads ns whole \(so heavy\)/u);
  });

  it('(5) a namespace of a barrel whose export * loops terminates and fails only on the heavy member', async () => {
    const dist = fakeBuild({
      ...sources(`import * as ns from './barrel';\nexport const HEAVY_SET = new Set(Object.values(ns));\n${tail}`),
      'src/barrel.ts': "export * from './loop';\nexport { HEAVY as heavy } from './b';\n",
      'src/loop.ts': "export * from './barrel';\nexport const own = 2;\n",
    }, pair);
    const verdict = await run(dist);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads ns whole \(so heavy\)/u);
    expect(verdict.out).not.toMatch(/so own\)/u);
  });
});
