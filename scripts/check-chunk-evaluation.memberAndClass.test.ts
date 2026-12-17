// u-chunkcalls3: the load-time proof follows (1) nested object members (`o.a.g()`), (2) members assigned after the
// declaration (`const api = {}; api.run = f; api.run()`), and (3) classes: static members and static blocks that call
// static methods (`K.m()`, `this.m()`), and `new K()` at load reaching the constructor, instance field initialisers,
// a local base class and methods called on the new instance. Each flagged case runs `build` (a binding of chunk beta)
// while chunk alpha loads; the nested, added and class cases passed the proof on 1a1ae80b44.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  Object.assign(checker.indirectCallProofCounters, { followed: 0 });
  Object.assign(checker.localCallProofCounters, { followed: 0 });
  if ('memberProofCounters' in checker) Object.assign(checker.memberProofCounters, { nested: 0, added: 0, classes: 0 });
});

function fakeBuild(sources: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-memberclass-'));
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
const expectFlagged = (found: readonly string[], counter?: 'nested' | 'added' | 'classes' | 'local'): void => {
  expect(found.length).toBeGreaterThan(0);
  expect(found[0]).toMatch(/src\/a\.ts:\d+ reads build imported from src\/b\.ts/u);
  if (counter === undefined) return;
  expect(checker.localCallProofCounters.followed).toBeGreaterThan(0);
  // Rule 12: the new resolution path, not an older one, reached the function.
  if (counter !== 'local') expect(checker.memberProofCounters[counter]).toBeGreaterThan(0);
};

describe('load-time proof follows nested object members', () => {
  const flagged: Record<string, string> = {
    'o.a.g()': `${f}const o = { a: { g: f } };\nexport const v = o.a.g();\n`,
    "o['a'].g()": `${f}const o = { a: { g: f } };\nexport const v = o['a'].g();\n`,
    "o.a['g']()": `${f}const o = { a: { g: f } };\nexport const v = o.a['g']();\n`,
    'three levels': `${f}const o = { a: { b: { g: f } } };\nexport const v = o.a.b.g();\n`,
    'nested method': 'const o = { a: { g() { return build(); } } };\nexport const v = o.a.g();\n',
    'nested shorthand': `${f}const o = { a: { f } };\nexport const v = o.a.f();\n`,
    'member names another module-level object': `${f}const inner = { g: f };\nconst o = { a: inner };\nexport const v = o.a.g();\n`,
    'shorthand names another object': `${f}const inner = { g: f };\nconst o = { inner };\nexport const v = o.inner.g();\n`,
    'nested object aliased': `${f}const o = { a: { g: f } };\nconst inner = o.a;\nexport const v = inner.g();\n`,
    'nested member aliased': `${f}const o = { a: { g: f } };\nconst h = o.a.g;\nexport const v = h();\n`,
    'nested member as a callback': `${f}const o = { a: { g: f } };\n[1].forEach(o.a.g);\n`,
    'computed outer key': `${f}const o = { a: { g: f } };\nconst k = 'a';\nexport const v = o[k].g();\n`,
    'nested object passed to a load-time call': `${f}const o = { a: { g: f } };\ndeclare function setup(x: unknown): void;\nsetup(o.a);\n`,
  };
  for (const [name, body] of Object.entries(flagged)) it(`flags: ${name}`, async () => { expectFlagged(await proof(body), 'nested'); });
  const clean: Record<string, string> = {
    'nested, never called': `${f}const o = { a: { g: f } };\nexport function h() { return o.a.g(); }\n`,
    'sibling nested member called': `${f}const o = { a: { g: f, n: () => 1 } };\nexport const v = o.a.n();\n`,
    'other branch called': `${f}const o = { a: { g: f }, b: { g: () => 1 } };\nexport const v = o.b.g();\n`,
  };
  for (const [name, body] of Object.entries(clean)) it(`passes: ${name}`, async () => { expect(await proof(body)).toEqual([]); });
});

describe('load-time proof follows members assigned after the declaration', () => {
  const flagged: Record<string, string> = {
    'api.run = f; api.run()': `${f}const api = {} as Record<string, () => number>;\napi.run = f;\nexport const v = api.run();\n`,
    "api['run'] = f": `${f}const api: Record<string, () => number> = {};\napi['run'] = f;\nexport const v = api.run();\n`,
    'assigned arrow': 'const api: Record<string, () => number> = {};\napi.run = () => build();\nexport const v = api.run();\n',
    'assigned function expression': 'const api: Record<string, () => number> = {};\napi.run = function () { return build(); };\nexport const v = api.run();\n',
    'added beside declared members': `${f}const api: Record<string, () => number> = { n: () => 1 };\napi.run = f;\nexport const v = api.run();\n`,
    'added to a nested object': `${f}const api = { sub: {} as Record<string, () => number> };\napi.sub.run = f;\nexport const v = api.sub.run();\n`,
    'assigned inside a function called at load': `${f}const api: Record<string, () => number> = {};\nfunction init() { api.run = f; }\ninit();\nexport const v = api.run();\n`,
    'added then object passed to a load-time call': `${f}const api: Record<string, () => number> = {};\napi.run = f;\ndeclare function setup(x: unknown): void;\nsetup(api);\n`,
    'added then computed key': `${f}const api: Record<string, () => number> = {};\napi.run = f;\nconst k = 'run';\nexport const v = api[k]();\n`,
    'added member aliased': `${f}const api: Record<string, () => number> = {};\napi.run = f;\nconst h = api.run;\nexport const v = h();\n`,
  };
  for (const [name, body] of Object.entries(flagged)) it(`flags: ${name}`, async () => { expectFlagged(await proof(body), 'added'); });
  const clean: Record<string, string> = {
    'added, never called': `${f}const api: Record<string, () => number> = {};\napi.run = f;\nexport function h() { return api.run(); }\n`,
    'other added member called': `${f}const api: Record<string, () => number> = {};\napi.run = f;\napi.n = () => 1;\nexport const v = api.n();\n`,
    'same key on another object': `${f}const api: Record<string, () => number> = {};\nconst other: Record<string, () => number> = {};\napi.run = f;\nother.run = () => 1;\nexport const v = other.run();\n`,
  };
  for (const [name, body] of Object.entries(clean)) it(`passes: ${name}`, async () => { expect(await proof(body)).toEqual([]); });
});

describe('load-time proof follows classes', () => {
  const flagged: Record<string, string> = {
    'static field initialiser': `${f}class K { static x = f(); }\nexport { K };\n`,
    'static block': `${f}class K { static { f(); } }\nexport { K };\n`,
    'static block reads directly': 'class K { static { build(); } }\nexport { K };\n',
    'static block calls this.m()': 'class K { static m() { return build(); } static { this.m(); } }\nexport { K };\n',
    'static field calls K.m()': 'class K { static m() { return build(); } static x = K.m(); }\nexport { K };\n',
    'K.m() at top level': 'class K { static m() { return build(); } }\nexport const v = K.m();\n',
    'static arrow property called': 'class K { static run = () => build(); }\nexport const v = K.run();\n',
    'new K() runs the constructor': 'class K { constructor() { build(); } }\nexport const k = new K();\n',
    'new K() runs instance field initialisers': `${f}class K { x = f(); }\nexport const k = new K();\n`,
    'new K() runs a local base constructor': 'class Base { constructor() { build(); } }\nclass K extends Base {}\nexport const k = new K();\n',
    'constructor calls this.m()': 'class K { constructor() { this.m(); } m() { return build(); } }\nexport const k = new K();\n',
    'method called on the new instance': 'class K { m() { return build(); } }\nexport const v = new K().m();\n',
    'method called on a stored instance': 'class K { m() { return build(); } }\nconst k = new K();\nexport const v = k.m();\n',
    'class expression': 'const K = class { constructor() { build(); } };\nexport const k = new K();\n',
    'new inside a function called at load': 'class K { constructor() { build(); } }\nfunction boot() { return new K(); }\nexport const k = boot();\n',
    'class passed to a load-time call': 'class K { constructor() { build(); } }\ndeclare function define(k: unknown): void;\ndefine(K);\n',
  };
  for (const [name, body] of Object.entries(flagged)) it(`flags: ${name}`, async () => { expectFlagged(await proof(body), name.startsWith('static block reads') ? undefined : name === 'static field initialiser' || name === 'static block' ? 'local' : 'classes'); });
  const clean: Record<string, string> = {
    'class declared, never constructed': 'class K { constructor() { build(); } m() { return build(); } }\nexport { K };\n',
    'constructed only inside an uncalled function': 'class K { constructor() { build(); } }\nexport function make() { return new K(); }\n',
    'other static method called': 'class K { static m() { return build(); } static n() { return 1; } }\nexport const v = K.n();\n',
    'instance field not run without new': `${f}class K { x = f(); }\nexport { K };\n`,
    'other instance method called': 'class K { m() { return build(); } n() { return 1; } }\nexport const v = new K().n();\n',
  };
  for (const [name, body] of Object.entries(clean)) it(`passes: ${name}`, async () => { expect(await proof(body)).toEqual([]); });
});
