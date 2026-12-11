import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from './layerProgramFlow';
import {
  createLayerRenderCache,
  executeLayerProgram,
  reframeLayerProgramPermission,
} from '@/lib/automation/generalImage/layerProgramRunner';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { renderRetainedOperationFrame } from '@/lib/automation/generalImage/operationPlanRunner';
import { runSource } from '@/lib/automation/generalImage/sources';
import type { Layer, LayerProgram, PartAtlas, PixelRect, Raster, ReframeSpec, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';

// R01's shape: a contact shadow composited on a new ground, then a square frame around the product.

function photo(width: number, height: number, scale = 1): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4, sx = Math.floor(x / scale), sy = Math.floor(y / scale);
      data[p] = 70 + ((sx * 3) % 80);
      data[p + 1] = 85 + ((sy * 2) % 70);
      data[p + 2] = 100 + (((sx + sy) * 2) % 60);
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function rect(width: number, height: number, box: PixelRect): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = box.y; y < box.y + box.height; y++) mask.fill(255, y * width + box.x, y * width + box.x + box.width);
  return mask;
}

const scaleBox = (box: PixelRect, s: number): PixelRect => ({ x: box.x * s, y: box.y * s, width: box.width * s, height: box.height * s });

function atlasFor(working: Raster, native: Raster, parts: Readonly<Record<string, PixelRect>>): PartAtlas {
  const s = native.width / working.width;
  return {
    workingSize: { width: working.width, height: working.height },
    nativeSize: { width: native.width, height: native.height },
    isReliable: ref => 'part' in ref && ref.part in parts,
    listParts: () => Object.keys(parts),
    listPicks: () => [],
    getMask(ref, grid, roi) {
      if (!('part' in ref) || !(ref.part in parts)) return null;
      const size = grid === 'working' ? working : native;
      const alpha = rect(size.width, size.height, grid === 'working' ? parts[ref.part]! : scaleBox(parts[ref.part]!, s));
      if (!roi) return alpha;
      return Uint8Array.from({ length: roi.width * roi.height }, (_, i) =>
        alpha[(roi.y + Math.floor(i / roi.width)) * size.width + roi.x + (i % roi.width)]!);
    },
  };
}

const product = { x: 30, y: 14, width: 22, height: 28 };
const floor = { x: 0, y: 30, width: 96, height: 30 };
const grounding: Layer = { id: 'ground', kind: 'patch', where: { part: 'floor' },
  source: { op: 'ground-composite', params: { contact: 0.65 } }, detail: 'none' };
const squareFrame: ReframeSpec = { kind: 'frame', width: 0, height: 0, square: true, margin: 0.1, marginPixels: null, padding: [255, 255, 255] };
const program = (reframe: ReframeSpec | null, post: readonly Layer[] = [], pre: readonly Layer[] = [grounding]): LayerProgram => ({
  programId: 'r01', sourceSha256: 'a'.repeat(64), steerEpoch: 0, intent: [], queries: [], attempts: [], pre, reframe, post,
});
const GROUND = [12, 140, 30] as const;
const producer: RunSourceFn = (_source, crop, alpha, ring) => runSource({ fill: [...GROUND] }, crop, alpha, ring);

async function run(working: Raster, native: Raster, p: LayerProgram) {
  return executeLayerProgram({
    program: p, atlas: atlasFor(working, native, { product, floor }), cache: createLayerRenderCache(), target: 'preview',
    workingSource: working, resolveMatte: adaptResolveMatteForRunner(), runSource: producer,
  });
}

/** Pixels of the product interior carried through the frame, eroded by one pixel against resampling. */
function projectedInterior(source: Raster, box: PixelRect, frame: NonNullable<Awaited<ReturnType<typeof run>>['reframeFrame']>, out: Raster) {
  const inner = { x: box.x + 1, y: box.y + 1, width: box.width - 2, height: box.height - 2 };
  return reframeLayerProgramPermission({ alpha: rect(source.width, source.height, inner), size: source }, frame, out, true)!.alpha;
}

function countMismatch(a: Raster, b: Raster, mask: Uint8Array): { inside: number; mismatched: number } {
  let inside = 0, mismatched = 0;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i] !== 255) continue;
    inside++;
    if ([0, 1, 2, 3].some(c => a.data[i * 4 + c] !== b.data[i * 4 + c])) mismatched++;
  }
  return { inside, mismatched };
}

describe('ground-composite under a plain frame', () => {
  it('delivers R01 (ground-composite in pre, square frame): the product is the frame of its source pixels', async () => {
    const source = photo(96, 60);
    const execution = await run(source, source, program(squareFrame));
    expect(execution.aborted).toBe(false);
    expect(execution.raster.width).toBe(execution.raster.height);
    expect(execution.reframeFrame).not.toBeNull();
    // Pre-frame: the ground moved, the product kept its exact bytes on the source grid.
    const pre = execution.preReframeRaster!;
    const floorPixel = (55 * source.width + 5) * 4;
    expect(Array.from(pre.data.slice(floorPixel, floorPixel + 3))).toEqual([...GROUND]);
    const productMask = rect(source.width, source.height, product);
    expect(countMismatch(pre, source, productMask)).toEqual({ inside: product.width * product.height, mismatched: 0 });
    // Framed: the product interior equals the same frame applied to the untouched source.
    const framedSource = renderRetainedOperationFrame(source, execution.raster, execution.reframeFrame!);
    const projected = projectedInterior(source, product, execution.reframeFrame!, execution.raster);
    const check = countMismatch(execution.raster, framedSource, projected);
    expect(check.inside).toBeGreaterThan(200);
    expect(check.mismatched).toBe(0);
    // A framed result carries no source-grid product interior downstream.
    expect(execution.productInterior).toBeUndefined();
  });

  it('native Keep agrees with the preview at the same grid and stays product-exact at full size', async () => {
    const source = photo(96, 60);
    const execution = await run(source, source, program(squareFrame));
    const steps = buildLayerProgramOperationRaster(execution).programSteps!;
    const kept = renderLayerProgramPublication(source, steps);
    expect(kept.after.width).toBe(execution.raster.width);
    expect(kept.after.height).toBe(execution.raster.height);
    expect(Buffer.from(kept.after.data).equals(Buffer.from(execution.raster.data))).toBe(true);

    // Full size (2x native): Keep replays the same program on native pixels; the product is the frame of native.
    const native = photo(192, 120, 2);
    const scaled = await executeLayerProgram({
      program: program(squareFrame), atlas: atlasFor(source, native, { product, floor }), cache: createLayerRenderCache(),
      target: 'preview', workingSource: source, nativeSource: native, resolveMatte: adaptResolveMatteForRunner(), runSource: producer,
    });
    const full = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(scaled).programSteps!).after;
    const frame = scaled.reframeFrame!;
    const framedNative = renderRetainedOperationFrame(native, full, frame);
    const nativeCheck = countMismatch(full, framedNative, projectedInterior(native, scaleBox(product, 2), frame, full));
    expect(nativeCheck.inside).toBeGreaterThan(800);
    expect(nativeCheck.mismatched).toBe(0);
    // Same crop: the preview (frame of the working photo, drawn on the Keep grid) and Keep (frame of native) agree.
    const preview = scaled.raster;
    expect({ width: preview.width, height: preview.height }).toEqual({ width: full.width, height: full.height });
    const mask = projectedInterior(native, scaleBox(product, 2), frame, preview);
    const ground = rect(preview.width, preview.height, { x: 0, y: Math.round(preview.height * 0.75), width: preview.width, height: 4 });
    for (const [region, limit] of [[mask, 24], [ground, 0]] as const) {
      let inside = 0, worst = 0;
      for (let i = 0; i < region.length; i++) {
        if (region[i] !== 255) continue;
        inside++;
        for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(full.data[i * 4 + c]! - preview.data[i * 4 + c]!));
      }
      expect(inside).toBeGreaterThan(400);
      expect(worst).toBeLessThanOrEqual(limit);
    }
  });

  const tone: Layer = { id: 'tone', kind: 'adjust', where: { part: 'floor' }, node: { type: 'exposure', params: { exposure: 0.2 } } };
  const refused: readonly (readonly [string, ReframeSpec, readonly Layer[], readonly Layer[]])[] = [
    ['expand', { ...squareFrame, square: false, expand: { left: 4, top: 0, right: 0, bottom: 0 } } as ReframeSpec, [], [grounding]],
    ['perspective', { kind: 'perspective', width: 0, height: 0 }, [], [grounding]],
    ['post-section', squareFrame, [grounding], []],
    ['post-layers', squareFrame, [tone], [grounding]],
  ];
  it.each(refused)('still refuses ground-composite under a %s reframe', async (_label, reframe, post, pre) => {
    const source = photo(96, 60);
    await expect(run(source, source, program(reframe, post, pre))).rejects.toThrow();
  });

  it('leaves a ground-composite with no reframe on its source-grid restore path', async () => {
    const source = photo(96, 60);
    const execution = await run(source, source, program(null));
    expect(execution.productInterior?.size).toEqual({ width: 96, height: 60 });
    expect(execution.raster.width).toBe(96);
  });
});
