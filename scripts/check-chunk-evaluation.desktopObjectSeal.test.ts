// u-desktopbundle: `Object.freeze(o)` (and seal / preventExtensions) runs no function or getter of o, so passing an
// object of stored functions to it is not a load-time call of them. On the desktop (VITE_AGENTIC_BUILD) build of
// fcb40f75a3 the proof flagged collectionStore.ts (`Object.freeze(store)`) and opSource.ts (`Object.freeze({ ... })`)
// for reads inside async functions nothing runs at load. The frozen value is still an object: calling through it at
// load is followed, and a module that binds its own `Object` keeps the conservative rule.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { Object.assign(checker.objectSealProofCounters, { skipped: 0, seen: 0 }); });

function fakeBuild(sources: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-objseal-'));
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

const f = 'async function f() { return build(); }\n';

describe('load-time proof: Object.freeze / seal / preventExtensions run nothing of their argument', () => {
  const clean: Record<string, string> = {
    // The collectionStore.ts shape.
    'object of stored functions frozen': `${f}const store = { f, async g() { return build(); } };\nexport const s = Object.freeze(store);\n`,
    // The opSource.ts shape.
    'inline literal frozen': `${f}export const plugin = Object.freeze({ id: 'op', run: f, async render() { return build(); } });\n`,
    'sealed': `${f}const o = { f };\nObject.seal(o);\n`,
    'preventExtensions': `${f}const o = { f };\nexport const p = Object.preventExtensions(o);\n`,
    'frozen under as const': `${f}export const p = Object.freeze({ f } as const);\n`,
  };
  for (const [name, body] of Object.entries(clean)) {
    it(`passes: ${name}`, async () => {
      expect(await proof(body)).toEqual([]);
      expect(checker.objectSealProofCounters.skipped).toBeGreaterThan(0);
    });
  }
  const flagged: Record<string, string> = {
    'frozen object, member called at load': `${f}const store = { f };\nexport const s = Object.freeze(store);\nexport const v = s.f();\n`,
    'inline frozen literal called at load': `${f}export const v = Object.freeze({ f }).f();\n`,
    'frozen object then passed to another call': `${f}const o = Object.freeze({ f });\ndeclare function setup(x: unknown): void;\nsetup(o);\n`,
    'Object.assign still runs getters': `const o = { get g() { return build(); } };\nexport const v = Object.assign({}, o);\n`,
    'other Object built-in': `${f}const o = { f };\ndeclare const sink: unknown[];\nObject.values(o).forEach(fn => sink.push(fn));\n`,
    'shadowed Object': `${f}const Object = { freeze(x: { f: () => unknown }) { return x.f(); } };\nexport const v = Object.freeze({ f });\n`,
    'imported Object': `import { Object } from './objectShim';\n${f}export const v = Object.freeze({ f });\n`,
    'frozen value read at load': `const box = { n: 0 };\nexport const v = Object.freeze({ b: build, box });\n`,
  };
  for (const [name, body] of Object.entries(flagged)) {
    it(`flags: ${name}`, async () => {
      const found = await proof(body);
      expect(found.length).toBeGreaterThan(0);
      expect(found[0]).toMatch(/src\/a\.ts:\d+ reads build imported from src\/b\.ts/u);
    });
  }
});
