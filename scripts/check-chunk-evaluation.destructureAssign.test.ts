import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

/**
 * w-chunkevaldestr2: assignment destructuring `({ X, Y: z = 1 } = ns)` and a type-only wrapper around the namespace
 * (`ns as T`, `ns satisfies T`, `<T>ns`, `ns!`, parentheses) read only the named members; a rest element or a computed
 * key still escapes (every export of the barrel).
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
type Forms = { assignment: number; unwrapped: number };
// Missing on main's script: the verdict assertions fail there first.
const forms = (): Forms => (checker as unknown as { namespaceFormCounters?: Forms }).namespaceFormCounters ?? { assignment: 0, unwrapped: 0 };
beforeEach(() => { Object.assign(forms(), { assignment: 0, unwrapped: 0 }); });

function fakeBuild(sources: Record<string, string>, chunks: Record<string, { file: string; modules: string[]; imports: string[] }>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-destrassign-'));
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

describe('--whole-manifest load-time proof resolves assignment destructuring and cast-wrapped barrel namespaces', () => {
  it('(1) a TDZ cycle hidden behind `({ heavy } = ns)` is reported as ns.heavy, not whole', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nlet heavy: readonly string[];\n({ heavy } = ns);\nexport const HEAVY_SET = new Set(heavy);\n${tail}`), pair));
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:3 reads ns\.heavy imported from .*src\/b\.ts \(chunk beta\) through barrel .*src\/barrel\.ts/u);
    expect(verdict.out).not.toMatch(/whole/u);
    expect(namespaceCount()).toBe(1);
    expect(forms().assignment).toBeGreaterThan(0);
  });

  it('(2) assignment destructuring of light only (shorthand default, renamed default, string key) passes', async () => {
    for (const assign of ['({ light = 0 } = ns);', '({ light: l = 0 } = ns);', "({ 'light': l } = ns);", '(({ light: [l] = [] }) = ns);']) {
      Object.assign(forms(), { assignment: 0 });
      const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nimport { HEAVY } from './b';\nlet light: unknown, l: unknown;\n${assign}\nexport const L = [light, l];\nexport function refused(id: string): boolean { return (HEAVY as readonly string[]).includes(id); }\n`), pair));
      expect({ assign, code: verdict.code, out: verdict.out }).toMatchObject({ code: 0, out: expect.stringContaining('allowed (0 load-time reads)') as unknown });
      expect(forms().assignment).toBeGreaterThan(0);
    }
  });

  it('(3) each type-only wrapper around the namespace reads only the destructured or accessed member', async () => {
    const wrapped = ['ns as typeof ns', 'ns satisfies object', '(ns as typeof ns)', 'ns!', '<typeof ns>ns', '((ns))'];
    for (const expression of wrapped) {
      Object.assign(forms(), { unwrapped: 0 });
      const light = await run(fakeBuild(sources(`import * as ns from './barrel';\nimport { HEAVY } from './b';\nconst { light } = ${expression};\nexport const L = light;\nexport function refused(id: string): boolean { return (HEAVY as readonly string[]).includes(id); }\n`), pair));
      expect({ expression, code: light.code, out: light.out }).toMatchObject({ code: 0 });
      expect(forms().unwrapped).toBeGreaterThan(0);
      const heavy = await run(fakeBuild(sources(`import * as ns from './barrel';\nconst { heavy } = ${expression};\nexport const HEAVY_SET = new Set(heavy);\n${tail}`), pair));
      expect(heavy.code).toBe(1);
      expect(heavy.out).toMatch(/src\/a\.ts:2 reads ns\.heavy imported from .*src\/b\.ts/u);
      expect(heavy.out).not.toMatch(/whole/u);
    }
    // Property access and assignment destructuring through a wrapper too.
    const access = await run(fakeBuild(sources(`import * as ns from './barrel';\nimport { HEAVY } from './b';\nexport const L = (ns as typeof ns).light + ns!.light;\nlet l: unknown;\n({ light: l } = ns as typeof ns);\nexport const M = l;\nexport function refused(id: string): boolean { return (HEAVY as readonly string[]).includes(id); }\n`), pair));
    expect(access.code).toBe(0);
  });

  it('(4) rest and computed keys stay every-export in the assignment and wrapped forms', async () => {
    const escapes = [
      'let light: unknown, rest: unknown;\n({ light, ...rest } = ns);\nexport const R = [light, rest];',
      "let h: unknown;\n({ ['li' + 'ght']: h } = ns);\nexport const H = h;",
      'const { light, ...rest } = ns as typeof ns;\nexport const R = [light, rest];',
      "const { ['li' + 'ght']: h } = ns!;\nexport const H = h;",
      'export const W = [ns as typeof ns];',
    ];
    for (const reader of escapes) {
      const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\n${reader}\n${tail}`), pair));
      expect({ reader, code: verdict.code }).toMatchObject({ code: 1 });
      expect(verdict.out).toMatch(/src\/a\.ts:\d+ reads ns whole \(so heavy\)/u);
    }
  });

  it('(5) `({ heavy } = ns)` inside a function is not a load-time read', async () => {
    const verdict = await run(fakeBuild(sources(`import * as ns from './barrel';\nexport function refused(id: string): boolean { let heavy: unknown, light = 0; ({ heavy, light } = ns as typeof ns); return light > 0 && (heavy as readonly string[]).includes(id); }\n`), pair));
    expect(verdict.code).toBe(0);
    expect(verdict.out).toContain('(2 cross-chunk imports scanned, 1 through barrels)');
    expect(namespaceCount()).toBe(1);
    expect(forms().assignment).toBeGreaterThan(0);
    expect(forms().unwrapped).toBeGreaterThan(0);
  });
});
