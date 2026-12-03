import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSource } from '../graphicsPack/decode';
import { hash } from './identity';
import { redecode } from '../marketplaceBatch/exportImage';
import type { Manifest } from './report';

const execute = promisify(execFile), fixtures = resolve('scripts/catalogue/fixtures');
const read = async (root: string): Promise<Manifest> => JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as Manifest;
async function cli(root: string, args: string[] = [], spec = join(fixtures, 'shop-presentation.json'), listings = join(fixtures, 'listings.json'), assets = fixtures, timeout = 55_000) {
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
}, 260_000);

it.each(['marketplace-cpu', 'editor'])('publishes a proportional mark receipt for every %s size and holds the two minimum-size conflicts', async separation => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-relative-mark-'));
  try {
    const assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    const out = join(base, 'out'), unmarkedOut = join(base, 'unmarked');
    await mkdir(assets);
    const width = 251, height = 221, data = new Uint8Array(width * height * 4);
    for (let y = 37; y < 185; y++) for (let x = 99; x < 151; x++) data.set([25, 55, 90, 255], (y * width + x) * 4);
    await writeFile(join(assets, 'product.png'), encodeRgba8Png({ width, height, data }));
    for (let y = 15; y < 205; y++) for (let x = 28; x < 222; x++) data.set([25, 55, 90, 255], (y * width + x) * 4);
    await writeFile(join(assets, 'adjacent.png'), encodeRgba8Png({ width, height, data }));
    const logo = await readFile(join(fixtures, 'shop-mark.png'));
    await writeFile(join(base, 'shop-mark.png'), logo);
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'product', title: 'Product', images: [
      { path: 'product.png' }, { path: 'adjacent.png' },
    ] }] }));
    const spec = {
      version: 1, background: '#ffffff', format: 'png', quality: 95, filename: '{sku}-{size}.{ext}',
      sizes: [{ name: 'hero', width, height }, { name: 'thumb', width: 125, height: 111 }, { name: 'mini', width: 31, height: 39 }],
      framing: { rule: 'centre', margin: 0.04 }, mark: { file: 'shop-mark.png', anchor: 'bottom-right', opacity: 75,
        mode: 'relative', widthFraction: 0.2, insetFraction: 0.04, minHeightPx: 10 },
      blockingQc: [], stages: { separation, tone: 'none' },
    };
    await writeFile(specFile, JSON.stringify(spec));
    await cli(out, [], specFile, listings, assets);
    await writeFile(specFile, JSON.stringify({ ...spec, mark: null }));
    await cli(unmarkedOut, [], specFile, listings, assets);
    const [row, adjacent] = (await read(out)).rows;
    const [unmarked, unmarkedAdjacent] = (await read(unmarkedOut)).rows;
    expect(row).toMatchObject({ status: 'held', approvedForRelease: false });
    expect(row!.outputs.map(output => output.size)).toEqual(['hero', 'thumb', 'mini']);
    const markReviews = row!.exceptions.filter(entry => entry.stage === 'mark');
    expect(markReviews.map(entry => entry.reason)).toEqual(['minimum-height-applied', 'placement-out-of-bounds']);
    expect(adjacent!.exceptions.filter(entry => entry.stage === 'mark').map(entry => entry.reason))
      .toEqual(['mark-clearance', 'mark-clearance', 'placement-out-of-bounds']);
    expect(adjacent!.outputs.map(output => output.sha256)).toEqual(unmarkedAdjacent!.outputs.map(output => output.sha256));
    const boxes = [{ x: 198, y: 199, width: 44, height: 13 }, { x: 86, y: 97, width: 35, height: 10 }, null] as const;
    for (const [index, output] of row!.outputs.entries()) {
      const placement = boxes[index]!;
      const source = unmarked!.outputs.find(item => item.size === output.size)!;
      expect(output.evidence).toMatchObject({
        markPolicy: { mode: 'relative', artworkSha256: hash(logo), minHeightPx: 10, widthFraction: 0.2, insetFraction: 0.04,
          placement, applied: placement !== null, reviewReason: markReviews[index - 1]?.reason ?? null },
        ...(placement ? { mark: { mark: { placement, visibleChangedPixels: expect.any(Number) } } } : {}),
      });
      if (!placement) {
        expect(output.sha256).toBe(source.sha256);
        continue;
      }
      const before = await decodeSource(await readFile(join(unmarkedOut, source.path)));
      const after = await decodeSource(await readFile(join(out, output.path)));
      let stampedPixels = 0, exteriorWrites = 0, productWrites = 0;
      for (let y = 0; y < before.height; y++) for (let x = 0; x < before.width; x++) {
        const p = (y * before.width + x) * 4;
        if (after.data.subarray(p, p + 4).every((channel, i) => channel === before.data[p + i])) continue;
        stampedPixels++;
        if (x < placement.x || x >= placement.x + placement.width || y < placement.y || y >= placement.y + placement.height) exteriorWrites++;
        if (before.data[p]! < 100 && before.data[p + 1]! < 100) productWrites++;
      }
      expect(stampedPixels).toBeGreaterThan(0);
      expect([exteriorWrites, productWrites]).toEqual([0, 0]);
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 120_000);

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
}, 120_000);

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
}, 120_000);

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
}, 120_000);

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
}, 120_000);

// The round trip runs separate time-limited CLI processes for each prepare and retry.
it('conducts six survey listings through actual shipped stages, with corruption, deterministic bytes and resumable selective retries', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-process-')), first = join(base, 'first'), second = join(base, 'second');
  const dry = await cli(join(base, 'dry'), ['--dry-run']);
  expect(dry.stdout).toContain('Dry run');
  expect(dry.stdout).toContain('"action":"prepare"');
  expect(dry.stdout).toContain('"filenames":[');
  expect(dry.stdout).toContain('"width": 256');
  expect(await readdir(base)).not.toContain('dry');
  const initial = await cli(first), repeat = await cli(second);
  expect(initial.stderr).toBe(''); expect(repeat.stderr).toBe('');
  const a = await read(first), b = await read(second);
  expect(new Set(a.rows.map(row => row.listingId)).size).toBe(6);
  expect(a.rows).toHaveLength(8);
  expect(a.listingSnapshots[a.rows[0]!.listingSnapshotSha256]?.attributes).toBeTruthy();
  expect(a.rows.filter(row => row.outputs.length)).toHaveLength(7);
  expect(a.rows.find(row => row.listingId === 'SKU-002')).toMatchObject({
    status: 'held',
    exceptions: expect.arrayContaining([
      expect.objectContaining({ stage: 'qc', blocking: true, reason: 'segmentation:fail', evidence: expect.anything() }),
      expect.objectContaining({ stage: 'qc', reason: 'debris:fail', evidence: expect.anything() }),
    ]),
  });
  const corrupt = a.rows.find(row => row.sourceImage.endsWith('SKU-020__03.png'))!;
  expect(corrupt.status).toBe('error');
  expect(corrupt.exceptions).toEqual(expect.arrayContaining([
    expect.objectContaining({ stage: 'qc', reason: 'source-mark-check-unavailable', blocking: true, evidence: expect.anything() }),
    expect.objectContaining({ stage: 'marketplace', blocking: true, evidence: expect.anything() }),
  ]));
  const details = JSON.parse(await readFile(join(first, 'summary.json'), 'utf8')) as { errors: number; rows: { imageId: string; elapsedMs: number; reasons: unknown[]; nextStep: string }[] };
  expect(details.errors).toBe(1);
  expect(details.rows).toHaveLength(a.rows.length);
  expect(details.rows.every(row => row.elapsedMs > 0)).toBe(true);
  expect(details.rows.find(row => row.imageId === corrupt.imageId)).toMatchObject({ reasons: expect.any(Array), nextStep: expect.stringContaining('--resume') });
  const plannedResume = await cli(first, ['--resume', '--dry-run']);
  expect(plannedResume.stdout.match(/"action":"reuse"/gu)).toHaveLength(7);
  expect(plannedResume.stdout.match(/"action":"retry"/gu)).toHaveLength(1);
  expect((await read(first)).rows).toEqual(a.rows);
  expect(a.rows.filter(row => row.listingId === 'SKU-005').map(row => row.imageOrder)).toEqual([1, 2]);
  for (const row of a.rows) {
    expect(row.approvedForRelease).toBe(false);
    expect(row.url).toMatch(/^https:\/\/example.invalid/u);
    const other = b.rows.find(item => item.imageId === row.imageId)!;
    expect(row.sourceSha256).toBe(other.sourceSha256);
    expect(row.outputs.map(output => output.sha256)).toEqual(other.outputs.map(output => output.sha256));
    for (const output of row.outputs) {
      const bytes = await readFile(join(first, output.path));
      expect(hash(bytes)).toBe(output.sha256);
      expect(bytes.equals(await readFile(join(second, other.outputs.find(item => item.size === output.size)!.path)))).toBe(true);
    }
  }
  const exceptions = JSON.parse(await readFile(join(first, 'exceptions.json'), 'utf8')) as { rows: { stage: string }[] };
  expect(exceptions.rows.some(row => row.stage === 'marketplace')).toBe(true);
  const before = JSON.stringify(a.rows);
  const resumed = await cli(first, ['--resume']);
  expect(resumed.stdout).toContain(`SKU-020 image ${corrupt.imageOrder}: error`);
  const resumedRows = (await read(first)).rows;
  expect(JSON.stringify(resumedRows.filter(row => row.imageId !== corrupt.imageId))).toBe(JSON.stringify(a.rows.filter(row => row.imageId !== corrupt.imageId)));
  expect(resumedRows.find(row => row.imageId === corrupt.imageId)!.evidenceDirectory).toContain('attempt-000002');
  expect(JSON.stringify(a.rows)).toBe(before);
  const forced = await cli(first, ['--only', 'SKU-005']);
  expect(forced.stdout).toContain('SKU-005 image 2:');
  const retried = await read(first);
  expect(retried.rows.find(row => row.listingId === 'SKU-005')!.evidenceDirectory).toContain('attempt-000002');
  expect(retried.rows.find(row => row.listingId === 'SKU-003')).toEqual(a.rows.find(row => row.listingId === 'SKU-003'));
  const damage = retried.rows.find(row => row.listingId === 'SKU-005')!.outputs[0]!;
  await writeFile(join(first, damage.path), Buffer.from('damaged evidence'));
  await cli(first, ['--resume']);
  expect(await readFile(join(first, damage.path), 'utf8')).toBe('damaged evidence');
  const repaired = (await read(first)).rows.find(row => row.listingId === 'SKU-005')!.outputs[0]!;
  expect(repaired.path).not.toBe(damage.path);
  expect(hash(await readFile(join(first, repaired.path)))).toBe(damage.sha256);
  expect(await readFile(join(first, 'summary.md'), 'utf8')).toContain('title/picture mismatch');
  const unavailable = join(base, 'unavailable.json');
  const spec = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(unavailable, JSON.stringify({ ...spec, mark: null, stages: { separation: 'missing', tone: 'none' } }));
  await expect(cli(join(base, 'unavailable'), [], unavailable)).rejects.toMatchObject({ code: 2 });
  expect(await readdir(base)).not.toContain('unavailable');
  const brokenJson = join(base, 'broken.json');
  await writeFile(brokenJson, '{');
  await expect(cli(join(base, 'broken'), [], brokenJson)).rejects.toMatchObject({ code: 2, stderr: expect.stringContaining('Fix this file and rerun') });
}, 180_000);

it('resumes its own retained large listing metadata without duplicating it per image', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-metadata-')), out = join(base, 'out'), listings = join(base, 'listings.json'), specFile = join(base, 'spec.json');
  const spec = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(specFile, JSON.stringify({ ...spec, mark: null }));
  await writeFile(listings, JSON.stringify({ listings: [{ id: 'large', title: 'Large metadata', facts: 'x'.repeat(1024 ** 2), images: Array.from({ length: 40 }, (_, i) => ({ path: `missing-${i}.png` })) }] }));
  await cli(out, [], specFile, listings);
  const bytes = await readFile(join(out, 'manifest.json'));
  expect(bytes.length).toBeLessThan(4 * 1024 ** 2);
  expect((await read(out)).rows).toHaveLength(40);
  await cli(out, ['--resume'], specFile, listings);
  expect((await read(out)).rows.every(row => row.exceptions[0]?.stage === 'source')).toBe(true);
}, 60_000);

it('runs headless editor separation, set-level tone: match and post-JPEG qualification unattended', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-editor-')), out = join(base, 'out'), specFile = join(base, 'spec.json');
  const spec = JSON.parse(await readFile(join(fixtures, 'shop-presentation.json'), 'utf8')) as Record<string, unknown>;
  await writeFile(specFile, JSON.stringify({
    ...spec,
    format: 'jpeg',
    quality: 95,
    mark: null,
    shadow: 'keep',
    blockingQc: ['segmentation', 'drift'],
    stages: { separation: 'editor', tone: 'match' },
  }));
  const run = await cli(out, ['--only', 'SKU-003', 'SKU-005', 'SKU-006'], specFile);
  expect(run.stderr).toBe('');
  const manifest = await read(out);
  const sku5 = manifest.rows.find(row => row.listingId === 'SKU-005')!;
  const sku6 = manifest.rows.find(row => row.listingId === 'SKU-006')!;
  const sku3 = manifest.rows.find(row => row.listingId === 'SKU-003')!;
  expect(sku5.status).toBe('prepared');
  expect(sku5.approvedForRelease).toBe(true);
  expect(sku6.status).toBe('prepared');
  expect(sku6.approvedForRelease).toBe(true);
  expect(sku3.status).toBe('held');
  expect(sku3.approvedForRelease).toBe(false);
  const tonePlan = JSON.parse(await readFile(join(out, 'tone-plan.json'), 'utf8')) as {
    schema: string; groups: Record<string, { referenceCount: number }>; adjustments: Record<string, { exposureEv: number }>;
  };
  const readReferences = () => readFile(join(out, 'tone-references.json'), 'utf8').then(bytes => JSON.parse(bytes) as { rowCount: number; captureCount: number; comparablePeerCount: number });
  const beforeReferences = await readReferences();
  expect(tonePlan).toMatchObject({ schema: 'catalogue-tone-plan-v1', scope: 'product-groups' });
  expect(tonePlan.groups['sku:sku-005']?.referenceCount).toBe(2);
  expect(tonePlan.adjustments[sku6.imageId]?.exposureEv).toBe(0);

  const sourceListings = JSON.parse(await readFile(join(fixtures, 'listings.json'), 'utf8')) as { listings: { id: string; images: { path: string; id?: string }[] }[] };
  const sku = sourceListings.listings.find(row => row.id === 'SKU-005')!;
  const original = sku.images[1]!;
  sku.images.push(...Array.from({ length: 4 }, (_, index) => ({ ...original, id: `copy-${index}` })));
  const listingsFile = join(base, 'listings.json');
  await writeFile(listingsFile, JSON.stringify(sourceListings));
  await cli(out, ['--resume', '--only', 'SKU-003', 'SKU-005', 'SKU-006'], specFile, listingsFile);
  const repeated = JSON.parse(await readFile(join(out, 'tone-plan.json'), 'utf8')) as typeof tonePlan;
  expect(await readReferences()).toEqual({ ...beforeReferences, rowCount: beforeReferences.rowCount + 4 });
  expect(repeated.groups).toEqual(tonePlan.groups);
  const resumed = await read(out);
  const skuRows = resumed.rows.filter(row => row.listingId === 'SKU-005');
  expect(new Set(skuRows.map(row => row.imageId)).size).toBe(6);
  const beforeById = new Map(manifest.rows.map(row => [row.imageId, row]));
  for (const row of resumed.rows) {
    const before = beforeById.get(row.imageId);
    if (!before) continue;
    expect(repeated.adjustments[row.imageId]).toEqual(tonePlan.adjustments[row.imageId]);
    expect(row.outputs.map(output => output.sha256)).toEqual(before.outputs.map(output => output.sha256));
  }
}, 120_000);

it('applies the approved baseline only to matching listing roles and views and reports a clamped size', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-baseline-'));
  try {
    const out = join(base, 'out'), assets = join(base, 'assets'), spec = join(base, 'spec.json'), listings = join(base, 'listings.json');
    await mkdir(assets);
    const width = 240, height = 200, data = new Uint8Array(width * height * 4);
    for (let y = 70; y < 120; y++) for (let x = 20; x < 220; x++) data.set([80, 100, 120, 255], (y * width + x) * 4);
    await writeFile(join(assets, 'product.png'), encodeRgba8Png({ width, height, data }));
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'case', title: 'Case', images: [
      { id: 'front', path: 'product.png', role: 'product', view: 'front' },
      { id: 'floating', path: 'product.png', role: 'product', view: 'floating' },
      { id: 'detail', path: 'product.png', role: 'detail', view: 'front' },
    ] }] }));
    await writeFile(spec, JSON.stringify({ version: 1, background: '#ffffff', format: 'png', quality: 95,
      sizes: [{ name: 'shop', width: 240, height: 200 }], framing: { rule: 'centre', margin: 0.1,
        baseline: { fraction: 0.92, role: 'product', view: 'front' } },
      mark: null, filename: '{imageId}-{size}.{ext}', blockingQc: [], stages: { separation: 'editor', tone: 'none' },
    }));
    await cli(out, [], spec, listings, assets);
    const { rows } = await read(out);
    const front = rows.find(row => row.image.id === 'front')!;
    const floating = rows.find(row => row.image.id === 'floating')!;
    const detail = rows.find(row => row.image.id === 'detail')!;
    expect(front.outputs[0]?.evidence).toMatchObject({ baseline: { status: 'clamped', requested: 0.92, actual: 0.9, sourceContactY: 120 },
      qualification: { verdict: 'pass' } });
    expect(front.exceptions).toContainEqual(expect.objectContaining({ stage: 'framing', reason: 'baseline-clamped', blocking: false }));
    expect(floating.outputs[0]?.evidence).not.toHaveProperty('baseline');
    expect(detail.outputs[0]?.evidence).not.toHaveProperty('baseline');
    expect(floating.outputs[0]?.sha256).toBe(detail.outputs[0]?.sha256);
    expect(front.outputs[0]?.sha256).not.toBe(floating.outputs[0]?.sha256);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 55_000);

it.each([{ withBaseline: false }, { withBaseline: true }])('exports approved crop variants safely with baseline $withBaseline', async ({ withBaseline }) => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-approved-crop-'));
  try {
    const out = join(base, 'out'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json'), assets = join(base, 'assets');
    await mkdir(assets);
    const width = 251, height = 221, data = new Uint8Array(width * height * 4);
    for (let y = 62; y < 159; y++) {
      for (let x = 65; x < 166; x++) data.set([35, 65, 100, 255], (y * width + x) * 4);
    }
    const photo = encodeRgba8Png({ width, height, data });
    await writeFile(join(assets, 'front.png'), photo);
    data.set([200, 90, 55, 255], (85 * width + 103) * 4);
    await writeFile(join(assets, 'other.png'), encodeRgba8Png({ width, height, data }));
    const mark = new Uint8Array(43 * 46 * 4);
    for (let y = 0; y < 46; y++) {
      for (let x = 0; x < 43; x++) {
        const edge = Math.min(x, y, 42 - x, 45 - y);
        mark.set([175, 23, 38, edge === 0 ? 128 : edge < 3 ? 255 : 0], (y * 43 + x) * 4);
      }
    }
    await writeFile(join(assets, 'mark.png'), encodeRgba8Png({ width: 43, height: 46, data: mark }));
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'product', title: 'Product', images: [
      { path: 'front.png', role: 'product', view: 'front' },
      { path: 'other.png', role: 'product', view: 'front' },
    ] }] }));
    const spec = {
      version: 1, background: '#ffffff', format: 'png', quality: 95, shadow: 'none', filename: '{sku}-{n}-{size}.{ext}',
      sizes: [{ name: 'shop', width: 160, height: 160 }, { name: 'narrow', width: 92, height: 160 }, { name: 'portrait', width: 160, height: 180 }],
      framing: { rule: 'centre', margin: 0.08 },
      mark: { file: 'assets/mark.png', anchor: 'bottom-right', inset: 2, opacity: 100 },
      blockingQc: ['centre', 'fill'], stages: { separation: 'editor', tone: 'none' },
    };
    const approvedCropAnchors = { [hash(photo)]: { reference: 'shop', sourceX: 0.5, sourceY: 0.39, outputX: 0.43, outputY: 0.48, scale: 0.82, allowPadding: true } };
    const variants = {
      ...spec,
      sizes: [...spec.sizes, { name: 'mini', width: 48, height: 40 }, { name: 'wide', width: 320, height: 160 },
        ...(withBaseline ? [{ name: 'slim-mini', width: 40, height: 48 }] : [])],
      framing: { ...spec.framing, approvedCropAnchors,
        ...(withBaseline ? { baseline: { fraction: 0.9, role: 'product', view: 'front' } } : {}) },
    };
    await writeFile(specFile, JSON.stringify(variants));
    const run = await cli(out, [], specFile, listings, assets, 120_000);
    expect(run.stderr).toBe('');
    const [front, other] = (await read(out)).rows;
    expect(front).toMatchObject({ approvedForRelease: false, status: 'held' });
    const expectedSizes = variants.sizes.map(size => size.name);
    expect(front!.outputs.map(output => output.size)).toEqual(expectedSizes);
    const [shop, narrow, portrait, mini] = front!.outputs;
    expect(shop!.evidence).toMatchObject({ cropAnchor: { mode: 'linked', transform: { scale: 0.82 } }, mark: expect.anything(), qualification: { verdict: 'pass' } });
    expect(portrait!.evidence).toMatchObject({ cropAnchor: { mode: 'linked', transform: { scale: 0.82 * (180 / 160) } }, mark: expect.anything(), qualification: { verdict: 'pass' } });
    for (const output of [shop!, portrait!]) {
      expect(output.evidence).toMatchObject({
        mark: { mark: { status: 'delivered', visibleChangedPixels: 498 } },
        qualification: { checks: expect.arrayContaining([expect.objectContaining({
          check: 'mark', passed: true, value: 0, detail: expect.stringContaining('native=498,encoded=498'),
        })]) },
      });
    }
    const shopRaster = redecode({ format: 'png', bytes: await readFile(join(out, shop!.path)), encoder: { name: 'disk-reopen' } });
    const pixel = (x: number, y: number) => [...shopRaster.rgba.subarray((y * 160 + x) * 4, (y * 160 + x + 1) * 4)];
    expect(pixel(117, 114)).toEqual([175, 23, 38, 255]);
    expect(pixel(130, 130)).toEqual([255, 255, 255, 255]);
    expect(narrow!.evidence).toMatchObject({ cropAnchor: { mode: 'independent', reason: 'product-margins' } });
    expect(narrow!.evidence).not.toHaveProperty('mark');
    expect(mini!.evidence).toMatchObject({ cropAnchor: { mode: 'independent', reason: 'mark-clearance' } });
    expect(mini!.evidence).not.toHaveProperty('mark');
    expect(front!.exceptions).toContainEqual(expect.objectContaining({ reason: 'crop-anchor:product-margins', blocking: true,
      evidence: expect.objectContaining({ size: 'narrow' }) }));
    expect.soft(other!.outputs.map(output => output.size)).toEqual(expectedSizes);
    expect(other!.outputs.find(output => output.size === 'wide')?.evidence).toHaveProperty('mark');
    expect.soft(other!.outputs.find(output => output.size === 'narrow')?.evidence).not.toHaveProperty('mark');
    expect.soft(other!.outputs.find(output => output.size === 'mini')?.evidence).not.toHaveProperty('mark');
    expect(other!.outputs.every(output => !Object.hasOwn(output.evidence as object, 'cropAnchor'))).toBe(true);
    for (const row of [front!, other!]) {
      for (const output of row.outputs) expect(hash(await readFile(join(out, output.path)))).toBe(output.sha256);
      const clearance = (size: string) => row.exceptions.filter(error => (error.evidence as { size?: string } | null)?.size === size
        && (error.reason.endsWith('mark-clearance') || error.reason === 'baseline-unavailable'));
      const markReason = row === front ? { stage: 'qc', reason: 'crop-anchor:mark-clearance' }
        : { stage: 'framing', reason: 'mark-clearance' };
      expect.soft(clearance('mini')).toEqual([expect.objectContaining({ ...markReason, blocking: true })]);
      expect.soft(clearance('narrow')).toEqual([expect.objectContaining({ ...markReason, blocking: true })]);
      if (withBaseline) {
        expect.soft(row.outputs.find(output => output.size === 'narrow')?.evidence).toMatchObject({
          baseline: { status: 'clamped', requested: 0.9, actual: expect.closeTo(0.675, 6), sourceContactY: 159 },
        });
        expect.soft(row.outputs.find(output => output.size === 'mini')?.evidence).toMatchObject({
          baseline: { status: 'clamped', requested: 0.9, actual: expect.closeTo(0.92, 6), sourceContactY: 159 },
        });
        const slim = row.outputs.find(output => output.size === 'slim-mini');
        expect.soft(slim).toMatchObject({ evidence: { baseline: { status: 'aligned', requested: 0.9, actual: expect.closeTo(0.9, 6), sourceContactY: 159 } } });
        expect.soft((slim?.evidence as { mark?: unknown } | undefined)?.mark).toBeUndefined();
        if (row === other) {
          expect.soft(clearance('shop')).toEqual([expect.objectContaining({ stage: 'framing', reason: 'baseline-unavailable', blocking: true })]);
          expect.soft(row.outputs.find(output => output.size === 'shop')?.evidence).not.toHaveProperty('mark');
        }
      }
    }
    if (withBaseline) return;

    const single = { ...spec, sizes: spec.sizes.slice(0, 1) };
    await writeFile(specFile, JSON.stringify(single));
    const legacy = join(base, 'legacy');
    await cli(legacy, [], specFile, listings, assets, 120_000);
    await writeFile(specFile, JSON.stringify({ ...single, framing: { ...single.framing, approvedCropAnchors } }));
    const singleApproved = join(base, 'single-approved');
    await cli(singleApproved, [], specFile, listings, assets, 120_000);
    const digests = async (path: string) => (await read(path)).rows.flatMap(row => row.outputs.map(output => output.sha256));
    expect(await digests(legacy)).toHaveLength(2);
    expect(await digests(singleApproved)).toEqual(await digests(legacy));
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 370_000);
