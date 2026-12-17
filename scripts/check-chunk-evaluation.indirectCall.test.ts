// u-chunkcalls: the load-time proof follows indirect calls of local functions. Each flagged case runs `build` (a
// binding of chunk beta) while chunk alpha loads, a real TDZ when alpha evaluates first, and each passed the proof on
// 1fef2fdd22c1 because only direct calls `f()` / `new F()` / IIFEs were followed.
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
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-indirect-'));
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

describe('load-time proof follows indirect calls of local functions', () => {
  const flagged: Record<string, string> = {
    'f.call(...)': `${f}export const v = f.call(null);\n`,
    'f.apply(...)': `${f}export const v = f.apply(null, []);\n`,
    'f.bind(...)()': `${f}export const v = f.bind(null)();\n`,
    'bound function stored then called': `${f}const g = f.bind(null);\nexport const v = g();\n`,
    'bound function stored then .call(...)': `${f}const g = f.bind(null);\nexport const v = g.call(null);\n`,
    'alias stored then called': `${f}const g = f;\nexport const v = g();\n`,
    'function expression .call(this)': 'export const v = (function () { return build(); }).call(undefined);\n',
    'arr.forEach(f)': `${f}[1].forEach(f);\n`,
    'local init(f) that calls its parameter': `${f}function init(cb: () => number) { return cb(); }\nexport const v = init(f);\n`,
    'unknown callee gets f (conservative)': `${f}declare function register(cb: () => number): void;\nregister(f);\n`,
    'new Promise(f)': `${f}export const p = new Promise(f);\n`,
    'queueMicrotask(f)': `${f}queueMicrotask(f);\n`,
    'inline arrow argument': '[1].forEach(() => build());\n',
    'bound function passed as an argument': `${f}[1].forEach(f.bind(null));\n`,
    'function inside an object literal argument': `${f}declare function setup(o: { init: () => number }): void;\nsetup({ init: f });\n`,
    'function inside an array literal argument': `${f}declare function setup(o: (() => number)[]): void;\nsetup([f]);\n`,
    'argument passed from a function called at load': `${f}function boot() { [1].forEach(f); }\nboot();\n`,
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
    'bound function stored, never called': `${f}const g = f.bind(null);\nexport function h() { return g(); }\n`,
    'f.call inside an uncalled function': `export ${f}export function h() { return f.call(null); }\n`,
    'callback passed inside an uncalled function': `${f}export function h() { [1].forEach(f); }\n`,
    'function stored in an exported array is not an argument': `${f}export const handlers = [f];\n`,
    'returned closure passed nowhere': 'function mk() { return () => build(); }\nexport const v = mk();\n',
  };
  for (const [name, body] of Object.entries(clean)) {
    it(`passes: ${name}`, async () => { expect(await proof(body)).toEqual([]); });
  }
});
