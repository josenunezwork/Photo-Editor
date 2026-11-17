import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { unzipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { localMethodFixture, localMethodPixels } from '../../tests/fixtures/localMethod';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { parseGimpshopProject } from '@/lib/project/gimpshop';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { parseAutomationCommand } from '@/lib/automation/recipe/commands';
import { runAutomationLocalMethod } from '@/lib/automation/generalImage/methodAutomation';
import { assertMethodDestination, runMethodFiles, verifyMethodOriginal, writeVerified } from './methodRun';

const roots: string[] = [];
afterEach(async () => { vi.unstubAllGlobals(); await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function setup() {
  const root = await mkdtemp(join(tmpdir(), 'local-method-')); roots.push(root);
  const input = join(root, 'in'), out = join(root, 'out'); await mkdir(input);
  const source = localMethodPixels(), bytes = encodeRgba8Png({ ...source, data: source.rgba });
  await writeFile(join(input, 'product.png'), bytes);
  return { root, input, out, source, bytes, method: await localMethodFixture() };
}
it('executes identical method bytes through the command parser and CLI with verified PNG/native hashes, no provider, and unchanged originals', async () => {
  const fixture = await setup(), before = await readFile(join(fixture.input, 'product.png'));
  const fetch = vi.fn(() => { throw new Error('No network'); }); vi.stubGlobal('fetch', fetch);
  const methodJson = JSON.stringify(fixture.method), parsed = parseAutomationCommand({ command: 'run-local-method', payload: { methodJson,
    source: { width: fixture.source.width, height: fixture.source.height, rgbaBase64: Buffer.from(fixture.source.rgba).toString('base64'), identity: 'source', revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb' } } });
  expect(parsed.errors).toEqual([]);
  if (parsed.command?.command !== 'run-local-method') throw new Error('Command not parsed');
  const browser = await runAutomationLocalMethod(parsed.command.request);
  const cli = await runMethodFiles({ ...fixture, method: JSON.parse(methodJson) });
  expect(cli).toMatchObject({ count: 1, written: 1, needsCheck: 0, providerRequests: 0, providerSpend: 0 });
  expect(cli.methodDigest).toBe(browser.receipt.methodDigest);
  expect(cli.rows[0]?.originalUnchanged).toBe(true);
  expect(browser.status).toBe('checks-passed');
  if (!('outputs' in browser)) throw new Error('Missing output');
  // Native archives include intake witnesses, so compare visible PNG bytes across the two decoder identities.
  const png = await readFile(join(fixture.out, '0001-result.png'));
  expect(png).toEqual(Buffer.from(browser.outputs[0]!.base64, 'base64'));
  for (const output of cli.rows[0]!.outputs) expect(hash(await readFile(join(fixture.out, output.path)))).toBe(output.sha256);
  if (browser.status !== 'checks-passed' || !('outputs' in browser)) throw new Error('No detached output');
  const browserPng = browser.outputs.find(output => output.name === 'result.png')!;
  expect(await readFile(join(fixture.out, '0001-result.png'))).toEqual(Buffer.from(browserPng.base64, 'base64'));
  for (const output of cli.rows[0]!.outputs) expect(hash(await readFile(join(fixture.out, output.path)))).toBe(output.sha256);
  const native = unzipSync(await readFile(join(fixture.out, '0001-result.gimpshop')));
  const manifest = JSON.parse(new TextDecoder().decode(native['manifest.json']));
  expect(manifest.layers).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'source', visible: false, hasMask: true })]));
  expect(JSON.parse(new TextDecoder().decode(native['method.json']))).toEqual(fixture.method);
  expect((await decodeRgba8Png(native['layers/source.png']!)).data).toEqual(fixture.source.rgba);
  const archiveBytes = await readFile(join(fixture.out, '0001-result.gimpshop'));
  const parsedProject = await parseGimpshopProject(new File([Uint8Array.from(archiveBytes).buffer], 'result.gimpshop'));
  expect(parsedProject.document.layers.map(layer => layer.id)).toEqual(['result', 'source']);
  expect(parsedProject.document.layers[1]!.quad).toEqual(manifest.layers[1].quad);
  expect(parsedProject.document.layers[1]!.sourceSize).toEqual({ w: fixture.source.width, h: fixture.source.height });
  expect(await readFile(join(fixture.input, 'product.png'))).toEqual(before);
  expect(JSON.parse(await readFile(join(fixture.out, 'receipt.json'), 'utf8'))).toEqual(cli);
  expect(fetch).not.toHaveBeenCalled();
});
it('continues after corrupt, unsupported and symlink inputs without touching them', async () => {
  const fixture = await setup(); await writeFile(join(fixture.input, 'a.png'), 'corrupt'); await writeFile(join(fixture.input, 'notes.txt'), 'private');
  await symlink(join(fixture.input, 'product.png'), join(fixture.input, 'linked.png'));
  const result = await runMethodFiles(fixture);
  expect(result).toMatchObject({ count: 4, written: 1, needsCheck: 3 });
  expect(result.rows.filter(row => row.status === 'needs-check').every(row => row.outputs.length === 0)).toBe(true);
  expect(await readFile(join(fixture.input, 'notes.txt'), 'utf8')).toBe('private');
});
it('refuses an existing destination without overwriting any previous output', async () => {
  const fixture = await setup(); await mkdir(fixture.out); await writeFile(join(fixture.out, '0001-result.png'), 'prior');
  await expect(runMethodFiles(fixture)).rejects.toThrow();
  expect(await readFile(join(fixture.out, '0001-result.png'), 'utf8')).toBe('prior');
  expect(await readdir(fixture.out)).toEqual(['0001-result.png']);
});
it('fences originals from output paths and detects changed bytes', async () => {
  const fixture = await setup(), path = join(fixture.input, 'product.png');
  expect(() => assertMethodDestination(fixture.input, join(fixture.input, 'child'))).toThrow('separate');
  expect(() => assertMethodDestination(fixture.input, fixture.root)).toThrow('separate');
  expect(() => assertMethodDestination(fixture.input, fixture.input)).toThrow('separate');
  await writeFile(path, 'changed externally');
  await expect(verifyMethodOriginal(path, hash(fixture.bytes), 1024 * 1024)).rejects.toThrow('original-changed');
});
it('refuses unavailable capabilities and invalid parameters before creating a destination', async () => {
  const fixture = await setup();
  await expect(runMethodFiles({ ...fixture, parameters: { margin: 3 } })).rejects.toThrow('parameter-out-of-range');
  const method = structuredClone(fixture.method);
  (method.artifact.helpers[0] as { digest: string }).digest = '0'.repeat(64);
  await expect(runMethodFiles({ ...fixture, method })).rejects.toThrow('local-capability-mismatch');
  expect(await readdir(fixture.root)).toEqual(['in']);
});

it('refuses an output that appears after destination admission', async () => {
  const fixture = await setup(); await mkdir(fixture.out);
  const path = join(fixture.out, 'result.png'); await writeFile(path, 'prior');
  const bytes = new TextEncoder().encode('replacement');
  await expect(writeVerified(path, bytes, hash(bytes))).rejects.toThrow();
  expect(await readFile(path, 'utf8')).toBe('prior');
});
