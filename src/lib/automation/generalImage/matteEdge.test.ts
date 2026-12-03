import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, MatteExpr, PartAtlas, PixelRect, Raster, Rgb, Source } from './layerProgramTypes';
import { decontaminateMatteRim, replayNativeMatteEdge, replayNativeMatteEdgeTiles, SILHOUETTE_CONTOUR_TOLERANCE } from './matteEdge';
import { runSource } from './sources';
import { silhouetteProtection, cornerProtectionCounts } from './matteExpr';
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

describe('joint linear 2-side colour-line matte decontamination and 4:2:0 chroma pullback', () => {
  const diskMask = (size = 128, radius = 38) => {
    const cx = size / 2, cy = size / 2;
    const soft = new Uint8Array(size * size);
    const hard = new Uint8Array(size * size);
    const dist = new Float32Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const d = radius - Math.hypot(x - cx, y - cy);
        dist[i] = d;
        const a = Math.max(0, Math.min(1, (d + 1) / 2));
        soft[i] = Math.round(a * 255);
        hard[i] = a >= 0.5 ? 255 : 0;
      }
    }
    return { size, soft, hard, dist };
  };

  it('unmixes a 3 px and 5 px linear background-spill rim to <= 2.5 sRGB haloRms while preserving alpha and exterior', () => {
    for (const rimWidth of [3, 5] as const) {
      const { size, soft, dist } = diskMask();
      const fg: Rgb = [48, 62, 94];
      const bg: Rgb = [246, 246, 246];
      const fLin = fg.map(v => SRGB8_TO_LINEAR[v]!);
      const bLin = bg.map(v => SRGB8_TO_LINEAR[v]!);
      const src = new Uint8Array(size * size * 4);
      const truth = new Uint8Array(size * size * 4);
      const rimPixels: number[] = [];
      for (let i = 0; i < size * size; i++) {
        const a = soft[i]! / 255;
        const d = dist[i]!;
        // Continuous distance d starts at 0 at the 50% contour, so rimWidth pixel layers span [0, rimWidth - 0.5].
        const inRim = a >= 0.5 && d <= rimWidth - 0.5;
        if (inRim) rimPixels.push(i);
        const spill = inRim ? 0.34 : 0;
        const p = i * 4;
        for (let c = 0; c < 3; c++) {
          const clean = a * fLin[c]! + (1 - a) * bLin[c]!;
          const dirtyFg = (1 - spill) * fLin[c]! + spill * bLin[c]!;
          const dirty = a * dirtyFg + (1 - a) * bLin[c]!;
          truth[p + c] = encodeLinear(clean);
          src[p + c] = encodeLinear(dirty);
        }
        truth[p + 3] = 255;
        src[p + 3] = 255;
      }
      const crop = { width: size, height: size, roi: { x: 0, y: 0, width: size, height: size }, data: src };
      const res = decontaminateMatteRim(crop, soft, { rimRadiusPx: 5 });
      expect(res.counters.reached).toBeGreaterThan(0);
      expect(res.counters.triggered).toBeGreaterThan(0);
      expect(res.counters.colorLineUnmixed).toBeGreaterThan(0);
      expect(res.alpha.every((value, i) => value === soft[i])).toBe(true);

      let errBefore = 0, errAfter = 0;
      for (const i of rimPixels) {
        const p = i * 4;
        for (let c = 0; c < 3; c++) {
          errBefore += (src[p + c]! - truth[p + c]!) ** 2;
          errAfter += (res.raster.data[p + c]! - truth[p + c]!) ** 2;
        }
      }
      const rmsBefore = Math.sqrt(errBefore / (rimPixels.length * 3));
      const rmsAfter = Math.sqrt(errAfter / (rimPixels.length * 3));
      expect(rmsBefore).toBeGreaterThan(35);
      expect(rmsAfter).toBeLessThan(rmsBefore * 0.15);
      expect(rmsAfter).toBeLessThanOrEqual(2.5);
      for (let i = 0; i < size * size; i++) {
        expect(res.raster.data[i * 4 + 3]).toBe(src[i * 4 + 3]);
        if (soft[i] === 0) {
          expect(Array.from(res.raster.data.subarray(i * 4, i * 4 + 4))).toEqual(Array.from(src.subarray(i * 4, i * 4 + 4)));
        }
      }
    }
  });

  it('recovers subpixel boundary alpha with alphaMAE <= 0.03 from a coarse binary mask', () => {
    const { size, soft, hard, dist } = diskMask();
    const fg: Rgb = [38, 66, 118];
    const bg: Rgb = [244, 244, 240];
    const fLin = fg.map(v => SRGB8_TO_LINEAR[v]!);
    const bLin = bg.map(v => SRGB8_TO_LINEAR[v]!);
    const src = new Uint8Array(size * size * 4);
    for (let i = 0; i < size * size; i++) {
      const a = soft[i]! / 255;
      const p = i * 4;
      for (let c = 0; c < 3; c++) src[p + c] = encodeLinear(a * fLin[c]! + (1 - a) * bLin[c]!);
      src[p + 3] = 255;
    }
    const crop = { width: size, height: size, roi: { x: 0, y: 0, width: size, height: size }, data: src };
    const res = decontaminateMatteRim(crop, hard);
    const denied = decontaminateMatteRim(crop, hard, { permission: new Uint8Array(hard.length) });
    expect(denied.counters.reached).toBeGreaterThan(0);
    expect(denied.alpha).toEqual(hard);
    expect(denied.raster.data).toEqual(src);
    expect(denied.foreground.data).toEqual(src);
    let maeSum = 0, boundaryCount = 0;
    for (let i = 0; i < size * size; i++) {
      if (Math.abs(dist[i]!) > 2) continue;
      maeSum += Math.abs(res.alpha[i]! - soft[i]!) / 255;
      boundaryCount++;
    }
    const alphaMae = maeSum / boundaryCount;
    expect(boundaryCount).toBeGreaterThan(100);
    expect(alphaMae).toBeLessThanOrEqual(0.03);
    console.info('matte permission and alpha recovery', { reached: denied.counters.reached,
      triggered: res.alpha.filter((value, i) => value !== hard[i]).length,
      adversarialRejected: denied.counters.adversarialRejected, alphaMae });
  });

  it('preserves a neutral exterior contact shadow while repairing adjoining foreground coverage', () => {
    const width = 32, height = 24;
    const hard = new Uint8Array(width * height);
    const src = new Uint8Array(hard.length * 4);
    const background = SRGB8_TO_LINEAR[240]!;
    const foreground = SRGB8_TO_LINEAR[64]!;
    const mixed = encodeLinear(0.75 * foreground + 0.25 * background);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const isSubject = x >= 8 && x < 24;
        hard[i] = isSubject ? 255 : 0;
        const value = x === 7 ? 215 : x === 8 ? mixed : isSubject ? 64 : 240;
        src.set([value, value, value, 255], i * 4);
      }
    }
    const crop = { width, height, roi: { x: 0, y: 0, width, height }, data: src };
    const res = decontaminateMatteRim(crop, hard, { permission: new Uint8Array(hard.length).fill(255) });
    const shadow = 12 * width + 7;
    expect(res.counters.reached).toBeGreaterThan(0);
    expect(res.counters.adversarialRejected).toBeGreaterThan(0);
    expect(res.alpha[shadow]).toBe(0);
    expect(res.raster.data.slice(shadow * 4, shadow * 4 + 4)).toEqual(src.slice(shadow * 4, shadow * 4 + 4));
    expect(Math.abs(res.alpha[shadow + 1]! / 255 - 0.75)).toBeLessThan(0.01);
  });

  it('pulls back 2..4 px baked 4:2:0 JPEG chroma bleed inward while keeping linear luminance crisp', () => {
    const { size, hard, dist } = diskMask();
    const fg: Rgb = [128, 128, 128];
    const bg: Rgb = [26, 188, 60];
    const fLin = fg.map(v => SRGB8_TO_LINEAR[v]!);
    const bLin = bg.map(v => SRGB8_TO_LINEAR[v]!);
    const yF = 0.2126 * fLin[0]! + 0.7152 * fLin[1]! + 0.0722 * fLin[2]!;
    const yB = 0.2126 * bLin[0]! + 0.7152 * bLin[1]! + 0.0722 * bLin[2]!;
    const cF = fLin.map(v => v - yF);
    const cB = bLin.map(v => v - yB);

    const src = new Uint8Array(size * size * 4);
    const truth = new Uint8Array(size * size * 4);
    const bleedPixels: number[] = [];
    for (let i = 0; i < size * size; i++) {
      const inside = hard[i] === 255;
      const d = dist[i]!;
      const inBleed = inside && d <= 3;
      if (inBleed) bleedPixels.push(i);
      const beta = inBleed ? Math.max(0.15, 0.55 - 0.14 * Math.max(0, d - 1)) : 0;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        truth[p + c] = encodeLinear(inside ? fLin[c]! : bLin[c]!);
        src[p + c] = encodeLinear(inside ? Math.max(0, Math.min(1, fLin[c]! + beta * (cB[c]! - cF[c]!))) : bLin[c]!);
      }
      truth[p + 3] = 255;
      src[p + 3] = 255;
    }
    const crop = { width: size, height: size, roi: { x: 0, y: 0, width: size, height: size }, data: src };
    const res = decontaminateMatteRim(crop, hard);
    expect(res.counters.chromaPulledBack).toBeGreaterThan(0);

    let errBefore = 0, errAfter = 0, lumaDrift = 0;
    for (const i of bleedPixels) {
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        errBefore += (src[p + c]! - truth[p + c]!) ** 2;
        errAfter += (res.raster.data[p + c]! - truth[p + c]!) ** 2;
      }
      const yBefore = 0.2126 * SRGB8_TO_LINEAR[src[p]!]! + 0.7152 * SRGB8_TO_LINEAR[src[p + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[src[p + 2]!]!;
      const yAfter = 0.2126 * SRGB8_TO_LINEAR[res.raster.data[p]!]! + 0.7152 * SRGB8_TO_LINEAR[res.raster.data[p + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[res.raster.data[p + 2]!]!;
      lumaDrift += Math.abs(yAfter - yBefore);
    }
    const rmsBefore = Math.sqrt(errBefore / (bleedPixels.length * 3));
    const rmsAfter = Math.sqrt(errAfter / (bleedPixels.length * 3));
    expect(rmsBefore).toBeGreaterThan(15);
    expect(rmsAfter).toBeLessThan(rmsBefore * 0.2);
    expect(rmsAfter).toBeLessThanOrEqual(2.5);
    expect(lumaDrift / bleedPixels.length).toBeLessThanOrEqual(0.01);
  });

  it('stays byte-identical on a clean cutout and rejects adversarial off-line rim structure', () => {
    const { size, soft, dist } = diskMask();
    const fg: Rgb = [46, 72, 126];
    const bg: Rgb = [242, 242, 242];
    const trim: Rgb = [225, 92, 24];
    const fLin = fg.map(v => SRGB8_TO_LINEAR[v]!);
    const bLin = bg.map(v => SRGB8_TO_LINEAR[v]!);
    const tLin = trim.map(v => SRGB8_TO_LINEAR[v]!);

    const clean = new Uint8Array(size * size * 4);
    const withTrim = new Uint8Array(size * size * 4);
    const trimPixels: number[] = [];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        const a = soft[i]! / 255;
        const p = i * 4;
        const isTrim = a >= 0.5 && dist[i]! <= 4 && x > 80 && Math.abs(y - 64) <= 12;
        if (isTrim && dist[i]! >= 1.5) trimPixels.push(i);
        for (let c = 0; c < 3; c++) {
          clean[p + c] = encodeLinear(a * fLin[c]! + (1 - a) * bLin[c]!);
          withTrim[p + c] = encodeLinear(a * (isTrim ? tLin[c]! : fLin[c]!) + (1 - a) * bLin[c]!);
        }
        clean[p + 3] = 255;
        withTrim[p + 3] = 255;
      }
    }
    const cleanRes = decontaminateMatteRim({ width: size, height: size, roi: { x: 0, y: 0, width: size, height: size }, data: clean }, soft);
    expect(cleanRes.counters.colorLineUnmixed).toBe(0);
    expect(cleanRes.counters.chromaPulledBack).toBe(0);
    expect(cleanRes.raster.data).toEqual(clean);

    const trimRes = decontaminateMatteRim({ width: size, height: size, roi: { x: 0, y: 0, width: size, height: size }, data: withTrim }, soft);
    expect(trimRes.counters.adversarialRejected).toBeGreaterThan(0);
    for (const i of trimPixels) {
      const p = i * 4;
      expect(Array.from(trimRes.raster.data.subarray(p, p + 3))).toEqual(Array.from(withTrim.subarray(p, p + 3)));
    }
  });

  it('respects permission mask byte for byte and handles coloured 4:2:0 chroma bleed in refineSilhouette', async () => {
    const { size, soft } = diskMask();
    const src = new Uint8Array(size * size * 4);
    const permission = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const i = y * size + x;
        if (x < size / 2) permission[i] = 255;
        const a = soft[i]! / 255;
        const dirty = a >= 0.5 ? 0.66 * SRGB8_TO_LINEAR[45]! + 0.34 * SRGB8_TO_LINEAR[245]! : SRGB8_TO_LINEAR[245]!;
        const v = encodeLinear(a * dirty + (1 - a) * SRGB8_TO_LINEAR[245]!);
        src.set([v, v, v, 255], i * 4);
      }
    }
    const res = decontaminateMatteRim({ width: size, height: size, roi: { x: 0, y: 0, width: size, height: size }, data: src }, soft, { permission });
    for (let i = 0; i < size * size; i++) {
      if (!permission[i]) {
        expect(res.alpha[i]).toBe(soft[i]);
        expect(Array.from(res.raster.data.subarray(i * 4, i * 4 + 4))).toEqual(Array.from(src.subarray(i * 4, i * 4 + 4)));
      }
    }

    // Coloured 4:2:0 chroma bleed on an editable silhouette edge pixel (alpha >= 16) in refineSilhouette:
    const fg: Rgb = [50, 50, 50];
    const greenBg: Rgb = [30, 195, 60];
    const fL = fg.map(v => SRGB8_TO_LINEAR[v]!);
    const bL = greenBg.map(v => SRGB8_TO_LINEAR[v]!);
    const yF = 0.2126 * fL[0]! + 0.7152 * fL[1]! + 0.0722 * fL[2]!;
    const yB = 0.2126 * bL[0]! + 0.7152 * bL[1]! + 0.0722 * bL[2]!;
    const bleed = (c: number) => encodeLinear(Math.max(0, Math.min(1, fL[c]! + 0.45 * ((bL[c]! - yB) - (fL[c]! - yF)))));
    const bledFg: Rgb = [bleed(0), bleed(1), bleed(2)];
    const working = stripes(32, 16, x => x < 12 ? [greenBg, 255] : x === 12 ? [bledFg, 128] : [fg, 0]);
    const out = await render({ working });
    const edgePx = pixel(out.preview, 12);
    expect(edgePx[3]).toBeGreaterThan(200);
    // Green channel chroma bleed pulled back near neutral foreground [50, 50, 50].
    expect(Math.abs(edgePx[1]! - fg[1]!)).toBeLessThan(Math.abs(bledFg[1]! - fg[1]!));
  });
});


describe('eroded product core protection', () => {
  it('locks native-only product core and keeps cropped tile borders protected', async () => {
    const working = stripes(32, 16, x => x < 18 ? [backdrop, 255] : [foreground, 0]);
    const native = stripes(128, 64, x => x < 48 ? [backdrop, 255] : [foreground, 0]);
    const before = cornerProtectionCounts();
    const result = await render({ working, native, source: red, protect: product });
    let coreDelta = 0;
    for (let y = 8; y < 56; y++) for (let x = 56; x < 120; x++) {
      if (pixel(result.kept, x, y).some((v, c) => v !== pixel(native.raster, x, y)[c])) coreDelta++;
    }
    console.info('native eroded core', { coreDelta, coreLockCalls: cornerProtectionCounts().coreLockCalls - before.coreLockCalls });
    expect(coreDelta).toBe(0);
    expect(cornerProtectionCounts().coreLockCalls).toBeGreaterThan(before.coreLockCalls);
    const atlas: PartAtlas = {
      workingSize: working.raster, nativeSize: native.raster,
      getMask: (_ref, grid, roi) => { const p = grid === 'working' ? working : native; return cropMask(p.mask, p.raster, roi); },
      isReliable: () => true, listParts: () => ['product'], listPicks: () => [1],
    };
    const protect = silhouetteProtection(atlas, product, product);
    const tile = { x: 65, y: 16, width: 8, height: 8 };
    expect(protect('native-roi', tile)).toEqual(new Uint8Array(64).fill(255));
    const matte = adaptResolveMatteForRunner()({ not: product }, product, atlas, 'working');
    expect(matte.edge).toBe('bounded');
  });

  it('releases the soft rim but retains the opaque preview core', () => {
    const photo = stripes(32, 16, x => [x < 10 ? backdrop : x < 14 ? blend(0.5) : foreground, x < 10 ? 255 : x < 14 ? 128 : 0]);
    const atlas: PartAtlas = { workingSize: photo.raster, nativeSize: photo.raster,
      getMask: (_ref, _grid, roi) => cropMask(photo.mask, photo.raster, roi),
      isReliable: () => true, listParts: () => ['product'], listPicks: () => [1] };
    const mask = silhouetteProtection(atlas, product, product)('working', { x: 0, y: 0, width: 32, height: 16 })!;
    expect(mask[8 * 32 + 12]).toBe(0);
    expect(mask[8 * 32 + 18]).toBe(255);
  });
});
