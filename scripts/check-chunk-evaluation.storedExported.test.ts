// From reviewer fable, fix-chunkcycle2 round 2 (head 5d8647d1a072), plus await using and the allowance bounds: a stored imported function can run at load (TDZ).
// Each case is a real TDZ when chunk alpha evaluates before beta (ReferenceError: Cannot access 'B' before
// initialization), and each passed the proof on 736109265fb4 because the imported function was "stored".
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fakeBuild(sources: Record<string, string>, chunks: Record<string, { file: string; modules: string[]; imports: string[] }>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-review-'));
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

const pair = {
  alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: ['src/a.ts'], imports: ['beta'] },
  beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha'] },
};

async function run(dist: string): Promise<number> {
  return checker.runChunkEvaluationCli(['--whole-manifest', dist], {}, { full: () => Promise.reject(new Error('no browser')), log: () => undefined }, [['alpha', 'beta']]);
}

describe('review fable round 2: a stored imported function can still run while the chunk loads', () => {
  const b = "import { a } from './a';\nexport const B = 1;\nexport function build(): number { return B; }\nexport function b() { return a(); }\n";
  const I = "import { build } from './b';\n";
  const E = 'export function a() { return 1; }\n';
  it('exported container read at load time by another module of the same chunk', async () => {
    const two = { ...pair, alpha: { ...pair.alpha, modules: ['src/a.ts', 'src/c.ts'] } };
    const c = "import { d } from './a';\nexport const v = d.make();\n";
    expect(await run(fakeBuild({ 'src/a.ts': I + 'export const d = { make: build };\n' + E, 'src/b.ts': b, 'src/c.ts': c }, two))).toBe(1);
  });
  it('container read inside an IIFE', async () => {
    expect(await run(fakeBuild({ 'src/a.ts': I + 'const d = { make: build };\nexport const v = (() => d.make())();\n' + E, 'src/b.ts': b }, pair))).toBe(1);
  });
  it('container read by a local function called at load time', async () => {
    expect(await run(fakeBuild({ 'src/a.ts': I + 'const d = { make: build };\nfunction go() { return d.make(); }\nexport const v = go();\n' + E, 'src/b.ts': b }, pair))).toBe(1);
  });
  it('container read in a computed method name', async () => {
    expect(await run(fakeBuild({ 'src/a.ts': I + 'const d = { make: build };\nexport class K { [d.make()]() { return 1; } }\n' + E, 'src/b.ts': b }, pair))).toBe(1);
  });
  it('container read through an await using declaration', async () => {
    expect(await run(fakeBuild({ 'src/a.ts': I + 'await using r = { [Symbol.asyncDispose]: build };\n' + E, 'src/b.ts': b }, pair))).toBe(1);
  });
  it('a plain stored reference is flagged too: the stored-function exemption is gone', async () => {
    expect(await run(fakeBuild({ 'src/a.ts': I + 'const d = { make: build };\n' + E, 'src/b.ts': b }, pair))).toBe(1);
  });
  it('the creativeSeriesRenderHost allowance matches only its file, name and container property', async () => {
    const host = 'src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts';
    const hostPair = { ...pair, alpha: { ...pair.alpha, modules: [host] } };
    const bb = b.replace("'./a'", "'./ui/automation/agentRun/project/creativeSeriesRenderHost'").replace('build', 'buildCreativeSeriesDocumentV1');
    const imp = "import { buildCreativeSeriesDocumentV1 } from '../../../../b';\n";
    const allowed = imp + 'const defaults = { build: buildCreativeSeriesDocumentV1 };\nexport function a() { return defaults.build(); }\n';
    // The allowance names a repo-relative file, so prove from the fake build's own root.
    const dist = fakeBuild({ [host]: allowed, 'src/b.ts': bb, 'src/a.ts': E }, hostPair);
    const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8')) as Manifest;
    const proof = await checker.proveCycleLoadTimeSafe(dist, manifest, ['assets/alpha-AAAAAAAA.js', 'assets/beta-BBBBBBBB.js'], dirname(dist));
    expect(proof.failures).toEqual([]);
    expect(proof.crossImports).toBe(2);
    const called = imp + 'const v = buildCreativeSeriesDocumentV1();\nexport function a() { return v; }\n';
    expect(await run(fakeBuild({ [host]: called, 'src/b.ts': bb, 'src/a.ts': E }, hostPair))).toBe(1);
    const otherContainer = imp + 'const other = { build: buildCreativeSeriesDocumentV1 };\nexport function a() { return other.build(); }\n';
    expect(await run(fakeBuild({ [host]: otherContainer, 'src/b.ts': bb, 'src/a.ts': E }, hostPair))).toBe(1);
    expect(await run(fakeBuild({ 'src/a.ts': allowed.replace('../../../../b', './b'), 'src/b.ts': b.replace('build', 'buildCreativeSeriesDocumentV1') }, pair))).toBe(1);
  });
});
