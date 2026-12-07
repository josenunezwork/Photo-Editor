import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import type { Manifest } from './report';

// CATALOGUE_TEST_LOAD_SCALE stretches every timeout when the machine is busy (default 1).
const loadScale = Number(process.env.CATALOGUE_TEST_LOAD_SCALE ?? 1);
const execute = promisify(execFile), fixtures = resolve('scripts/catalogue/fixtures');
const read = async (root: string): Promise<Manifest> => JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as Manifest;
async function cli(root: string, args: string[] = [], spec = join(fixtures, 'shop-presentation.json'), listings = join(fixtures, 'listings.json'), assets = fixtures, timeout = 55_000 * loadScale) {
  return execute(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts', '--listings', listings, '--assets', assets,
    '--spec', spec, '--out', root, '--local-only', '--on-error', 'report-and-continue', ...args], { timeout, maxBuffer: 2 * 1024 ** 2 });
}

it.each([
  { separation: 'editor', relativeMark: true }, { separation: 'marketplace-cpu', relativeMark: true },
  { separation: 'editor', relativeMark: false },
])('clears transparent artwork padding through $separation with relative mark $relativeMark', async ({ separation, relativeMark }) => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-artwork-alpha-'));
  try {
    const assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    await mkdir(assets);
    const width = 401, height = 403;
    const product = new Uint8Array(width * height * 4);
    for (let y = 24; y < 381; y++) for (let x = 30; x < 371; x++) {
      if (x < 97 && y < 83) continue;
      product.set([25, 55, 90, 255], (y * width + x) * 4);
    }
    await writeFile(join(assets, 'padded.png'), encodeRgba8Png({ width, height, data: product }));
    for (let y = 24; y < 83; y++) for (let x = 30; x < 97; x++) {
      product.set([25, 55, 90, 255], (y * width + x) * 4);
    }
    await writeFile(join(assets, 'solid.png'), encodeRgba8Png({ width, height, data: product }));
    const artwork = new Uint8Array(100 * 100 * 4);
    for (let y = 0; y < 40; y++) for (let x = 0; x < 60; x++) {
      artwork.set([25, 55, 90, 255], (y * 100 + x) * 4);
    }
    await writeFile(join(base, 'mark.png'), encodeRgba8Png({ width: 100, height: 100, data: artwork }));
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'product', title: 'Product', images: [
      { path: 'padded.png' }, { path: 'solid.png' },
    ] }] }));
    const spec = {
      version: 1, background: '#ffffff', format: 'png', quality: 95, shadow: 'none', filename: '{sku}-{n}-{size}.{ext}',
      sizes: [{ name: 'hero', width, height }, ...(!relativeMark ? [{ name: 'square', width, height: width }] : [])],
      framing: { rule: 'centre', margin: 0.04, ...(!relativeMark ? { approvedCropAnchors: { ['a'.repeat(64)]: {
        reference: 'hero', sourceX: 0.5, sourceY: 0.5, outputX: 0.5, outputY: 0.5, scale: 1, allowPadding: true,
      } } } : {}) },
      blockingQc: [],
      stages: { separation, tone: 'none' },
    };
    const marked = join(base, 'marked'), plain = join(base, 'plain');
    const mark = { file: 'mark.png', anchor: 'top-left', opacity: 100, ...(relativeMark
      ? { mode: 'relative', widthFraction: 0.25, insetFraction: 0.02, minHeightPx: 1 } : { inset: 8 }) };
    await writeFile(specFile, JSON.stringify({ ...spec, mark }));
    await cli(marked, [], specFile, listings, assets, 120_000);
    const [accepted, held] = (await read(marked)).rows;
    const placement = { x: 8, y: 8, width: 100, height: 100 };
    expect(accepted!.outputs[0]?.evidence).toMatchObject({ mark: { mark: { placement } }, ...(relativeMark
      ? { markPolicy: { placement, applied: true, reviewReason: null } } : {}) });
    expect(held!.outputs[0]?.evidence).not.toHaveProperty('mark');
    expect(held!.exceptions).toContainEqual(expect.objectContaining({ blocking: true, reason: 'mark-clearance',
      evidence: expect.objectContaining({ size: 'hero' }) }));
    await writeFile(specFile, JSON.stringify({ ...spec, mark: null }));
    await cli(plain, [], specFile, listings, assets, 120_000);
    const [before, heldBefore] = (await read(plain)).rows;
    expect(held!.outputs[0]?.sha256).toBe(heldBefore!.outputs[0]?.sha256);
    const original = await decodeSource(await readFile(join(plain, before!.outputs[0]!.path)));
    const stamped = await decodeSource(await readFile(join(marked, accepted!.outputs[0]!.path)));
    let inkPixels = 0, protectedPaddingPixels = 0, unexpectedPixels = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const changed = [0, 1, 2, 3].some(c => original.data[p + c] !== stamped.data[p + c]);
      const ink = x >= 8 && x < 68 && y >= 8 && y < 48;
      if (changed !== ink) unexpectedPixels++;
      if (changed) inkPixels++;
      if (!ink && x >= 8 && x < 108 && y >= 8 && y < 108 && original.data[p]! < 200) protectedPaddingPixels++;
    }
    expect(inkPixels).toBe(2400);
    expect(unexpectedPixels).toBe(0);
    expect(protectedPaddingPixels).toBeGreaterThan(0);
    console.log(`${separation} ${relativeMark ? 'relative' : 'fixed'}: padded and solid product controls, ${inkPixels} ink writes, ${protectedPaddingPixels} protected padding pixels unchanged.`);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 260_000 * loadScale);

