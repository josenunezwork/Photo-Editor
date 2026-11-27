import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, MatteExpr, PartAtlas, PixelRect, Raster, Rgb, Source } from './layerProgramTypes';
import { replayNativeMatteEdge, replayNativeMatteEdgeTiles, SILHOUETTE_CONTOUR_TOLERANCE } from './matteEdge';
import { runSource } from './sources';
import { layerSourceVerificationMatte } from './sources/layerSourceComposite';

const product = { part: 'product' } as const;
const transparent = { op: 'cutout-background', params: { mode: 'transparent' } } as const;
const red = { fill: [200, 30, 30] } as const;
const foreground: Rgb = [30, 60, 120];
const backdrop: Rgb = [250, 250, 250];

function blend(a: number, fg = foreground, bg = backdrop): Rgb {
  const channel = (c: number) => encodeLinear(a * SRGB8_TO_LINEAR[fg[c]!]! + (1 - a) * SRGB8_TO_LINEAR[bg[c]!]!);
  return [channel(0), channel(1), channel(2)];
}

function stripes(width: number, height: number, sample: (x: number, y: number) => readonly [Rgb, number]) {
  const raster: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const mask = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const [rgb, edit] = sample(x, y);
      raster.data.set([...rgb, 255], i * 4);
      mask[i] = 255 - edit;
    }
  }
  return { raster, mask };
}

type Photo = ReturnType<typeof stripes>;

function cropMask(mask: Uint8Array, size: Raster, roi?: PixelRect) {
  if (!roi) return mask;
  const crop = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const i = (roi.y + y) * size.width + roi.x;
    crop.set(mask.subarray(i, i + roi.width), y * roi.width);
  }
  return crop;
}

function pixel(raster: Raster, x: number, y = 4) {
  const p = (y * raster.width + x) * 4;
  return Array.from(raster.data.subarray(p, p + 4));
}

interface RenderOptions {
  readonly working: Photo;
  readonly native?: Photo;
  readonly source?: Source;
  readonly where?: MatteExpr;
  readonly protect?: MatteExpr;
  readonly nativeHardware?: Uint8Array;
  readonly edgeParts?: readonly string[];
  readonly baseline?: boolean;
  readonly permission?: Uint8Array;
}

async function render({
  working, native = working, source = transparent, where = { not: product }, protect, nativeHardware,
  edgeParts, baseline, permission,
}: RenderOptions) {
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    getMask(ref, grid, roi) {
      const photo = grid === 'working' ? working : native;
      const hardware = grid === 'working' || !nativeHardware ? new Uint8Array(photo.mask.length) : nativeHardware;
      return cropMask('part' in ref && ref.part === 'hardware' ? hardware : photo.mask, photo.raster, roi);
    },
    isReliable: () => true,
    listParts: () => ['product', 'backdrop', 'hardware'],
    listEdgeProtectedParts: () => edgeParts ?? [],
    listPicks: () => [1],
  };
  const program: LayerProgram = {
    programId: 'cutout', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{ id: 'background', kind: 'patch', where, protect, source, detail: 'none' }],
  };
  const resolve = adaptResolveMatteForRunner();
  const draft = await executeLayerProgram({
    program, atlas, workingSource: working.raster, target: 'preview', cache: createLayerRenderCache(),
    resolveMatte: (...args) => {
      const matte = resolve(...args);
      return baseline ? { ...matte, silhouetteProtection: undefined } : matte;
    },
    runSource,
  });
  const steps = buildLayerProgramOperationRaster(draft, 0).programSteps!;
  return { preview: draft.raster, kept: renderLayerProgramPublication(native.raster, steps, permission).after, steps };
}

describe('grounded product cutout', () => {
  it.each([1, 4])('retains the opaque bright frame even when its colour equals the backdrop (scale %i)', async scale => {
    const working = stripes(32, 16, x => x < 12 || x >= 24 ? [backdrop, 255] : [x === 12 ? backdrop : foreground, 0]);
    const native = stripes(32 * scale, 16 * scale, x =>
      x < 12 * scale || x >= 24 * scale ? [backdrop, 255]
        : [x < 12 * scale + (scale === 1 ? 1 : 3) ? backdrop : foreground, 0]);
    const [result, main] = await Promise.all([render({ working, native }), render({ working, native, baseline: true })]);
    for (let x = 12 * scale; x < 12 * scale + (scale === 1 ? 1 : 3); x++) {
      const actual = pixel(result.kept, x);
      expect(actual.slice(0, 3)).toEqual([...backdrop]);
      expect(actual[3]).toBeGreaterThanOrEqual(219);
      expect(actual).toEqual(pixel(main.kept, x));
    }
  });

  it.each([
    ['near-white', [252, 252, 252], [255, 255, 255]],
    ['near-black', [18, 18, 18], [48, 48, 48]],
  ] as const)('uses the ordinary render on an inseparable %s edge', async (_name, fg, bg) => {
    const working = stripes(32, 16, x => [x < 12 || x >= 24 ? bg : fg, x < 11 || x >= 24 ? 255 : 0]);
    const [result, main] = await Promise.all([render({ working }), render({ working, baseline: true })]);
    expect(result.kept.data).toEqual(main.kept.data);
  });

  it('keeps the supplied coverage for the glass rim beside an opaque frame', async () => {
    const glass = blend(0.3, [180, 220, 235], [245, 245, 245]);
    const working = stripes(32, 16, x => x < 10 || x > 24 ? [[245, 245, 245], 255]
      : [x <= 12 ? glass : [35, 40, 45], 0]);
    const [result, main] = await Promise.all([render({ working }), render({ working, baseline: true })]);
    for (const x of [10, 11, 12]) {
      expect(pixel(result.kept, x)).toEqual([...glass, 255]);
      expect(pixel(result.kept, x)).toEqual(pixel(main.kept, x));
    }
  });

  it('keeps the ordinary render for a one-pixel wire, a vent slot, a wide blur and a border edge', async () => {
    const wire = stripes(32, 32, x => x === 16 ? [blend(0.5, [30, 30, 30]), 127] : [backdrop, 255]);
    const vent = stripes(32, 32, x => x === 16 ? [backdrop, 255] : [foreground, 0]);
    const blur = stripes(40, 16, x => {
      const a = Math.max(0, Math.min(1, (x - 9) / 14));
      return [blend(a), Math.round(255 * (1 - a))];
    });
    const border = stripes(32, 16, x => x === 0 ? [backdrop, 255] : x === 1 ? [blend(0.5), 128] : [foreground, 0]);
    for (const [working, x] of [[wire, 16], [vent, 16], [blur, 16], [border, 1]] as const) {
      const [result, main] = await Promise.all([render({ working }), render({ working, baseline: true })]);
      expect(pixel(result.kept, x)).toEqual(pixel(main.kept, x));
    }
  });

  it('keeps opaque coloured spill opaque', async () => {
    const green: Rgb = [35, 200, 55], metal: Rgb = [150, 150, 150];
    const spill = blend(0.7, metal, green);
    const working = stripes(32, 16, x => x < 12 ? [green, 255] : [x <= 14 ? spill : metal, 0]);
    const result = await render({ working });
    for (const x of [12, 13, 14]) expect(pixel(result.kept, x)).toEqual([...spill, 255]);
  });

  it('recovers supported mixed coverage once and keeps the same-grid draft byte for byte', async () => {
    const working = stripes(32, 16, x => x < 12 ? [backdrop, x === 11 ? 210 : 255]
      : x === 12 ? [blend(0.5), 140] : [foreground, 0]);
    const [result, main] = await Promise.all([render({ working }), render({ working, baseline: true })]);
    expect(result.kept.data).toEqual(result.preview.data);
    expect(pixel(result.preview, 11)).toEqual([0, 0, 0, 0]);
    const edge = pixel(result.preview, 12);
    expect(edge[3]).toBeCloseTo(128, -1);
    foreground.forEach((value, c) => expect(Math.abs(edge[c]! - value)).toBeLessThanOrEqual(3));
    expect(pixel(main.preview, 11)).not.toEqual(pixel(result.preview, 11));
  });

  it('bounds the native contour against the approved preview on textured product edges', async () => {
    const working = stripes(32, 16, x => x < 12 ? [backdrop, x === 11 ? 210 : 255]
      : x === 12 ? [[165, 165, 165], 64] : [[165, 165, 165], 0]);
    const native = stripes(128, 64, (x, y) => x < 48 ? [backdrop, 255]
      : [(x + y) % 4 < 2 ? [25, 25, 25] : [242, 242, 242], 0]);
    const result = await render({ working, native });
    for (let y = 0; y < native.raster.height; y++) {
      for (let x = 0; x < native.raster.width; x++) {
        const wx = Math.floor(x / 4);
        const approved = pixel(result.preview, wx, Math.floor(y / 4))[3]! >= 128;
        if (approved === (pixel(result.kept, x, y)[3]! >= 128)) continue;
        const neighbours = [wx - SILHOUETTE_CONTOUR_TOLERANCE, wx + SILHOUETTE_CONTOUR_TOLERANCE]
          .filter(column => column >= 0 && column < working.raster.width);
        expect(neighbours.some(column => (pixel(result.preview, column, Math.floor(y / 4))[3]! >= 128) !== approved)).toBe(true);
      }
    }
    for (let x = 52; x < native.raster.width; x++) expect(pixel(result.kept, x)).toEqual(pixel(native.raster, x));
  });

  it.each(['explicit', 'independent'])('preserves native-only %s protection, even on a pixel inside the edit matte', async kind => {
    const working = stripes(32, 16, x => x < 14 ? [backdrop, 255] : [foreground, 0]);
    const native = stripes(128, 64, x => x < 56 ? [x === 54 || x === 55 ? [248, 248, 248] : backdrop, 255] : [foreground, 0]);
    const nativeHardware = Uint8Array.from(native.mask, (_value, i) => i % 128 >= 54 && i % 128 <= 55 ? 255 : 0);
    const result = await render({ working, native, source: red, nativeHardware,
      ...(kind === 'explicit' ? { protect: { part: 'hardware' } } : { edgeParts: ['hardware'] }),
    });
    expect(pixel(result.preview, 13)).toEqual([...red.fill, 255]);
    expect(pixel(result.kept, 53)).toEqual([...red.fill, 255]);
    expect(pixel(result.kept, 54)).toEqual([248, 248, 248, 255]);
    expect(pixel(result.kept, 55)).toEqual([248, 248, 248, 255]);
  });

  it('does not broaden the verifier or late native user permission', async () => {
    const working = stripes(32, 16, x => x < 12 ? [backdrop, 255] : [foreground, 0]);
    const native = stripes(128, 64, x => x < 48 ? [backdrop, 255] : [foreground, 0]);
    const permission = new Uint8Array(native.mask.length);
    permission[0] = 255;
    const result = await render({ working, native, permission, source: transparent });
    expect(pixel(result.kept, 0, 0)).toEqual([0, 0, 0, 0]);
    expect(result.kept.data.subarray(4)).toEqual(native.raster.data.subarray(4));
    const matte = { roi: { x: 0, y: 0, width: 2, height: 1 }, alpha: Uint8Array.of(255, 0),
      band: Uint8Array.of(0, 255), reliable: true, edge: 'bounded' as const };
    expect(layerSourceVerificationMatte(transparent, matte).admitsEdgeWrites).toBeUndefined();
  });

  it('retains the ordinary native edge bytes across a tile boundary', () => {
    const photo = stripes(520, 32, (x, y) => {
      const edge = x - 256 + y % 3;
      return [edge < 0 ? backdrop : edge === 0 ? blend(0.5) : foreground, edge < 0 ? 255 : 0];
    });
    const { raster } = photo;
    const roi = { x: 0, y: 0, width: raster.width, height: raster.height };
    const alpha = Uint8Array.from(photo.mask, value => 255 - value);
    const band = new Uint8Array(alpha.length).fill(255);
    const patch = stripes(52, 4, () => [red.fill, 255]).raster;
    const replay = { kind: 'edge', treatment: 'surface', matte: { edge: 'open', alpha, band }, patch } as const;
    const main = { ...raster, data: raster.data.slice() };
    const tiled = { ...raster, data: raster.data.slice() };
    const mapX = (x: number) => x / 10;
    const mapY = (y: number) => y / 8;
    replayNativeMatteEdge(raster, main, roi, alpha, alpha, band, replay, mapX, mapY);
    replayNativeMatteEdgeTiles(raster, tiled, roi, alpha, alpha, band, replay, mapX, mapY);
    expect(main.data).not.toEqual(raster.data);
    expect(tiled.data).toEqual(main.data);
  });

  it('leaves an inverse-backdrop subject fill and its protected backdrop on the ordinary path', async () => {
    const working = stripes(32, 16, x => x < 10 || x >= 22 ? [x === 9 ? [40, 50, 70] : backdrop, 0] : [[40, 50, 70], 255]);
    const options = { working, where: { not: { part: 'backdrop' } }, protect: { part: 'backdrop' }, source: red } as const;
    const [result, main] = await Promise.all([render(options), render({ ...options, baseline: true })]);
    expect(result.kept.data).toEqual(main.kept.data);
    expect(pixel(result.kept, 9)).toEqual([40, 50, 70, 255]);
  });
});
