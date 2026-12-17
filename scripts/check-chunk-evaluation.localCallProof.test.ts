// fix-chunkcycle3: the load-time proof follows module-level calls of local functions (and IIFEs) into their bodies.
// Each failing case is a real TDZ when chunk alpha evaluates before beta, and each passed the proof on 11acd9b9c6ca
// because the scan skipped every function body.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
beforeEach(() => { if ('localCallProofCounters' in checker) Object.assign(checker.localCallProofCounters, { followed: 0 }); });

function fakeBuild(sources: Record<string, string>, alphaModules: string[]): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-localcall-'));
  roots.push(root);
  for (const [path, text] of Object.entries(sources)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
  const dist = join(root, 'dist');
  mkdirSync(join(dist, '.vite'), { recursive: true });
  const chunks = {
    alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: alphaModules, imports: ['beta'] },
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

async function failures(path: string, a: string, importer: string): Promise<readonly string[]> {
  const b = `import { a } from '${importer}';\nexport const B = 1;\nexport function build(): number { return B; }\nexport function buildCreativeSeriesDocumentV1(): number { return B; }\nexport function b() { return a(); }\n`;
  const dist = fakeBuild({ [path]: a, 'src/b.ts': b }, [path]);
  const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8')) as Manifest;
  const proof = await checker.proveCycleLoadTimeSafe(dist, manifest, ['assets/alpha-AAAAAAAA.js', 'assets/beta-BBBBBBBB.js'], dirname(dist));
  return proof.failures;
}
const plain = (body: string): Promise<readonly string[]> => failures('src/a.ts', `import { build } from './b';\n${body}export function a() { return 1; }\n`, './a');

describe('load-time proof follows module-level calls of local functions', () => {
  const flagged: Record<string, string> = {
    'function declaration called at load': 'function f() { return build(); }\nexport const v = f();\n',
    'called before its declaration (hoisted)': 'export const v = f();\nfunction f() { return build(); }\n',
    'transitive through a second function': 'function g() { return build(); }\nfunction f() { return g(); }\nexport const v = f();\n',
    'const arrow called at load': 'const f = () => build();\nexport const v = f();\n',
    'const function expression called at load': 'const f = function () { return build(); };\nexport const v = f();\n',
    'arrow IIFE': 'export const v = (() => build())();\n',
    'function IIFE': 'export const v = (function () { return build(); })();\n',
    'default parameter of a called function': 'function f(x = build()) { return x; }\nexport const v = f();\n',
    'call result then member': 'function f() { return { n: build() }; }\nexport const v = f().n;\n',
    'called from a class static block': 'function f() { return build(); }\nexport class K { static v = f(); }\n',
    'recursive local functions terminate': 'function f(n: number): number { return n > 0 ? g(n - 1) : build(); }\nfunction g(n: number): number { return f(n); }\nexport const v = f(2);\n',
  };
  for (const [name, body] of Object.entries(flagged)) {
    it(`flags: ${name}`, async () => {
      const found = await plain(body);
      expect(found.length).toBeGreaterThan(0);
      expect(found[0]).toMatch(/src\/a\.ts:\d+ reads build imported from src\/b\.ts/u);
      expect(checker.localCallProofCounters.followed).toBeGreaterThan(0);
    });
  }
  const clean: Record<string, string> = {
    'function never called at load': 'export function f() { return build(); }\n',
    'called only from an uncalled function': 'function g() { return build(); }\nexport function f() { return g(); }\n',
    'returned closure is not run': 'function f() { return () => build(); }\nexport const v = f();\n',
    'local function passed as a callback is not followed here': 'export function f() { return build(); }\nexport const handlers = [1];\n',
  };
  for (const [name, body] of Object.entries(clean)) {
    it(`passes: ${name}`, async () => { expect(await plain(body)).toEqual([]); });
  }
  it('fable round 3: an allow-listed container read inside a function called at load is no longer allowed', async () => {
    const host = 'src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts';
    const head = "import { buildCreativeSeriesDocumentV1 } from '../../../../b';\nconst defaults = { build: buildCreativeSeriesDocumentV1 };\n";
    const tail = 'export function a() { return 1; }\n';
    expect(await failures(host, head + tail, './ui/automation/agentRun/project/creativeSeriesRenderHost')).toEqual([]);
    expect(await failures(host, `${head}function f() { return defaults.build(); }\nexport const v = f();\n${tail}`, './ui/automation/agentRun/project/creativeSeriesRenderHost')).not.toEqual([]);
  });
});
