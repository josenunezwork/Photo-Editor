import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { AdjustmentNodeValue, Layer, LayerProgram, PartAtlas, PartRef, Raster, ResolveMatteFn } from './layerProgramTypes';
import type { Size } from '@/lib/marketplace/types';
import { runSource } from './sources';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

// A 12 MP-class photo captured on a quarter-size working grid, as the preview sees it.
const NATIVE = { width: 2048, height: 1536 };
const WORKING = { width: 512, height: 384 };
const BAND = 'band';

/** A vertical edge at the horizontal centre, `low` to `high`, sharp or as a smoothstep `ramp` pixels wide. */
function stepEdge(size: Size, low: number, high: number, ramp = 0): Raster {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let i = 0; i < size.width * size.height; i += 1) {
    const x = i % size.width - size.width / 2;
    const u = ramp ? Math.min(1, Math.max(0, (x + ramp / 2) / ramp)) : x >= 0 ? 1 : 0;
    const t = u * u * (3 - 2 * u);
    data.fill(Math.round(low + (high - low) * t), i * 4, i * 4 + 3);
    data[i * 4 + 3] = 255;
  }
  return { ...size, data };
}

/** A part covering rows 45-55% of either grid, so convolution stays cheap and the measured row is interior. */
function bandAtlas(working: Size, native: Size): PartAtlas {
  const mask = (size: Size) => {
    const alpha = new Uint8Array(size.width * size.height);
    alpha.fill(255, Math.floor(size.height * 0.45) * size.width, Math.ceil(size.height * 0.55) * size.width);
    return alpha;
  };
  return {
    workingSize: working,
    nativeSize: native,
    getMask: (ref, grid) => 'part' in ref && ref.part === BAND ? mask(grid === 'working' ? working : native) : null,
    isReliable: ref => 'part' in ref && ref.part === BAND,
    listPicks: () => [1],
    listParts: () => [BAND],
  };
}

/** The part's rows as the ROI, its bytes as the matte. */
const resolveBand: ResolveMatteFn = (where, _protect, atlas, grid) => {
  const size = grid === 'working' ? atlas.workingSize : atlas.nativeSize;
  const full = atlas.getMask(where as PartRef, grid);
  if (!full) throw new Error('band part missing');
  let top = size.height;
  let bottom = -1;
  for (let y = 0; y < size.height; y += 1) {
    if (full[y * size.width + Math.floor(size.width / 2)]) { top = Math.min(top, y); bottom = y; }
  }
  const roi = { x: 0, y: top, width: size.width, height: bottom - top + 1 };
  return { roi, alpha: full.slice(top * size.width, (bottom + 1) * size.width), band: new Uint8Array(roi.width * roi.height), reliable: true };
};

const adjust = (id: string, node: AdjustmentNodeValue): Layer => ({ id, kind: 'adjust', where: { part: BAND }, node });

function program(reframe: LayerProgram['reframe'], pre: readonly Layer[], post: readonly Layer[]): LayerProgram {
  return { programId: 'section-scale', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [],
    reframe, pre: [...pre], post: [...post] };
}

/** The draft as the preview draws it and the photo Keep writes from the same execution. */
async function draftAndKeep(spec: LayerProgram, native: Raster, working: Raster) {
  const execution = await executeLayerProgram({
    program: spec, atlas: bandAtlas(working, native), workingSource: working, cache: createLayerRenderCache(),
    target: 'preview', resolveMatte: resolveBand, runSource,
  });
  const operation = buildLayerProgramOperationRaster(execution);
  const kept = renderLayerProgramPublication(native, operation.programSteps!).after;
  return { draft: execution.raster, kept, frame: execution.reframeFrame };
}

/** Middle row of the red channel in linear light, between `from` and `to` as fractions of the width. */
function linearRow(raster: Raster, from: number, to: number): Float64Array {
  const y = Math.floor(raster.height / 2);
  const start = Math.round(raster.width * from);
  return Float64Array.from({ length: Math.round(raster.width * to) - start },
    (_, x) => SRGB8_TO_LINEAR[raster.data[(y * raster.width + start + x) * 4]!]!);
}

/** The 10-90% width of the centred rising edge as a fraction of the raster width. */
function edgeFraction(raster: Raster): number {
  const row = linearRow(raster, 0.35, 0.65);
  const low = row[0]!;
  const high = row[row.length - 1]!;
  const crossing = (fraction: number) => {
    const level = low + (high - low) * fraction;
    for (let x = 1; x < row.length; x += 1) {
      if (row[x]! >= level) return x - 1 + (level - row[x - 1]!) / (row[x]! - row[x - 1]!);
    }
    return row.length;
  };
  return (crossing(0.9) - crossing(0.1)) / raster.width;
}

/** Overshoot above the bright plateau, summed over the row and taken as a fraction of the raster width. */
function overshootFraction(raster: Raster): number {
  const row = linearRow(raster, 0.35, 0.65);
  const plateau = row[row.length - 1]!;
  return row.reduce((sum, value) => sum + Math.max(0, value - plateau), 0) / raster.width;
}

const BLUR: AdjustmentNodeValue = { type: 'gaussian-blur', params: { stdDevX: 8, stdDevY: 8 } };
const UNSHARP: AdjustmentNodeValue = { type: 'unsharp-mask', params: { stdDev: 8, scale: 0.8 } };
const CROP = { kind: 'crop', box: { left: 2500, top: 2500, right: 7500, bottom: 7500 }, width: 0, height: 0,
  margin: 0, padding: 'refuse' } as const;
const FRAME = { kind: 'frame', width: 1024, height: 1024, square: false, margin: 0.1, marginPixels: null,
  padding: [255, 255, 255] } as const;

const nativeStep = (low: number, high: number) => stepEdge(NATIVE, low, high);
const workingOf = (native: Raster) => ({ ...WORKING, data: downsampleWholePhotoRgba(native.data, native.width, native.height, WORKING.width, WORKING.height) });

describe('post-reframe adjust radii follow the draft grid over the grid Keep renders', () => {
  it('blurs after a quarter-size crop as wide, in output widths, as Keep does', async () => {
    const native = nativeStep(0, 255);
    const { draft, kept, frame } = await draftAndKeep(program(CROP, [], [adjust('blur', BLUR)]), native, workingOf(native));
    // The crop is 1024 x 768 at Keep and the draft shows it at those pixels: the post ratio is 1, not 512 / 2048.
    expect(kept).toMatchObject({ width: 1024, height: 768 });
    expect(draft).toMatchObject({ width: 1024, height: 768 });
    expect(frame?.requestedSize).toEqual({ width: 1024, height: 768 });
    const draftEdge = edgeFraction(draft);
    const keptEdge = edgeFraction(kept);
    console.info(`crop blur 10-90 width draft=${(draftEdge * 1024).toFixed(2)}px kept=${(keptEdge * 1024).toFixed(2)}px of 1024`);
    // 8 px sigma is 20.5 px wide at Keep; main drew 2 px sigma on the 1024 px draft (about a quarter as wide).
    expect(keptEdge * 1024).toBeGreaterThan(19.5);
    expect(Math.abs(draftEdge / keptEdge - 1)).toBeLessThan(0.08);
  });

  it('gives a post unsharp mask after a crop the overshoot Keep gives it', async () => {
    // A smooth 64 px native edge survives the 4x working round trip, so only the radius separates draft from Keep.
    const native = stepEdge(NATIVE, 60, 160, 64);
    const { draft, kept } = await draftAndKeep(program(CROP, [], [adjust('sharpen', UNSHARP)]), native, workingOf(native));
    const draftOvershoot = overshootFraction(draft);
    const keptOvershoot = overshootFraction(kept);
    console.info(`crop unsharp overshoot draft=${draftOvershoot.toExponential(3)} kept=${keptOvershoot.toExponential(3)}`);
    expect(keptOvershoot).toBeGreaterThan(0);
    expect(Math.abs(draftOvershoot / keptOvershoot - 1)).toBeLessThan(0.1);
  });

  it('blurs inside a sized frame with margins as wide as Keep does', async () => {
    const native = nativeStep(60, 160);
    const { draft, kept } = await draftAndKeep(program(FRAME, [], [adjust('blur', BLUR)]), native, workingOf(native));
    expect(kept).toMatchObject({ width: 1024, height: 1024 });
    expect(draft).toMatchObject({ width: 1024, height: 1024 });
    const draftEdge = edgeFraction(draft);
    const keptEdge = edgeFraction(kept);
    console.info(`frame blur 10-90 width draft=${(draftEdge * 1024).toFixed(2)}px kept=${(keptEdge * 1024).toFixed(2)}px of 1024`);
    expect(Math.abs(draftEdge / keptEdge - 1)).toBeLessThan(0.08);
  });

  it('shrinks a post blur after an upscale the draft cannot show at full size, and never grows it', async () => {
    // A small photo is its own working grid (ratio 1 before), but a 2x upscale exceeds the draft's pixel budget.
    const native = stepEdge({ width: 1600, height: 1200 }, 0, 255);
    const upscale = { kind: 'upscale', scale: 2, width: 0, height: 0 } as const;
    const { draft, kept, frame } = await draftAndKeep(program(upscale, [], [adjust('blur', { type: 'gaussian-blur', params: { stdDevX: 12, stdDevY: 12 } })]), native, native);
    expect(kept).toMatchObject({ width: 3200, height: 2400 });
    expect(frame?.requestedSize).toEqual({ width: 3200, height: 2400 });
    // The draft grid never exceeds Keep's on an upscale, so the scale stays at or below 1.
    expect(draft.width).toBeLessThan(kept.width);
    expect(draft.height).toBeLessThan(kept.height);
    const draftEdge = edgeFraction(draft);
    const keptEdge = edgeFraction(kept);
    console.info(`upscale blur draft ${draft.width}x${draft.height} 10-90 draft=${draftEdge.toExponential(3)} kept=${keptEdge.toExponential(3)} ratio=${(draftEdge / keptEdge).toFixed(3)}`);
    expect(Math.abs(draftEdge / keptEdge - 1)).toBeLessThan(0.08);
  });
});

describe('programs the section scale does not reach stay byte-identical to main', () => {
  const digest = (rasters: readonly Raster[]) => {
    const hash = createHash('sha256');
    for (const raster of rasters) hash.update(raster.data);
    return hash.digest('hex');
  };

  it('keeps a program with no reframe identical in both sections', async () => {
    const native = nativeStep(60, 160);
    const { draft, kept } = await draftAndKeep(program(null, [adjust('pre-blur', BLUR)], [adjust('post-sharpen', UNSHARP)]), native, workingOf(native));
    expect(digest([draft, kept])).toBe(MAIN_NO_REFRAME);
  });

  it('keeps a reframed program with only pre adjusts identical', async () => {
    const native = nativeStep(60, 160);
    const { draft, kept } = await draftAndKeep(program(CROP, [adjust('pre-blur', BLUR), adjust('pre-sharpen', UNSHARP)], []), native, workingOf(native));
    expect(digest([draft, kept])).toBe(MAIN_PRE_ONLY);
  });
});

// Digests recorded on main at 869f02fbc2 with these exact inputs.
const MAIN_NO_REFRAME = '22b32ed876b2489e41d662ea8b9d481320f8462ca8fe971e91a5d7bc729ff513';
const MAIN_PRE_ONLY = '34134914c519b563904ffdf7e30ad2a534fcfebdcf2b7e8f596c6776bf344467';

describe('the layer cache keys a scale-reading adjust by the scale it was drawn at', () => {
  // A small photo is its own working grid; 2x and 3x both exceed the draft's pixel budget, so the draft grid (and the
  // post layer's parent pixels) stay the same while the post scale drops.
  const SMALL = { width: 1600, height: 1200 };
  const upscale = (scale: 2 | 3) => ({ kind: 'upscale', scale, width: 0, height: 0 } as const);
  const BIG_BLUR: AdjustmentNodeValue = { type: 'gaussian-blur', params: { stdDevX: 12, stdDevY: 12 } };
  const EXPOSURE: AdjustmentNodeValue = { type: 'exposure', params: { exposure: 0.5 } };

  const run = (spec: LayerProgram, source: Raster, cache = createLayerRenderCache()) => executeLayerProgram({
    program: spec, atlas: bandAtlas(source, source), workingSource: source, cache, target: 'preview',
    resolveMatte: resolveBand, runSource,
  });
  const last = (execution: Awaited<ReturnType<typeof run>>) => execution.traces[execution.traces.length - 1]!;

  it('re-renders a post blur when the upscale changes and the draft grid does not', async () => {
    const source = stepEdge(SMALL, 0, 255);
    const cache = createLayerRenderCache();
    const first = await run(program(upscale(2), [], [adjust('blur', BIG_BLUR)]), source, cache);
    const second = await run(program(upscale(3), [], [adjust('blur', BIG_BLUR)]), source, cache);
    const fresh = await run(program(upscale(3), [], [adjust('blur', BIG_BLUR)]), source);
    expect(second.raster).toMatchObject({ width: first.raster.width, height: first.raster.height });
    expect(last(second).parentDigest).toBe(last(first).parentDigest);
    console.info(`scale-key 2x->3x draft ${second.raster.width}x${second.raster.height} hit=${last(second).fromCache} `
      + `edge first=${edgeFraction(first.raster).toExponential(3)} second=${edgeFraction(second.raster).toExponential(3)} fresh=${edgeFraction(fresh.raster).toExponential(3)}`);
    expect(last(second).fromCache).toBe(false);
    expect(Buffer.from(second.raster.data).equals(Buffer.from(first.raster.data))).toBe(false);
    expect(edgeFraction(second.raster)).toBeCloseTo(edgeFraction(fresh.raster), 12);
    expect(Buffer.from(second.raster.data).equals(Buffer.from(fresh.raster.data))).toBe(true);
  });

  it('still hits the cache for a non-spatial post adjust across the same change', async () => {
    const source = stepEdge(SMALL, 60, 160);
    const cache = createLayerRenderCache();
    const first = await run(program(upscale(2), [], [adjust('lift', EXPOSURE)]), source, cache);
    const second = await run(program(upscale(3), [], [adjust('lift', EXPOSURE)]), source, cache);
    expect(last(second).fromCache).toBe(true);
    expect(last(second).layerHash).toBe(last(first).layerHash);
  });

  it('still hits the cache for the same call twice at one scale', async () => {
    const source = stepEdge(SMALL, 0, 255);
    const cache = createLayerRenderCache();
    const first = await run(program(upscale(2), [], [adjust('blur', BIG_BLUR)]), source, cache);
    const second = await run(program(upscale(2), [], [adjust('blur', BIG_BLUR)]), source, cache);
    expect(last(first).fromCache).toBe(false);
    expect(last(second).fromCache).toBe(true);
    expect(last(second).layerHash).toMatch(/\|scale:0\.\d+$/);
  });

  it('keeps main\'s key string for a pre spatial adjust at scale 1', async () => {
    const source = stepEdge({ width: 64, height: 48 }, 0, 255);
    const execution = await run(program(null, [adjust('pre-blur', BLUR)], []), source);
    expect(last(execution).layerHash).toBe(MAIN_PRE_BLUR_KEY);
  });
});

// The runner's key for that layer on main at 88a6443f50: a pre blur at scale 1 gains no suffix.
const MAIN_PRE_BLUR_KEY = '{"layer":{"id":"pre-blur","kind":"adjust","node":{"params":{"stdDevX":8,"stdDevY":8},"type":"gaussian-blur"},'
  + '"where":{"part":"band"}},"matteDigest":"d7f7701c5f89b0d81dad043b6ae2980d3bc10e6d187178cccc671d4ce10f04e5","target":"preview","v":1}';
