import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

/**
 * w-chunkevaldestr: a top-level `const { X, Y: z } = ns` of a same-chunk barrel namespace reads only X and Y; a rest
 * element or a computed key still escapes (every export of the barrel).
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
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-destr-'));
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

describe('--whole-manifest load-time proof resolves object destructuring of a barrel namespace', () => {
  it('(1) passes `const { light } = ns` at top level (heavy is not read)', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nimport { HEAVY } from './b';\nconst { light } = ns;\nexport const L: number = light;\nexport function refused(id: string): boolean { return (HEAVY as readonly string[]).includes(id); }\n`), pair));
    expect(verdict.out).toContain('allowed (0 load-time reads)');
    expect(verdict.code).toBe(0);
    expect(namespaceCount()).toBe(0);
  });

  it('(2) fails `const { heavy } = ns`, naming the member and the barrel', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst { heavy } = ns;\nexport const HEAVY_SET = new Set(heavy);\n${tail}`), pair));
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads ns\.heavy imported from .*src\/b\.ts \(chunk beta\) through barrel .*src\/barrel\.ts/u);
    expect(verdict.out).not.toMatch(/whole/u);
    // Rule 12: the destructured member went through the namespace branch.
    expect(namespaceCount()).toBe(1);
  });

  it('(2b) a renamed key with a nested pattern and a default reads only the named keys', async () => {
    const renamed = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst { heavy: [first] = [] as readonly string[], light: l = 0 } = ns;\nexport const F = first ?? l;\n${tail}`), pair));
    expect(renamed.code).toBe(1);
    expect(renamed.out).toMatch(/src\/a\.ts:2 reads ns\.heavy imported from .*src\/b\.ts/u);
    expect(renamed.out).not.toMatch(/whole|ns\.light/u);
    expect(namespaceCount()).toBe(1);
    const light = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst { light: l = 0 } = ns;\nexport const F = l;\n${tail}`), pair));
    expect(light.code).toBe(0);
    expect(namespaceCount()).toBe(1);
  });

  it('(3) `const { light, ...rest } = ns` escapes and fails on heavy', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst { light, ...rest } = ns;\nexport const R = [light, rest];\n${tail}`), pair));
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads ns whole \(so heavy\) imported from .*src\/b\.ts/u);
    expect(namespaceCount()).toBe(1);
  });

  it("(4) a computed key `const { ['li' + 'ght']: h } = ns` escapes (even one that names light)", async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst { ['li' + 'ght']: h } = ns as Record<string, unknown>;\nexport const H = h;\n${tail}`), pair));
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads ns whole \(so heavy\)/u);
    const plain = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst { ['li' + 'ght']: h } = ns;\nexport const H = h;\n${tail}`), pair));
    expect(plain.code).toBe(1);
    expect(plain.out).toMatch(/src\/a\.ts:2 reads ns whole \(so heavy\)/u);
  });

  it('(5) `const { heavy } = ns` inside a function is not read at load time, and counts the destructured member', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nexport function refused(id: string): boolean { const { heavy, light } = ns; return light > 0 && (heavy as readonly string[]).includes(id); }\n`), pair));
    expect(verdict.code).toBe(0);
    expect(verdict.out).toContain('(2 cross-chunk imports scanned, 1 through barrels)');
    expect(namespaceCount()).toBe(1);
  });
});
