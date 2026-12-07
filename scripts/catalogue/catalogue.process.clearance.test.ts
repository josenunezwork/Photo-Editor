import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import { hash } from './identity';
import type { Manifest } from './report';

// CATALOGUE_TEST_LOAD_SCALE stretches every timeout when the machine is busy (default 1).
const loadScale = Number(process.env.CATALOGUE_TEST_LOAD_SCALE ?? 1);
const execute = promisify(execFile), fixtures = resolve('scripts/catalogue/fixtures');
const read = async (root: string): Promise<Manifest> => JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as Manifest;
async function cli(root: string, args: string[] = [], spec = join(fixtures, 'shop-presentation.json'), listings = join(fixtures, 'listings.json'), assets = fixtures, timeout = 55_000 * loadScale) {
  return execute(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts', '--listings', listings, '--assets', assets,
    '--spec', spec, '--out', root, '--local-only', '--on-error', 'report-and-continue', ...args], { timeout, maxBuffer: 2 * 1024 ** 2 });
}

function plantedProduct() {
  const width = 256, height = 256, data = new Uint8Array(width * height * 4);
  for (let y = 64; y < 192; y++) for (let x = 96; x < 160; x++) {
    data.set([25, 55, 90, 255], (y * width + x) * 4);
  }
  return encodeRgba8Png({ width, height, data });
}

function plantedMark(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    data.set([210, 40, 30, 255], (y * width + x) * 4);
  }
  return encodeRgba8Png({ width, height, data });
}

const relativeMarkSpec = {
  version: 1, background: '#ffffff', format: 'png', quality: 95, shadow: 'none', filename: '{sku}-{size}.{ext}',
  sizes: [{ name: 'square', width: 256, height: 256 }],
  framing: { rule: 'centre', margin: 0.25 },
  mark: { file: 'mark.png', anchor: 'bottom-right', opacity: 100, mode: 'relative',
    widthFraction: 0.1, insetFraction: 0.03, minHeightPx: 10 },
  blockingQc: [], stages: { separation: 'editor', tone: 'none' },
};

async function withPlantedCatalogue(
  mark: Uint8Array, check: (run: (name: string, spec: object) => Promise<{ root: string; row: Manifest['rows'][number]; stdout: string }>,
    sourceSha256: string) => Promise<void>,
) {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-mark-clearance-'));
  try {
    const assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    const product = plantedProduct();
    await mkdir(assets);
    await writeFile(join(assets, 'product.png'), product);
    await writeFile(join(base, 'mark.png'), mark);
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'product', title: 'Product', images: [
      { path: 'product.png', role: 'product', view: 'front' },
    ] }] }));
    await check(async (name, spec) => {
      const root = join(base, name);
      await writeFile(specFile, JSON.stringify(spec));
      const { stdout } = await cli(root, [], specFile, listings, assets, 120_000);
      return { root, row: (await read(root)).rows[0]!, stdout };
    }, hash(product));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}

it('stamps the centred fallback when only the linked crop fails proportional mark clearance', async () => {
  await withPlantedCatalogue(plantedMark(40, 20), async (run, sourceSha256) => {
    const spec = {
      ...relativeMarkSpec, sizes: [...relativeMarkSpec.sizes, { name: 'wide', width: 400, height: 256 }],
      framing: { rule: 'centre', margin: 0.02, approvedCropAnchors: {
        [sourceSha256]: { reference: 'square', sourceX: 0.5, sourceY: 0.5, outputX: 0.88, outputY: 0.72, scale: 1, allowPadding: true },
      } },
    };
    const { root, row } = await run('relative', spec);
    const wide = row.outputs.find(output => output.size === 'wide');
    expect(row).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(wide?.evidence).toMatchObject({
      cropAnchor: { mode: 'independent', reason: 'mark-clearance' },
      markPolicy: { applied: true, reviewReason: null },
      mark: { mark: { status: 'delivered' } },
      qualification: { checks: expect.arrayContaining([
        expect.objectContaining({ check: 'mark', passed: true, value: 0, detail: expect.stringContaining('mismatched=0') }),
      ]) },
    });
    expect(row.exceptions.filter(entry => entry.reason.endsWith('mark-clearance')
      && (entry.evidence as { size?: string }).size === 'wide')).toMatchObject([
      { stage: 'qc', reason: 'crop-anchor:mark-clearance', blocking: true },
    ]);
    const unmarked = await run('unmarked', { ...spec, framing: { rule: 'centre', margin: 0.02 }, mark: null });
    const before = await decodeSource(await readFile(join(unmarked.root, unmarked.row.outputs.find(output => output.size === 'wide')!.path)));
    const after = await decodeSource(await readFile(join(root, wide!.path)));
    let changed = 0, productWrites = 0;
    for (let i = 0; i < before.data.length; i += 4) {
      if (before.data.subarray(i, i + 4).every((channel, j) => channel === after.data[i + j])) continue;
      changed++;
      if (before.data.subarray(i, i + 3).some(channel => channel !== 255)) productWrites++;
    }
    expect(changed).toBeGreaterThan(0);
    expect(productWrites).toBe(0);
  });
}, 120_000 * loadScale);

it.each([false, true])('reports one clearance hold on an obstructed fallback with baseline %s', async withBaseline => {
  await withPlantedCatalogue(plantedMark(40, 20), async (run, sourceSha256) => {
    const { row } = await run('relative', {
      ...relativeMarkSpec, sizes: [...relativeMarkSpec.sizes, { name: 'narrow', width: 160, height: 256 }],
      framing: { rule: 'centre', margin: 0.02, approvedCropAnchors: {
        [sourceSha256]: { reference: 'square', sourceX: 0.5, sourceY: 0.5, outputX: 0.72, outputY: 0.72, scale: 1, allowPadding: true },
      }, ...(withBaseline ? { baseline: { fraction: 0.9, role: 'product', view: 'front' } } : {}) },
    });
    const narrow = row.outputs.find(output => output.size === 'narrow');
    expect(narrow?.evidence).toMatchObject({
      cropAnchor: { mode: 'independent', reason: 'mark-clearance' },
      markPolicy: { applied: false, reviewReason: 'mark-clearance' },
      ...(withBaseline ? { baseline: { status: 'unavailable', reason: 'mark-clearance' } } : {}),
    });
    expect(narrow?.evidence).not.toHaveProperty('mark');
    expect(row.exceptions.filter(entry => (entry.reason.endsWith('mark-clearance') || entry.reason === 'baseline-unavailable')
      && (entry.evidence as { size?: string }).size === 'narrow')).toMatchObject([
      withBaseline ? { stage: 'framing', reason: 'baseline-unavailable', blocking: true }
        : { stage: 'qc', reason: 'crop-anchor:mark-clearance', blocking: true },
    ]);
  });
}, 120_000 * loadScale);

it('holds a proportional mark when the product touches only its four-pixel clearance pad', async () => {
  await withPlantedCatalogue(plantedMark(40, 20), async run => {
    const { row } = await run('relative', { ...relativeMarkSpec, mark: { ...relativeMarkSpec.mark, insetFraction: 67 / 256 } });
    const unmarked = await run('unmarked', { ...relativeMarkSpec, mark: null });
    expect(row.outputs[0]?.evidence).toMatchObject({
      markPolicy: { placement: { x: 163, y: 176, width: 26, height: 13 }, applied: false, reviewReason: 'mark-clearance' },
    });
    expect(row.outputs[0]?.sha256).toBe(unmarked.row.outputs[0]?.sha256);
    expect(row.exceptions.filter(entry => entry.reason === 'mark-clearance')).toMatchObject([
      { stage: 'mark', reason: 'mark-clearance', blocking: true },
    ]);
  });
}, 120_000 * loadScale);

it.each(['editor', 'marketplace-cpu'])('renders a 1.06 MP proportional master admitted by %s preflight', async separation => {
  const mark = plantedMark(1250, 850);
  await withPlantedCatalogue(mark, async run => {
    const { row, stdout } = await run('relative', { ...relativeMarkSpec, stages: { separation, tone: 'none' } });
    expect(stdout).toContain('| mark | ready |');
    expect(row.outputs).toHaveLength(1);
    expect(row.outputs[0]?.evidence).toMatchObject({
      markPolicy: { artworkSha256: hash(mark), artwork: { width: 1250, height: 850 },
        placement: { width: 26, height: 18 }, applied: true, reviewReason: null },
    });
    expect(row.exceptions).toEqual([]);
  });
}, 120_000 * loadScale);
