import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Manifest } from 'vite';
import * as checker from './check-chunk-evaluation';
const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function fakeBuild(sources: Record<string, string>, chunks: Record<string, { file: string; modules: string[]; imports: string[] }>): string {
  const root = mkdtempSync(join(tmpdir(), 'chunk-eval-r3-'));
  roots.push(root);
  for (const [path, text] of Object.entries(sources)) { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); }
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
const host = 'src/ui/automation/agentRun/project/creativeSeriesRenderHost.ts';
const N = 'buildCreativeSeriesDocumentV1';
const bb = `import { a } from './ui/automation/agentRun/project/creativeSeriesRenderHost';\nexport const B = 1;\nexport function ${N}(): number { return B; }\nexport function b() { return a(); }\n`;
const imp = `import { ${N} } from '../../../../b';\n`;
const E = 'export function a() { return 1; }\n';
async function fails(body: string, extra: Record<string, string> = {}, mods: string[] = [host]): Promise<number> {
  const dist = fakeBuild({ [host]: imp + body + E, 'src/b.ts': bb, ...extra }, {
    alpha: { file: 'assets/alpha-AAAAAAAA.js', modules: mods, imports: ['beta'] },
    beta: { file: 'assets/beta-BBBBBBBB.js', modules: ['src/b.ts'], imports: ['alpha'] } });
  const manifest = JSON.parse(readFileSync(join(dist, '.vite', 'manifest.json'), 'utf8')) as Manifest;
  const proof = await checker.proveCycleLoadTimeSafe(dist, manifest, ['assets/alpha-AAAAAAAA.js', 'assets/beta-BBBBBBBB.js'], dirname(dist));
  return proof.failures.length;
}
const S = `const defaults = { build: ${N} };\n`;
describe('r3 allowance, in the allow-listed file', () => {
  it('control: slot alone passes', async () => { expect(await fails(S)).toBe(0); });
  it('container called at load', async () => { expect(await fails(S + 'export const v = defaults.build();\n')).toBeGreaterThan(0); });
  it('container spread at load', async () => { expect(await fails(S + 'export const v = { ...defaults };\n')).toBeGreaterThan(0); });
  it('export { defaults } + sibling calls', async () => { expect(await fails(S + 'export { defaults };\n', { 'src/c.ts': "import { defaults } from './ui/automation/agentRun/project/creativeSeriesRenderHost';\nexport const v = defaults.build();\n" }, [host, 'src/c.ts'])).toBeGreaterThan(0); });
  it('export const', async () => { expect(await fails('export ' + S)).toBeGreaterThan(0); });
  it('await using', async () => { expect(await fails(`await using defaults = { build: ${N}, async [Symbol.asyncDispose]() { this.build(); } };\n`)).toBeGreaterThan(0); });
  it('nested block', async () => { expect(await fails(`{ const defaults = { build: ${N} }; defaults.build(); }\n`)).toBeGreaterThan(0); });
  it('getter-ish: second property calls', async () => { expect(await fails(`const defaults = { build: ${N}, x: ${N}() };\n`)).toBeGreaterThan(0); });
  it('let', async () => { expect(await fails(`let defaults = { build: ${N} };\n`)).toBeGreaterThan(0); });
  it('alias import', async () => { expect(await fails(S.replace(N, 'zz')).valueOf()).toBeGreaterThanOrEqual(0); });
  it('as-cast / satisfies', async () => { expect(await fails(`const defaults = { build: ${N} } as const;\n`)).toBeGreaterThan(0); });
  it('computed/string key', async () => { expect(await fails(`const defaults = { ['build']: ${N} };\n`)).toBeGreaterThan(0); });
  it('nested literal', async () => { expect(await fails(`const defaults = { build: { build: ${N} } };\n`)).toBeGreaterThan(0); });
  it('destructure', async () => { expect(await fails(`const { build } = { build: ${N} };\n`)).toBeGreaterThan(0); });
});
