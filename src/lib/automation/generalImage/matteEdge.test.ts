import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, MatteExpr, PartAtlas, Raster, Rgb, Source } from './layerProgramTypes';
import { renderSilhouetteCutout } from './matteEdge';
import { runSource } from './sources';

const foreground: Rgb = [39, 91, 172];
const oldBackdrop: Rgb = [212, 197, 160];
const newBackdrop: Rgb = [25, 160, 84];
const foregroundRef = { part: 'product' } as const;

function blend(a: number, backdrop = oldBackdrop): number[] {
  return foreground.map((value, c) => encodeLinear(a * SRGB8_TO_LINEAR[value]! + (1 - a) * SRGB8_TO_LINEAR[backdrop[c]!]!));
}

function scene(scale: number): Raster {
  const width = 32 * scale, height = 16 * scale;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const a = x < 12 * scale ? 0 : x === 12 * scale ? 0.5 : x < 24 * scale ? 1 : 0;
      data.set([...blend(a), 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function pixel(raster: Raster, x: number): number[] {
  return Array.from(raster.data.subarray(x * 4, x * 4 + 4));
}

const working = scene(1);
const native = scene(4);
const productMask = new Uint8Array(working.width * working.height);
const hardwareMask = new Uint8Array(productMask.length);
const rimProtection = new Uint8Array(productMask.length);
for (let y = 0; y < working.height; y++) {
  productMask.fill(255, y * working.width + 11, y * working.width + 24);
  productMask[y * working.width + 10] = 20;
  hardwareMask[y * working.width + 17] = 255;
  rimProtection[y * working.width + 11] = 255;
}
const atlas: PartAtlas = {
  workingSize: working, nativeSize: native,
  getMask: ref => 'part' in ref && ref.part === 'hardware' ? hardwareMask
    : 'part' in ref && ref.part === 'rim' ? rimProtection : productMask,
  isReliable: () => true, listParts: () => ['product', 'hardware', 'rim'], listPicks: () => [1],
};

function render(source: Source, userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Raster }>, protect?: MatteExpr) {
  const program: LayerProgram = {
    programId: 'cutout', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], reframe: null, post: [],
    pre: [{ id: 'backdrop', kind: 'patch', where: { not: foregroundRef }, source, detail: 'none', protect }],
  };
  return executeLayerProgram({ program, atlas, workingSource: working, userPermissionMask, cache: createLayerRenderCache(), target: 'preview',
    resolveMatte: adaptResolveMatteForRunner(), runSource });
}

function expectPixelNear(observed: number[], expected: number[]) {
  expect(observed).toHaveLength(expected.length);
  for (const [c, value] of observed.entries()) expect(Math.abs(value - expected[c]!)).toBeLessThanOrEqual(3);
}

describe('grounded silhouette cutout', () => {
  it.each([
    [{ fill: newBackdrop }, newBackdrop],
    [{ fill: 'transparent' }, null],
    [{ op: 'cutout-background', params: { mode: 'transparent' } }, null],
    [{ op: 'replace-background', params: { targetRgb: newBackdrop } }, newBackdrop],
  ] satisfies readonly [Source, Rgb | null][])('unmixes %j once before compositing at preview and native size', async (source, backdrop) => {
    const draft = await render(source);
    const retained = buildLayerProgramOperationRaster(draft, 4);
    const replay = retained.programSteps!;
    expect(renderLayerProgramPublication(working, replay).after.data).toEqual(draft.raster.data);
    for (const [raster, scale] of [[draft.raster, 1], [renderLayerProgramPublication(native, replay).after, 4]] as const) {
      expectPixelNear(pixel(raster, 12 * scale), backdrop ? [...blend(0.5, backdrop), 255] : [...foreground, 128]);
      expect(pixel(raster, 12 * scale - 1)).toEqual(backdrop ? [...backdrop, 255] : [0, 0, 0, 0]);
      expect(pixel(raster, 18 * scale)).toEqual([...foreground, 255]);
    }
  });

  it('preserves protected pixels and clamps publication even when a native permission arrives after preview', async () => {
    const source: Source = { fill: newBackdrop };
    const allowed = new Uint8Array(working.width * working.height);
    allowed[0] = 255;
    const bounded = await render(source, { alpha: allowed, size: working });
    expect(bounded.retainedPatches[0]?.nativeReplay?.kind).not.toBe('silhouette');
    expect(bounded.raster.data.subarray(4)).toEqual(working.data.subarray(4));

    const draft = await render(source);
    const permission = new Uint8Array(native.width * native.height);
    permission[0] = 255;
    const kept = renderLayerProgramPublication(native, buildLayerProgramOperationRaster(draft).programSteps!, permission).after;
    expect(pixel(kept, 0)).toEqual([...newBackdrop, 255]);
    expect(kept.data.subarray(4)).toEqual(native.data.subarray(4));
  });

  it('fits through a duplicate subject protection and interior hardware while preserving separately protected rim pixels', async () => {
    const source: Source = { fill: newBackdrop };
    const redundant = await render(source, undefined, { union: [foregroundRef, { part: 'hardware' }] });
    expect(redundant.retainedPatches[0]?.nativeReplay?.kind).toBe('silhouette');
    expect(pixel(redundant.raster, 11)).toEqual([...newBackdrop, 255]);
    expect(pixel(redundant.raster, 17)).toEqual([...foreground, 255]);

    const protectedRim = await render(source, undefined, { union: [foregroundRef, { part: 'rim' }] });
    expect(protectedRim.retainedPatches[0]?.nativeReplay?.kind).not.toBe('silhouette');
    expect(pixel(protectedRim.raster, 11)).toEqual(pixel(working, 11));
  });

  it('does not edit a fitted rim pixel outside the admitted band', () => {
    const alpha = Uint8Array.from(productMask, a => 255 - a);
    const crop = { ...working, roi: { ...working, x: 0, y: 0 } };
    const denied = renderSilhouetteCutout(crop, alpha, new Uint8Array(alpha.length), newBackdrop, 1, 1);
    const admitted = renderSilhouetteCutout(crop, alpha, new Uint8Array(alpha.length).fill(255), newBackdrop, 1, 1);
    expect(pixel(denied.patch, 11)).toEqual(pixel(working, 11));
    expect(pixel(admitted.patch, 11)).toEqual([...newBackdrop, 255]);
  });

  it('retains a low-coverage edge when its colour fits the foreground and backdrop', () => {
    const alpha = Uint8Array.from(productMask, a => 255 - a);
    const data = working.data.slice();
    data.set([...blend(0.11), 255], 12 * 4);
    const crop = { ...working, data, roi: { ...working, x: 0, y: 0 } };
    const cutout = renderSilhouetteCutout(crop, alpha, new Uint8Array(alpha.length).fill(255), null, 1, 1);
    expectPixelNear(pixel(cutout.patch, 12), [...foreground, 28]);
  });

  it('rejects chroma ringing on a continuous neutral backdrop without mistaking it for foreground coverage', () => {
    const alpha = Uint8Array.from(productMask, a => 255 - a);
    const data = working.data.slice();
    for (let i = 0; i < alpha.length; i++) {
      const x = i % working.width;
      if (x < 12 || x >= 24) data.set([246, 246, 246, 255], i * 4);
    }
    data.set([245, 247, 214, 255], 11 * 4);
    const crop = { ...working, data, roi: { ...working, x: 0, y: 0 } };
    const cutout = renderSilhouetteCutout(crop, alpha, new Uint8Array(alpha.length).fill(255), null, 1, 1);
    expect(pixel(cutout.patch, 11)[3]).toBeLessThanOrEqual(7);
    expect(pixel(cutout.patch, 18)).toEqual([...foreground, 255]);
  });

  it('finds the backdrop beyond a widened native transition strip', () => {
    const alpha = new Uint8Array(native.width * native.height);
    const band = new Uint8Array(alpha.length);
    for (let i = 0; i < alpha.length; i++) {
      const x = i % native.width;
      alpha[i] = Math.max(0, Math.min(255, Math.round(255 * (44 - x) / 20)));
      if (x >= 32 && x <= 48) band[i] = 255;
    }
    const crop = { ...native, roi: { ...native, x: 0, y: 0 } };
    const cutout = renderSilhouetteCutout(crop, alpha, band, null, 1, 4);
    expectPixelNear(pixel(cutout.patch, 48), [...foreground, 128]);
    expect(pixel(cutout.patch, 47)).toEqual([0, 0, 0, 0]);
  });
});
