import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';

// CATALOGUE_TEST_LOAD_SCALE stretches every timeout when the machine is busy (default 1).
const loadScale = Number(process.env.CATALOGUE_TEST_LOAD_SCALE ?? 1);
const roots: string[] = [];
afterAll(async () => { await Promise.all(roots.map(root => rm(root, { recursive: true, force: true }))); });

/** A one-photo CPU Prepare batch (no editor child) on synthetic pixels. */
async function batch() {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/catalogue-cleanup-'));
  roots.push(root);
  const assets = join(root, 'assets');
  await mkdir(assets);
  const width = 240, height = 200, pixels = new Uint8Array(width * height * 4).fill(245);
  for (let y = 50; y < 160; y++) for (let x = 60; x < 190; x++) pixels.set([30, 80, 150, 255], (y * width + x) * 4);
  for (let p = 3; p < pixels.length; p += 4) pixels[p] = 255;
  await writeFile(join(assets, 'box.png'), encodeRgba8Png({ width, height, data: pixels }));
  await writeFile(join(root, 'listings.json'), JSON.stringify({ listings: [{ id: 'box', title: 'Box', images: [{ path: 'box.png' }] }] }));
  await writeFile(join(root, 'spec.json'), JSON.stringify({
    version: 1, background: '#ffffff', format: 'png', quality: 95, shadow: 'none', filename: '{sku}-{n}-{size}.{ext}',
    sizes: [{ name: 'hero', width: 240, height: 240 }], framing: { rule: 'centre', margin: 0.04 }, blockingQc: [],
    stages: { separation: 'marketplace-cpu', tone: 'none' }, mark: null,
  }));
  return root;
}

/** Runs the real Prepare CLI; `config` swaps modules through a vite alias. */
async function prepare(root: string, config?: string) {
  const args = ['node_modules/vite-node/vite-node.mjs', ...(config ? ['--config', config] : []), 'scripts/catalogue/cli.ts',
    '--listings', join(root, 'listings.json'), '--assets', join(root, 'assets'), '--spec', join(root, 'spec.json'),
    '--out', join(root, 'out'), '--local-only', '--on-error', 'report-and-continue'];
  return promisify(execFile)(process.execPath, args, { timeout: 120_000 * loadScale, maxBuffer: 4 * 1024 ** 2 })
    .then(result => ({ ...result, code: 0 as number | null }), (error: { code: number | null; stdout: string; stderr: string }) => error);
}

const locks = async (root: string) => readdir(join(root, 'out', '.batch-locks'));

it.concurrent('names a cleanup close that never settles, exits nonzero and still releases the batch lock', async () => {
  const root = await batch();
  // The guard's close() waits on a promise nothing resolves, as the hung release did: without a deadline the loop
  // drains, Node exits 0 mid-cleanup and the lock stays behind.
  const stub = join(root, 'prepareMarkGuard.stub.ts'), real = resolve('scripts/catalogue/prepareMarkGuard.ts');
  await writeFile(stub, `
import { createPrepareMarkGuard as createReal } from ${JSON.stringify(real)};
export * from ${JSON.stringify(real)};
export function createPrepareMarkGuard(...args: Parameters<typeof createReal>) {
  const guard = createReal(...args);
  return { ...guard, close: () => { console.log('stub: mark guard close entered'); return new Promise<void>(() => {}); } };
}
`);
  const config = join(root, 'vite.config.mjs');
  await writeFile(config, `export default { root: ${JSON.stringify(process.cwd())}, resolve: { alias: [
  { find: /^\\.\\/prepareMarkGuard$/, replacement: ${JSON.stringify(stub)} },
  { find: '@', replacement: ${JSON.stringify(resolve('src'))} }] } };\n`);
  const result = await prepare(root, config);
  expect(result.stdout).toContain('stub: mark guard close entered');
  expect(result.stdout).toContain('Catalogue cleanup: mark guard close did not settle within 20 s.');
  expect(result.code, result.stderr).toBe(2);
  expect(result.stderr).toContain('Catalogue preparation refused: Catalogue cleanup failed');
  expect(await locks(root)).toEqual([]);
}, 180_000);

it.concurrent('a normal run closes without a deadline message and releases the lock', async () => {
  const root = await batch();
  const started = performance.now();
  const result = await prepare(root);
  expect(result.code, result.stderr).toBe(0);
  expect(result.stdout).not.toContain('did not settle');
  expect(await locks(root)).toEqual([]);
  // No deadline timer outlives its stage: a leaked 20 s timer would hold the exit past this.
  expect(performance.now() - started).toBeLessThan(18_000 * loadScale);
}, 180_000);
