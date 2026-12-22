import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import { syncArchiveToSnapshot } from '@/lib/library/syncArchive';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { parseDeepLayerFields } from './deepRasterArchive';
import { createGimpshopArchive, parseGimpshopProject, readProjectDeepRasterAsset } from './gimpshop';

const W = 8;
const H = 4;

function deepDoc() {
  const layer = createRasterLayer({ id: 'deep', name: 'Deep', width: W, height: H });
  return createDocument({ id: 'doc-deep', name: 'Deep', width: W, height: H, layers: [layer], activeLayerId: layer.id });
}

function halfRamp(): Uint16Array {
  const data = new Uint16Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    data[i * 4] = 0x3000 + i * 17;
    data[i * 4 + 1] = 0x3400;
    data[i * 4 + 2] = 0x3800;
    data[i * 4 + 3] = 0x3c00;
  }
  return data;
}

const rgba8 = () => ({ width: W, height: H, data: new Uint8Array(W * H * 4).fill(200) });
const file = (bytes: Uint8Array, name = 'deep.gimpshop') => new File([bytes as Uint8Array<ArrayBuffer>], name);

type LooseManifest = { version: number; layers: Array<Record<string, unknown>> };

function rewriteManifest(archive: Uint8Array, change: (manifest: LooseManifest, entries: Record<string, Uint8Array>) => void): Uint8Array {
  const entries = unzipSync(archive);
  const manifest = JSON.parse(strFromU8(entries['manifest.json']!)) as LooseManifest;
  change(manifest, entries);
  return zipSync({ ...entries, 'manifest.json': strToU8(JSON.stringify(manifest)) });
}

async function deepArchive(withComposite = false): Promise<Uint8Array> {
  return createGimpshopArchive({
    document: deepDoc(),
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: rgba8,
    readLayerDeepPixels: () => ({ format: 'rgba16f-half', width: W, height: H, data: halfRamp() }),
    readMaskPixels: () => null,
    ...(withComposite ? { compositePixels: rgba8() } : {}),
  });
}

describe('V8 deep raster layers always carry an 8-bit fallback (review F2)', () => {
  it('refuses to write a deep-only raster layer that has no 8-bit pixels', async () => {
    await expect(createGimpshopArchive({
      document: deepDoc(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => null,
      readLayerDeepPixels: () => ({ format: 'rgba16f-half', width: W, height: H, data: halfRamp() }),
      readMaskPixels: () => null,
    })).rejects.toThrow(/Unable to read pixels for layer "Deep"/);
  });

  it('refuses to open a V8 deep layer whose 8-bit raster asset is missing, instead of opening it blank', async () => {
    const deepOnly = rewriteManifest(await deepArchive(), (manifest, entries) => {
      manifest.layers[0]!.rasterAsset = null;
      delete entries['layers/deep.png'];
    });
    await expect(parseGimpshopProject(file(deepOnly))).rejects.toThrow(/deep raster/i);
    await expect(syncArchiveToSnapshot(rewriteManifest(await deepArchive(true), (manifest, entries) => {
      manifest.layers[0]!.rasterAsset = null;
      delete entries['layers/deep.png'];
    }))).rejects.toThrow(/deep raster/i);
  });

  it('a written V8 deep layer reopens through the 8-bit readers with pixels, and keeps its deep asset', async () => {
    const archive = await deepArchive(true);
    const parsed = await parseGimpshopProject(file(archive));
    expect(parsed.manifest.version).toBe(8);
    expect(parsed.manifest.layers[0]?.rasterAsset).toBe('layers/deep.png');
    expect(readProjectDeepRasterAsset(parsed, parsed.manifest.layers[0]!.deepRasterAsset!).data).toEqual(halfRamp());
    const snapshot = await syncArchiveToSnapshot(archive);
    expect(snapshot.layerPixels.has('deep')).toBe(true);
    expect(snapshot.layerPixels.get('deep')!.data[0]).toBe(200);
  });
});

describe('deep raster declarations are validated strictly (review F4)', () => {
  it('parseDeepLayerFields refuses an empty, null or non-string asset and a missing format once either field is present', () => {
    expect(parseDeepLayerFields('raster', undefined, undefined)).toEqual({});
    expect(() => parseDeepLayerFields('raster', '', undefined)).toThrow(/invalid deep raster declaration/i);
    expect(() => parseDeepLayerFields('raster', 42, undefined)).toThrow(/invalid deep raster declaration/i);
    expect(() => parseDeepLayerFields('raster', null, null)).toThrow(/invalid deep raster declaration/i);
    expect(() => parseDeepLayerFields('raster', 'layers/x.deep.bin', undefined)).toThrow(/invalid deep raster declaration/i);
    expect(() => parseDeepLayerFields('raster', undefined, 'rgba16f-half')).toThrow(/invalid deep raster declaration/i);
    expect(() => parseDeepLayerFields('text', 'layers/x.deep.bin', 'rgba16f-half')).toThrow(/invalid deep raster declaration/i);
    expect(parseDeepLayerFields('raster', 'layers/x.deep.bin', 'rgba16f-half'))
      .toEqual({ deepRasterAsset: 'layers/x.deep.bin', deepRasterFormat: 'rgba16f-half' });
  });

  it('refuses a V8 manifest whose layer declares deepRasterAsset "" with no format', async () => {
    const corrupt = rewriteManifest(await deepArchive(), (manifest, entries) => {
      manifest.layers[0]!.rasterAsset = null;
      manifest.layers[0]!.deepRasterAsset = '';
      delete manifest.layers[0]!.deepRasterFormat;
      delete entries['layers/deep.png'];
    });
    await expect(parseGimpshopProject(file(corrupt))).rejects.toThrow(/invalid deep raster declaration/i);
  });

  it('refuses deep raster fields in a manifest older than V8', async () => {
    const older = rewriteManifest(await deepArchive(), (manifest) => { manifest.version = 2; });
    await expect(parseGimpshopProject(file(older))).rejects.toThrow(/deep raster/i);
  });
});

describe('a damaged or hostile 16-bit entry is refused before its values are used', () => {
  const asset = 'layers/deep.deep.bin';
  const header = (change: (view: DataView) => void) => (_manifest: LooseManifest, entries: Record<string, Uint8Array>) => {
    const bytes = entries[asset]!.slice();
    change(new DataView(bytes.buffer));
    entries[asset] = bytes;
  };
  it.each<[string, (manifest: LooseManifest, entries: Record<string, Uint8Array>) => void, RegExp]>([
    ['truncated', (_m, entries) => { entries[asset] = entries[asset]!.slice(0, -1); }, /payload length/],
    ['cut inside its header', (_m, entries) => { entries[asset] = entries[asset]!.slice(0, 9); }, /malformed/],
    ['empty', (_m, entries) => { entries[asset] = new Uint8Array(0); }, /malformed/],
    ['longer than its size says', (_m, entries) => { entries[asset] = new Uint8Array([...entries[asset]!, 0, 0]); }, /payload length/],
    ['declaring a size far over the caps', header((view) => { view.setUint32(8, 0xffff_ffff, true); view.setUint32(12, 0xffff_ffff, true); }), /maximum supported size/],
    ['declaring no width', header((view) => { view.setUint32(8, 0, true); }), /width/],
    ['the right length for another shape', header((view) => { view.setUint32(8, H, true); view.setUint32(12, W, true); }), /do not match its layer/],
    ['declaring another format', header((view) => { view.setUint16(6, 2, true); }), /format does not match/],
    ['of a later entry version', header((view) => { view.setUint16(4, 9, true); }), /Unsupported deep raster asset version/],
    ['missing', (_m, entries) => { delete entries[asset]; }, /is missing/],
    ['named after an object property', (manifest) => { manifest.layers[0]!.deepRasterAsset = 'constructor'; }, /malformed/],
    ['pointed at the 8-bit pixels', (manifest) => { manifest.layers[0]!.deepRasterAsset = 'layers/deep.png'; }, /malformed/],
    ['pointed outside the archive', (manifest) => { manifest.layers[0]!.deepRasterAsset = '../../etc/passwd'; }, /is missing/],
    ['on a layer that is not raster', (manifest) => { manifest.layers[0]!.type = 'group'; }, /invalid deep raster declaration/],
  ])('%s', async (_name, change, message) => {
    await expect(parseGimpshopProject(file(rewriteManifest(await deepArchive(), change)))).rejects.toThrow(message);
  });

  it('refuses the entry stored twice, and ignores one no layer declares', async () => {
    const archive = await deepArchive();
    const entries = unzipSync(archive);
    const twice = zipSync({ ...entries, 'layers/deep.deep.biX': entries[asset]! });
    const wanted = new TextEncoder().encode('layers/deep.deep.bi');
    for (let at = 0; at + wanted.length < twice.length; at += 1) {
      if (twice[at + wanted.length] === 0x58 && wanted.every((byte, index) => twice[at + index] === byte)) twice[at + wanted.length] = 0x6e;
    }
    await expect(parseGimpshopProject(file(twice))).rejects.toThrow(/twice/);

    const stray = await parseGimpshopProject(file(rewriteManifest(archive, (manifest) => {
      delete manifest.layers[0]!.deepRasterAsset;
      delete manifest.layers[0]!.deepRasterFormat;
    })));
    expect(stray.document.bitDepth).toBeUndefined();
    expect(stray.document.layers).toHaveLength(1);
  });
});
