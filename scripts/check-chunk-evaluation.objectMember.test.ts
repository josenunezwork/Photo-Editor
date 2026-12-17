// u-chunkcalls2: the load-time proof follows a local function stored in a module-level object literal and called
// through it (`o.g()`, `o['g']()`, shorthand `{ f }`, a method), or the object passed whole to a load-time call. Each
// flagged case runs `build` (a binding of chunk beta) while chunk alpha loads, and each passed the proof on 66e1b35fa1.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { if ('indirectCallProofCounters' in checker) Object.assign(checker.indirectCallProofCounters, { followed: 0 }); });

function fakeBuild(sources: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-objmember-'));
  roots.push(root);
  for (const [path, text] of Object.entries(sources)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  const dist = join(root, 'dist');
  mkdirSync(join(dist, '.vite'), { recursive: true });
  const chunks = {
    alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: ['src/a.ts'], imports: ['beta'] },
    beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha'] },
  };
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

async function proof(body: string): Promise<readonly string[]> {
  const a = `import { build } from './b';\n${body}export function a() { return 1; }\n`;
  const b = "import { a } from './a';\nexport const B = 1;\nexport function build(): number { return B; }\nexport function b() { return a(); }\n";
  const dist = fakeBuild({ 'src/a.ts': a, 'src/b.ts': b });
  const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8')) as Manifest;
  return (await checker.proveCycleLoadTimeSafe(dist, manifest, ['assets/alpha-AAAAAAAA.js', 'assets/beta-BBBBBBBB.js'], dirname(dist))).failures;
}

const f = 'function f() { return build(); }\n';

describe('load-time proof follows local functions called through an object literal', () => {
  const flagged: Record<string, string> = {
    'o.g()': `${f}const o = { g: f };\nexport const v = o.g();\n`,
    "o['g']()": `${f}const o = { g: f };\nexport const v = o['g']();\n`,
    'shorthand { f } then o.f()': `${f}const o = { f };\nexport const v = o.f();\n`,
    'method in the literal': 'const o = { g() { return build(); } };\nexport const v = o.g();\n',
    'arrow property': 'const o = { g: () => build() };\nexport const v = o.g();\n',
    'o.g.call(...)': `${f}const o = { g: f };\nexport const v = o.g.call(null);\n`,
    'member aliased then called': `${f}const o = { g: f };\nconst h = o.g;\nexport const v = h();\n`,
    'member passed as a callback': `${f}const o = { g: f };\n[1].forEach(o.g);\n`,
    'computed key reads every member': `${f}const o = { g: f };\nconst k = 'g';\nexport const v = o[k]();\n`,
    'object passed to a load-time call': `${f}const o = { g: f };\ndeclare function setup(x: { g: () => number }): void;\nsetup(o);\n`,
    'object spread into a load-time argument': `${f}const o = { g: f };\ndeclare function setup(x: { g: () => number }): void;\nsetup({ ...o });\n`,
    'let object': `${f}let o = { g: f };\nexport const v = o.g();\n`,
    'object under as const': `${f}const o = { g: f } as const;\nexport const v = o.g();\n`,
    'called from a function called at load': `${f}const o = { g: f };\nfunction boot() { return o.g(); }\nexport const v = boot();\n`,
  };
  for (const [name, body] of Object.entries(flagged)) {
    it(`flags: ${name}`, async () => {
      const found = await proof(body);
      expect(found.length).toBeGreaterThan(0);
      expect(found[0]).toMatch(/src\/a\.ts:\d+ reads build imported from src\/b\.ts/u);
      expect(checker.indirectCallProofCounters.followed).toBeGreaterThan(0);
    });
  }
  const clean: Record<string, string> = {
    'object stored, never called': `${f}const o = { g: f };\nexport function h() { return o.g(); }\n`,
    'other member called': `${f}const o = { g: f, n: () => 1 };\nexport const v = o.n();\n`,
    'object passed inside an uncalled function': `${f}const o = { g: f };\nexport function h() { [o].forEach(x => x.g()); }\n`,
    'exported object, nothing called': `${f}export const o = { g: f };\n`,
    'same-named member of another object': `${f}const o = { g: f };\nconst p = { g: () => 1 };\nexport const v = p.g();\nexport function h() { return o.g(); }\n`,
  };
  for (const [name, body] of Object.entries(clean)) {
    it(`passes: ${name}`, async () => { expect(await proof(body)).toEqual([]); });
  }
});
