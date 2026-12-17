import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

/**
 * w-chunkevalproof: an allow-listed cycle passes `--whole-manifest` only when no module of one chunk reads, while it
 * loads, a binding it imports from a module of the other chunk (the providerStageComposition.ts TDZ shape).
 */
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
// Guarded so the failing-first run on the old script fails on its verdicts, not on a missing export.
beforeEach(() => { if ('loadTimeProofCounters' in checker) Object.assign(checker.loadTimeProofCounters, { cycles: 0, crossImports: 0 }); });

/** A fake build: `src/` modules, and a dist whose two chunks import each other and map back to those modules. */
function fakeBuild(sources: Record<string, string>, chunks: Record<string, { file: string; modules: string[]; imports: string[] }>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-proof-'));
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
    // Rollup writes `sources` relative to the map file, as the production build does.
    const up = chunk.file.split('/').length;
    writeFileSync(`${js}.map`, JSON.stringify({ version: 3, sources: chunk.modules.map(module => `${'../'.repeat(up)}${module}`), mappings: '' }));
  }
  writeFileSync(join(dist, '.vite', 'manifest.json'), JSON.stringify(manifest));
  return dist;
}

const pair = {
  alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: ['src/a.ts'], imports: ['beta'] },
  beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha'] },
};
const allowList = [['alpha', 'beta']] as const;

async function run(dist: string, list: readonly (readonly string[])[] = allowList): Promise<{ code: number; out: string }> {
  const lines: string[] = [];
  const code = await checker.runChunkEvaluationCli(['--whole-manifest', dist], {}, { full: () => Promise.reject(new Error('no browser')), log: line => { lines.push(line); } }, list);
  return { code, out: lines.join('\n') };
}

describe('--whole-manifest load-time proof for allow-listed cycles', () => {
  it('(a) passes a cycle whose modules read the imported constant only inside a function', async () => {
    const dist = fakeBuild({
      'src/a.ts': "import type { Kind } from './b';\nimport { LIMIT } from './b';\nexport function limit(kind: Kind): number { return kind === 'x' ? LIMIT : 0; }\n",
      'src/b.ts': "import { limit } from './a';\nexport type Kind = 'x';\nexport const LIMIT = 3;\nexport function twice(): number { return limit('x') * 2; }\n",
    }, pair);
    const verdict = await run(dist);
    expect(verdict.code).toBe(0);
    expect(verdict.out).toContain('allowed (0 load-time reads): assets/alpha-AAAAAAAA.js → assets/beta-BBBBBBBB.js → assets/alpha-AAAAAAAA.js');
    // Rule 12: the proof ran for this cycle and reached both cross-chunk value imports.
    expect(checker.loadTimeProofCounters).toEqual({ cycles: 1, crossImports: 2 });
  });

  it('(b) fails a cycle whose module builds new Set(IMPORTED) at top level, naming module, line and symbol', async () => {
    const dist = fakeBuild({
      'src/a.ts': "import { REFUSALS } from './b';\nexport const REFUSED = new Set(REFUSALS);\nexport function refused(id: string): boolean { return REFUSED.has(id); }\n",
      'src/b.ts': "import { refused } from './a';\nexport const REFUSALS = ['x'] as const;\nexport function check(): boolean { return refused('x'); }\n",
    }, pair);
    const verdict = await run(dist);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/a\.ts:2 reads REFUSALS imported from .*src\/b\.ts \(chunk beta\)/u);
    expect(verdict.out).not.toContain('allowed (0 load-time reads)');
    expect(checker.loadTimeProofCounters.cycles).toBe(1);
  });

  it('fails a top-level reference to an imported function declaration as well as a top-level call of it', async () => {
    // fix-chunkcycle2 round 2: a stored function can still run at load (through a sibling, an IIFE, a called local
    // function, a computed name, await using), so storing is a load-time read; only LOAD_TIME_REFERENCE_ALLOWANCES pass.
    const b = "import { a } from './a';\nexport const B = 1;\nexport function build(): number { return B; }\nexport function b() { return a(); }\n";
    const stored = await run(fakeBuild({ 'src/a.ts': "import { build } from './b';\nconst defaults = { build };\nconst more = { make: build, list: [build] };\nexport function a() { return defaults.build() + more.list.length; }\n", 'src/b.ts': b }, pair));
    expect(stored.code).toBe(1);
    expect(stored.out).toMatch(/src\/a\.ts:2 reads build imported from/u);
    const called = await run(fakeBuild({ 'src/a.ts': "import { build } from './b';\nconst value = build();\nexport function a() { return value; }\n", 'src/b.ts': b }, pair));
    expect(called.code).toBe(1);
    expect(called.out).toMatch(/src\/a\.ts:2 reads build imported from/u);
    const viaCall = await run(fakeBuild({ 'src/a.ts': "import { build } from './b';\nconst value = build.call(null);\nexport function a() { return value; }\n", 'src/b.ts': b }, pair));
    expect(viaCall.code).toBe(1);
  });

  it('fails closed when a cycle chunk has no sourcemap to prove from', async () => {
    const dist = fakeBuild({ 'src/a.ts': "import { B } from './b';\nexport function a() { return B; }\n", 'src/b.ts': "import { a } from './a';\nexport const B = 1;\nexport function b() { return a(); }\n" }, pair);
    rmSync(join(dist, 'assets/beta-BBBBBBBB.js.map'));
    const verdict = await run(dist);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toContain('beta-BBBBBBBB.js.map');
  });

  it('still fails a cycle that is not on the list, without running the proof', async () => {
    const dist = fakeBuild({ 'src/a.ts': "import { B } from './b';\nexport function a() { return B; }\n", 'src/b.ts': "import { a } from './a';\nexport const B = 1;\nexport function b() { return a(); }\n" }, pair);
    const verdict = await run(dist, []);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toContain('Static import cycles across the manifest (1):');
    expect(checker.loadTimeProofCounters.cycles).toBe(0);
  });

  it('proves the whole allowed component: a load-time read off the shortest cycle still fails (fix-chunkcycle2)', async () => {
    // alpha <-> beta is the shortest cycle; gamma joins the component through beta -> gamma -> alpha, and gamma reads
    // a constant from alpha at top level: the agent-run component shape (agent-provider beside agent-ask-draft).
    const dist = fakeBuild({
      'src/a.ts': "import { B } from './b';\nexport const A = ['x'] as const;\nexport function a() { return B; }\n",
      'src/b.ts': "import { a } from './a';\nimport { c } from './c';\nexport const B = 1;\nexport function b() { return a() + c(); }\n",
      'src/c.ts': "import { A } from './a';\nexport const C = new Set(A);\nexport function c() { return C.size; }\n",
    }, {
      alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: ['src/a.ts'], imports: ['beta'] },
      beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha', 'gamma'] },
      gamma: { file: 'assets/gamma-CCCCCCCC.js', modules: ['src/c.ts'], imports: ['alpha'] },
    });
    const verdict = await run(dist, [['alpha', 'beta', 'gamma']]);
    expect(verdict.code).toBe(1);
    expect(verdict.out).toMatch(/src\/c\.ts:2 reads A imported from .*src\/a\.ts \(chunk alpha\)/u);
    expect(verdict.out).not.toContain('allow-listed cycle not in this build');
  });

  it('runs the proof once per allowed cycle and names a listed cycle that no longer occurs', async () => {
    const dist = fakeBuild({
      'src/a.ts': "import { B } from './b';\nexport function a() { return B; }\n",
      'src/b.ts': "import { a } from './a';\nexport const B = 1;\nexport function b() { return a(); }\n",
      'src/c.ts': "import { D } from './d';\nexport function c() { return D; }\n",
      'src/d.ts': "import { c } from './c';\nexport const D = 1;\nexport function d() { return c(); }\n",
    }, {
      ...pair,
      gamma: { file: 'assets/gamma-CCCCCCCC.js', modules: ['src/c.ts'], imports: ['delta'] },
      delta: { file: 'assets/delta-DDDDDDDD.js', modules: ['src/d.ts'], imports: ['gamma'] },
    });
    const verdict = await run(dist, [['alpha', 'beta'], ['delta', 'gamma'], ['gone', 'missing']]);
    expect(verdict.code).toBe(0);
    expect(checker.loadTimeProofCounters.cycles).toBe(2);
    expect(verdict.out.match(/allowed \(0 load-time reads\)/gu)).toHaveLength(2);
    expect(verdict.out).toContain('allow-listed cycle not in this build: gone + missing');
  });
});
