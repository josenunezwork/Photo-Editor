import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { crc32, deflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { hash } from './identity';
import { redecode } from '../marketplaceBatch/exportImage';
import type { Manifest } from './report';

// CATALOGUE_TEST_LOAD_SCALE stretches every timeout when the machine is busy (default 1).
const loadScale = Number(process.env.CATALOGUE_TEST_LOAD_SCALE ?? 1);
const execute = promisify(execFile), fixtures = resolve('scripts/catalogue/fixtures');
const read = async (root: string): Promise<Manifest> => JSON.parse(await readFile(join(root, 'manifest.json'), 'utf8')) as Manifest;
async function cli(root: string, args: string[] = [], spec = join(fixtures, 'shop-presentation.json'), listings = join(fixtures, 'listings.json'), assets = fixtures, timeout = 55_000 * loadScale) {
  return execute(process.execPath, ['node_modules/vite-node/vite-node.mjs', 'scripts/catalogue/cli.ts', '--listings', listings, '--assets', assets,
    '--spec', spec, '--out', root, '--local-only', '--on-error', 'report-and-continue', ...args], { timeout, maxBuffer: 2 * 1024 ** 2 });
}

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
}, 120_000 * loadScale);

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
}, 55_000 * loadScale);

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
}, 370_000 * loadScale);

/** The PNG with an Exif chunk (a big-endian TIFF header, empty directory): the editor then opens it as a bitmap only. */
function withExif(png: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from('eXIf', 'latin1'), Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 0, 0, 0, 0, 0])]);
  const head = Buffer.alloc(4), tail = Buffer.alloc(4);
  head.writeUInt32BE(body.length - 4); tail.writeUInt32BE(crc32(body));
  return Buffer.concat([png.subarray(0, 33), head, body, tail, png.subarray(33)]);
}

it('never cuts or shows the colour hidden under the clear pixels of a transparent PNG, with or without an Exif chunk', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-hidden-colour-'));
  try {
    const out = join(base, 'out'), assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    await mkdir(assets);
    const width = 320, height = 260;
    // White with a dark block beside the product: read as the photo itself, the block was cut out and released.
    const hides = { black: () => [0, 0, 0], white: () => [255, 255, 255], colour: () => [20, 190, 60],
      block: (x: number, y: number) => x > 40 && x < 280 && y > 50 && y < 210 ? [150, 150, 145] : [255, 255, 255] };
    const images: { id: string; path: string }[] = [];
    for (const [name, hidden] of Object.entries(hides)) {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const alpha = Math.round(255 * Math.max(0, Math.min(1, Math.min(x - 70, 250 - x, y - 80, 180 - y) / 3)));
        data.set(alpha ? [60, 90 + (x >> 3), 150, alpha] : [...hidden(x, y), 0], (y * width + x) * 4);
      }
      const png = Buffer.from(encodeRgba8Png({ width, height, data }));
      for (const [kind, bytes] of [['plain', png], ['exif', withExif(png)]] as const) {
        await writeFile(join(assets, `${kind}-${name}.png`), bytes);
        images.push({ id: `${kind}-${name}`, path: `${kind}-${name}.png` });
      }
    }
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'case', title: 'Case', images }] }));
    await writeFile(specFile, JSON.stringify({ version: 1, background: '#ffffff', format: 'png', quality: 95, sizes: [{ name: 'shop', width: 300, height: 300 }],
      framing: { rule: 'centre', margin: 0.1 }, mark: null, filename: '{imageId}-{size}.{ext}', blockingQc: ['segmentation'], stages: { separation: 'editor', tone: 'none' } }));
    await cli(out, [], specFile, listings, assets);
    const { rows } = await read(out);
    expect(rows.map(row => row.status)).toEqual(images.map(() => 'prepared'));
    for (const kind of ['plain', 'exif']) {
      const digests = rows.filter(row => row.image.path?.startsWith(kind)).map(row => row.outputs[0]!.sha256);
      expect(digests).toHaveLength(4);
      expect(new Set(digests).size, kind).toBe(1);
    }
    const shown = redecode({ format: 'png', bytes: await readFile(join(out, rows.find(row => row.image.id === 'exif-block')!.outputs[0]!.path)), encoder: { name: 'disk-reopen' } });
    expect([...shown.rgba.subarray((60 * 300 + 35) * 4, (60 * 300 + 35) * 4 + 4)]).toEqual([255, 255, 255, 255]);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 55_000 * loadScale);

/** A 16-bit RGBA PNG of 8-bit pixels: the editor opens such a file as a bitmap only, with or without an Exif chunk. */
function png16(width: number, height: number, rgba: Uint8Array): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 16, 6, 0, 0, 0]), stride = width * 8 + 1, raw = Buffer.alloc(stride * height);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
  for (let i = 0; i < rgba.length; i++) raw.writeUInt16BE(rgba[i]! * 257, Math.floor(i / (width * 4)) * stride + 1 + (i % (width * 4)) * 2);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

it('shows white, never the hidden black, round and through a see-through tray, in 8 and 16 bits, with or without an Exif chunk', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-see-through-'));
  try {
    const out = join(base, 'out'), assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    await mkdir(assets);
    // A light tray with two handle holes and a half-clear window; every fully clear pixel hides black.
    const width = 600, height = 500, data = new Uint8Array(width * height * 4);
    const inside = (x: number, y: number, left: number, top: number, right: number, bottom: number) => x >= left && x < right && y >= top && y < bottom;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      if (!inside(x, y, 60, 110, 540, 390) || inside(x, y, 80, 210, 110, 290) || inside(x, y, 490, 210, 520, 290)) continue;
      data.set([170 + (x >> 4), 176, 184, inside(x, y, 200, 160, 400, 340) ? 115 : 255], (y * width + x) * 4);
    }
    const plain8 = Buffer.from(encodeRgba8Png({ width, height, data })), plain16 = png16(width, height, data);
    const files = { 'plain-8': plain8, 'exif-8': withExif(plain8), 'plain-16': plain16, 'exif-16': withExif(plain16) };
    for (const [id, bytes] of Object.entries(files)) await writeFile(join(assets, `${id}.png`), bytes);
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'case', title: 'Case', images: Object.keys(files).map(id => ({ id, path: `${id}.png` })) }] }));
    await writeFile(specFile, JSON.stringify({ version: 1, background: '#ffffff', format: 'png', quality: 95, sizes: [{ name: 'shop', width: 600, height: 600 }],
      framing: { rule: 'centre', margin: 0.1 }, mark: null, filename: '{imageId}-{size}.{ext}', blockingQc: ['segmentation'], stages: { separation: 'editor', tone: 'none' } }));
    await cli(out, [], specFile, listings, assets);
    const { rows } = await read(out);
    expect(rows.map(row => row.status)).toEqual(Object.keys(files).map(() => 'prepared'));
    for (const row of rows) {
      const shown = redecode({ format: 'png', bytes: await readFile(join(out, row.outputs[0]!.path)), encoder: { name: 'disk-reopen' } });
      // The tray keeps its size and is centred: x as in the photo, y 50 px lower.
      const at = (x: number, y: number) => [...shown.rgba.subarray((y * 600 + x) * 4, (y * 600 + x) * 4 + 3)];
      let darkest = 255;
      for (let p = 0; p < shown.rgba.length; p += 4) darkest = Math.min(darkest, Math.max(shown.rgba[p]!, shown.rgba[p + 1]!, shown.rgba[p + 2]!));
      expect.soft(darkest, `${row.image.id} darkest pixel`).toBeGreaterThan(160);
      expect.soft([at(95, 300), at(505, 300), at(300, 100)], `${row.image.id} holes and surround`).toEqual([[255, 255, 255], [255, 255, 255], [255, 255, 255]]);
      expect.soft(at(300, 300)[2], `${row.image.id} window lets white through`).toBeGreaterThan(at(150, 300)[2]! + 20);
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 55_000 * loadScale);

it('separates a photo with a stray clear pixel from its own backdrop, and holds one with rounded corners, clear bars or an erased patch, with or without an Exif chunk', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-nearly-opaque-'));
  try {
    const out = join(base, 'out'), assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    await mkdir(assets);
    const width = 640, height = 520, radius = 30;
    const outside = (x: number, y: number) => Math.hypot(Math.max(radius - x, 0, x - (width - 1 - radius)), Math.max(radius - y, 0, y - (height - 1 - radius))) > radius;
    const alphas = { faint: (x: number, y: number) => x || y ? 255 : 254, round: (x: number, y: number) => outside(x, y) ? 0 : 255,
      bars: (_x: number, y: number) => y < 30 || y >= height - 30 ? 0 : 255, patch: (x: number, y: number) => x >= 520 && x < 620 && y >= 430 && y < 500 ? 0 : 255 };
    const images: { id: string; path: string }[] = [];
    for (const [name, alphaAt] of Object.entries(alphas)) {
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const alpha = alphaAt(x, y), product = x >= 180 && x < 460 && y >= 140 && y < 380;
        data.set(!alpha ? [20, 190, 60, 0] : product ? [60, 90 + (x >> 4), 150, alpha] : [226, 226, 226, alpha], (y * width + x) * 4);
      }
      const png = Buffer.from(encodeRgba8Png({ width, height, data }));
      for (const [kind, bytes] of [['plain', png], ['exif', withExif(png)]] as const) {
        await writeFile(join(assets, `${kind}-${name}.png`), bytes);
        images.push({ id: `${kind}-${name}`, path: `${kind}-${name}.png` });
      }
    }
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'case', title: 'Case', images }] }));
    await writeFile(specFile, JSON.stringify({ version: 1, background: '#ffffff', format: 'png', quality: 95, sizes: [{ name: 'shop', width: 300, height: 300 }],
      framing: { rule: 'centre', margin: 0.1 }, mark: null, filename: '{imageId}-{size}.{ext}', blockingQc: ['segmentation'], stages: { separation: 'editor', tone: 'none' } }));
    await cli(out, [], specFile, listings, assets);
    const { rows } = await read(out);
    // A photo with rounded corners looks the same as a box trimmed to its edge, whose print alone would be cut out.
    // Beside clear bars or a patch the alpha keeps the whole backdrop.
    expect(rows.map(row => row.status)).toEqual(['prepared', 'prepared', 'held', 'held', 'held', 'held', 'held', 'held']);
    for (const row of rows.slice(0, 2)) {
      const shown = redecode({ format: 'png', bytes: await readFile(join(out, row.outputs[0]!.path)), encoder: { name: 'disk-reopen' } });
      // The 280x240 product fills the 240 px frame, 206 px high. Taken as the outline, the whole photo would: a small product on grey.
      const at = (x: number, y: number) => [...shown.rgba.subarray((y * 300 + x) * 4, (y * 300 + x) * 4 + 3)];
      expect(at(150, 40), row.image.id).toEqual([255, 255, 255]);
      expect(at(150, 58)[0], row.image.id).toBeLessThan(100);
      expect(at(40, 150)[0], row.image.id).toBeLessThan(100);
    }
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 55_000 * loadScale);

it('centres a product beside its long shadow, notes a real cut but not lit backdrop, and draws near-solid alpha as solid', async () => {
  const base = await mkdtemp(join(tmpdir(), 'catalogue-shadow-place-'));
  try {
    const out = join(base, 'out'), assets = join(base, 'assets'), specFile = join(base, 'spec.json'), listings = join(base, 'listings.json');
    await mkdir(assets);
    const size = 1200;
    const paints: Record<string, (x: number, y: number) => readonly number[]> = {
      shadow: (x, y) => x >= 300 && x < 540 && y >= 240 && y < 900 ? [150, 60, 40] : x >= 540 && x < 810 && y >= 828 && y < 894 ? [200, 200, 200] : [250, 250, 250],
      light: (x, y) => {
        if (x >= 338 && x < 1050 && y >= 338 && y < 900) return [96, 44, 30];
        const light = x < 338 ? Math.max(0, Math.min(1, (y - 188) / 300, (1088 - y) / 300)) : 0;
        return [240 - Math.round(4 * light), 238 - Math.round(38 * light), 234 - Math.round(94 * light)];
      },
      cut: (x, y) => x < 1050 && y >= 338 && y < 900 ? [96, 44, 30] : [240, 238, 234],
      noise: (x, y) => x >= 300 && x < 900 && y >= 300 && y < 900 ? [4, 4, 4, 251 + (x + y) % 5] : [0, 0, 0, 0],
    };
    for (const [name, paint] of Object.entries(paints)) {
      const data = new Uint8Array(size * size * 4);
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const [r, g, b, alpha = 255] = paint(x, y);
        data.set([r!, g!, b!, alpha], (y * size + x) * 4);
      }
      await writeFile(join(assets, `${name}.png`), encodeRgba8Png({ width: size, height: size, data }));
    }
    await writeFile(listings, JSON.stringify({ listings: [{ id: 'case', title: 'Case', images: Object.keys(paints).map(id => ({ id, path: `${id}.png` })) }] }));
    await writeFile(specFile, JSON.stringify({ version: 1, background: '#ffffff', format: 'png', quality: 95, sizes: [{ name: 'shop', width: 500, height: 500 }], shadow: 'keep',
      framing: { rule: 'centre', margin: 0.1 }, mark: null, filename: '{imageId}-{size}.{ext}', blockingQc: ['segmentation'], stages: { separation: 'editor', tone: 'none' } }));
    await cli(out, [], specFile, listings, assets);
    const { rows } = await read(out);
    const row = (id: string) => rows.find(entry => entry.image.id === id)!, cutNote = (id: string) => /product-touches-photo-edge\(left/u.test(JSON.stringify(row(id)));
    expect([cutNote('cut'), cutNote('light')]).toEqual([true, false]);
    const picture = async (id: string) => redecode({ format: 'png', bytes: await readFile(join(out, row(id).outputs[0]!.path)), encoder: { name: 'disk-reopen' } }).rgba;
    const solid = await picture('noise'), rgba = await picture('shadow');
    let lightest = 0;
    for (let y = 100; y < 400; y++) for (let x = 100; x < 400; x++) lightest = Math.max(lightest, solid[(y * 500 + x) * 4]!);
    expect(lightest).toBeLessThan(8);
    let left = 500, right = 0, shaded = 0;
    for (let i = 0; i < 500 * 500; i++) {
      if (rgba[i * 4]! - rgba[i * 4 + 2]! > 60) { left = Math.min(left, i % 500); right = Math.max(right, i % 500); } else if (rgba[i * 4]! < 235) shaded++;
    }
    expect(Math.abs((left + right + 1) / 2 - 250)).toBeLessThan(3);
    expect(shaded).toBeGreaterThan(500);
  } finally {
    await rm(base, { recursive: true, force: true });
  }
}, 55_000 * loadScale);
