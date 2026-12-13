// u-chunkcalls4: the load-time proof follows (1) getters and setters run by a member read or write at load (`o.x`,
// `K.x`, `new K().x`, `const { x } = o`, `o.x = 1`), (2) `K.prototype.m = f` and `K.prototype.m()`, (3) `super.m()`
// and `super(...)` into a local base class (also one named through `const B = Base`), and (4) objects and instances
// stored in a `let` / `const` inside a function, or in a module-level `let` assigned later, then called. Each flagged
// case runs `build` (a binding of chunk beta) while chunk alpha loads; they passed the proof on df0c82061e.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

type Counter = 'accessors' | 'prototype' | 'super' | 'scoped';
const counters = (): Record<Counter, number> | undefined => (checker as unknown as { classMemberProofCounters?: Record<Counter, number> }).classMemberProofCounters;

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
beforeEach(() => {
  Object.assign(checker.localCallProofCounters, { followed: 0 });
  const found = counters();
  if (found !== undefined) Object.assign(found, { accessors: 0, prototype: 0, super: 0, scoped: 0 });
});

function fakeBuild(sources: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-accessors-'));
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
const expectFlagged = (found: readonly string[], counter: Counter): void => {
  expect(found.length).toBeGreaterThan(0);
  expect(found[0]).toMatch(/src\/a\.ts:\d+ reads build imported from src\/b\.ts/u);
  expect(checker.localCallProofCounters.followed).toBeGreaterThan(0);
  // Rule 12: the new resolution path, not an older one, reached the function.
  expect(counters()?.[counter]).toBeGreaterThan(0);
};
const cases = (counter: Counter, flagged: Record<string, string>, clean: Record<string, string>): void => {
  for (const [name, body] of Object.entries(flagged)) it(`flags: ${name}`, async () => { expectFlagged(await proof(body), counter); });
  for (const [name, body] of Object.entries(clean)) it(`passes: ${name}`, async () => { expect(await proof(body)).toEqual([]); });
};

describe('load-time proof follows getters and setters', () => {
  cases('accessors', {
    'object getter read': 'const o = { get x() { return build(); } };\nexport const v = o.x;\n',
    "object getter read by o['x']": "const o = { get x() { return build(); } };\nexport const v = o['x'];\n",
    'getter read by destructuring': 'const o = { get x() { return build(); } };\nconst { x } = o;\nexport { x };\n',
    'getter read through a nested object': 'const o = { a: { get x() { return build(); } } };\nexport const v = o.a.x;\n',
    'object setter assigned': 'const o = { set x(value: number) { build(); } };\no.x = 1;\n',
    'compound assignment runs the getter': 'const o = { get x() { return build(); }, set x(value: number) {} };\no.x += 1;\n',
    'static getter read': 'class K { static get x() { return build(); } }\nexport const v = K.x;\n',
    'instance getter on a new instance': 'class K { get x() { return build(); } }\nexport const v = new K().x;\n',
    'instance getter on a stored instance': 'class K { get x() { return build(); } }\nconst k = new K();\nexport const v = k.x;\n',
    'getter read through this in the constructor': 'class K { constructor() { void this.x; } get x() { return build(); } }\nexport const k = new K();\n',
    'inherited getter': 'class Base { get x() { return build(); } }\nclass K extends Base {}\nexport const v = new K().x;\n',
    'getter read inside a function called at load': 'const o = { get x() { return build(); } };\nfunction boot() { return o.x; }\nexport const v = boot();\n',
    'getter read then called': 'const o = { get x() { build(); return () => 1; } };\nexport const v = o.x();\n',
  }, {
    'getter read only inside an uncalled function': 'const o = { get x() { return build(); } };\nexport function h() { return o.x; }\n',
    'other member read': 'const o = { get x() { return build(); }, y: 1 };\nexport const v = o.y;\n',
    'setter never assigned, only read': 'const o = { set x(value: number) { build(); } };\nexport const v = o.x;\n',
    'instance getter read on the class': 'class K { get x() { return build(); } }\nexport const v = (K as unknown as { x: number }).x;\n',
    'static getter read on an instance': 'class K { static get x() { return build(); } }\nexport const v = (new K() as unknown as { x: number }).x;\n',
  });
});

describe('load-time proof follows K.prototype', () => {
  cases('prototype', {
    'K.prototype.m()': 'class K { m() { return build(); } }\nexport const v = K.prototype.m();\n',
    "K.prototype['m']()": "class K { m() { return build(); } }\nexport const v = K.prototype['m']();\n",
    'K.prototype.m = f, then new K().m()': `${f}class K {}\n(K.prototype as Record<string, unknown>).m = f;\nexport const v = (new K() as unknown as { m(): number }).m();\n`,
    'K.prototype.m = f, then a stored instance': `${f}class K {}\nK.prototype.m = f;\nconst k = new K();\nexport const v = k.m();\n`,
    'K.prototype.m = f, called by the constructor': `${f}class K { constructor() { this.m(); } }\nK.prototype.m = f;\nexport const k = new K();\n`,
    'K.prototype getter read': 'class K { get x() { return build(); } }\nexport const v = K.prototype.x;\n',
  }, {
    'prototype method added, never called': `${f}class K {}\nK.prototype.m = f;\nexport const k = new K();\n`,
    'other prototype method called': `${f}class K {}\nK.prototype.m = f;\nK.prototype.n = () => 1;\nexport const v = new K().n();\n`,
    'prototype method is not a static': `${f}class K {}\nK.prototype.m = f;\nexport const v = K.m?.();\n`,
  });
});

describe('load-time proof follows super into a local base class', () => {
  cases('super', {
    'super.m() in an instance method': 'class Base { m() { return build(); } }\nclass K extends Base { n() { return super.m(); } }\nexport const v = new K().n();\n',
    'super.m() in the constructor': 'class Base { m() { return build(); } }\nclass K extends Base { constructor() { super(); super.m(); } }\nexport const k = new K();\n',
    'super.m() in a static block': 'class Base { static m() { return build(); } }\nclass K extends Base { static { super.m(); } }\nexport { K };\n',
    'super.m() in a static method called': 'class Base { static m() { return build(); } }\nclass K extends Base { static n() { return super.m(); } }\nexport const v = K.n();\n',
    "super['m']()": "class Base { m() { return build(); } }\nclass K extends Base { n() { return super['m'](); } }\nexport const v = new K().n();\n",
    'super getter read': 'class Base { get x() { return build(); } }\nclass K extends Base { n() { return super.x; } }\nexport const v = new K().n();\n',
    'super(...) into a base named by an alias': 'class Base { constructor() { build(); } }\nconst B = Base;\nclass K extends B { constructor() { super(); } }\nexport const k = new K();\n',
    'super.m() into a base named by an alias': 'class Base { m() { return build(); } }\nconst B = Base;\nclass K extends B { n() { return super.m(); } }\nexport const v = new K().n();\n',
  }, {
    'super.m() only in an uncalled method': 'class Base { m() { return build(); } }\nclass K extends Base { n() { return super.m(); } }\nexport const k = new K();\n',
    'super.n() names another base method': 'class Base { m() { return build(); } n() { return 1; } }\nclass K extends Base { p() { return super.n(); } }\nexport const v = new K().p();\n',
    'instance super does not reach a base static': 'class Base { static m() { return build(); } m() { return 1; } }\nclass K extends Base { n() { return super.m(); } }\nexport const v = new K().n();\n',
  });
});

describe('load-time proof follows objects and instances stored in scoped bindings', () => {
  const K = 'class K { m() { return build(); } }\n';
  cases('scoped', {
    'let inside a function called at load': `${K}function boot() { let k = new K(); return k.m(); }\nexport const v = boot();\n`,
    'const inside a function called at load': `${K}function boot() { const k = new K(); return k.m(); }\nexport const v = boot();\n`,
    'let assigned after its declaration': `${K}function boot() { let k = null as K | null; k = new K(); return k!.m(); }\nexport const v = boot();\n`,
    'object literal in a let': `${f}function boot() { let o = { g: f }; return o.g(); }\nexport const v = boot();\n`,
    'let inside an arrow run at load': `${K}export const v = (() => { let k = new K(); return k.m(); })();\n`,
    'let inside a block of a function': `${K}function boot() { if (Math.random() > 2) return 0; { let k = new K(); return k.m(); } }\nexport const v = boot();\n`,
    'module-level let assigned in a function run at load': `${K}let k: K | undefined;\nfunction init() { k = new K(); }\ninit();\nexport const v = k!.m();\n`,
    'scoped instance getter read': 'class K { get x() { return build(); } }\nfunction boot() { let k = new K(); return k.x; }\nexport const v = boot();\n',
  }, {
    'let inside an uncalled function': `${K}export function boot() { let k = new K(); return k.m(); }\n`,
    'same name in another, uncalled function': `${K}function boot() { let k = { m: () => 1 }; return k.m(); }\nexport function other() { let k = new K(); return k; }\nexport const v = boot();\n`,
    'inner let shadows a module-level instance': `${K}const k = new K();\nfunction boot() { let k = { m: () => 1 }; return k.m(); }\nexport const v = boot();\nexport { k };\n`,
    'parameter shadows a module-level instance': `${K}const k = new K();\nfunction boot(k: { m(): number }) { return k.m(); }\nexport const v = boot({ m: () => 1 });\nexport { k };\n`,
    'reassigned to itself only': `${K}function boot() { let k = { m: () => 1 }; k = k; k = k; return k.m(); }\nexport const v = boot();\n`,
  });
});
