import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { parseLayerProgram } from './layerProgramContract';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { PartAtlas, PixelRect, Raster } from './layerProgramTypes';
import { runSource } from './sources';

const programFixture = {
  programId: 'studio-shadow',
  sourceSha256: 'a'.repeat(64),
  steerEpoch: 0,
  pre: [{
    id: 'shadow', kind: 'patch', where: { part: 'backdrop' }, protect: { part: 'neighbour' },
    source: { op: 'studio-shadow', params: { light: 'top-front', strength: 0.5 } }, detail: 'none',
  }],
  reframe: null,
  post: [],
  intent: [],
  queries: [],
  attempts: [],
};

function studio(width: number, height: number, product = true) {
  const raster: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(250) };
  const parts: Record<string, Uint8Array> = {
    product: new Uint8Array(width * height), backdrop: new Uint8Array(width * height).fill(255),
    neighbour: new Uint8Array(width * height),
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const u = x / width;
      const v = y / height;
      const interior = u >= 0.2 && u <= 0.8 && v >= 0.2 && v <= 0.56 + u * 0.15;
      if (product && interior) {
        parts.product![i] = 255;
        // Pale hardware at the base is deliberately the same colour as the backdrop.
        if (v < 0.53 + u * 0.15) raster.data.fill(90, i * 4, i * 4 + 3);
      }
      if (u > 0.32 && u < 0.38 && v > 0.62 && v < 0.71) parts.neighbour![i] = 64;
      raster.data[i * 4 + 3] = 255;
    }
  }
  return { raster, parts };
}
type Studio = ReturnType<typeof studio>;

function atlasFor(working: Studio, native: Studio): PartAtlas {
  return {
    workingSize: working.raster, nativeSize: native.raster,
    isReliable: ref => 'part' in ref && ref.part in working.parts,
    listParts: () => Object.keys(working.parts), listPicks: () => [],
    getMask(ref, grid, roi) {
      if (!('part' in ref)) return null;
      const shot = grid === 'working' ? working : native;
      const mask = shot.parts[ref.part];
      if (!mask || !roi) return mask ?? null;
      return cropMask(mask, shot.raster.width, roi);
    },
  };
}

function cropMask(mask: Uint8Array, stride: number, roi: PixelRect) {
  const result = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * stride + roi.x;
    result.set(mask.subarray(start, start + roi.width), y * roi.width);
  }
  return result;
}

async function preview(working: Studio, native: Studio, fixture = programFixture, permission?: Uint8Array) {
  const program = parseLayerProgram(fixture);
  expect(program).not.toBeNull();
  return executeLayerProgram({
    program: program!, atlas: atlasFor(working, native), workingSource: working.raster, target: 'preview',
    resolveMatte: adaptResolveMatteForRunner(), runSource, cache: createLayerRenderCache(),
    ...(permission ? { userPermissionMask: { size: native.raster, alpha: permission } } : {}),
  });
}

function checkLocks(shot: Studio, after: Raster, permission?: Uint8Array) {
  const { raster, parts } = shot;
  let changed = 0;
  let protectedChanges = 0;
  for (let i = 0; i < after.data.length; i += 4) {
    if (after.data[i] === raster.data[i] && after.data[i + 1] === raster.data[i + 1]
      && after.data[i + 2] === raster.data[i + 2] && after.data[i + 3] === raster.data[i + 3]) continue;
    if (parts.product![i / 4] || parts.neighbour![i / 4] || permission?.[i / 4] === 0
      || after.data[i + 3] !== raster.data[i + 3]) protectedChanges++;
    changed++;
  }
  expect(protectedChanges).toBe(0);
  expect(changed).toBeGreaterThan(0);
}

describe('studio shadow planner program', () => {
  it('follows an angled base and preserves product, neighbour, and permitted scope at preview and native Keep', async () => {
    const working = studio(101, 107);
    const native = studio(257, 269);
    const nativeProductDetail = 182 * native.raster.width + 126;
    const nativeProtectedDetail = 184 * native.raster.width + 130;
    native.parts.product![nativeProductDetail] = 80;
    native.parts.neighbour![nativeProtectedDetail] = 80;
    const permission = new Uint8Array(native.raster.width * native.raster.height).fill(255);
    for (let i = 0; i < permission.length; i++) {
      if (i % native.raster.width > native.raster.width * 0.72) permission[i] = 0;
    }
    const result = await preview(working, native, programFixture, permission);
    const step = buildLayerProgramOperationRaster(result).programSteps!;
    const kept = renderLayerProgramPublication(native.raster, step, permission).after;
    checkLocks(working, result.raster);
    checkLocks(native, kept, permission);
    expect(kept).toMatchObject({ width: 257, height: 269 });
    const firstShadowY = (x: number) => {
      for (let y = 55; y < result.raster.height; y++) {
        const p = (y * result.raster.width + x) * 4;
        if (result.raster.data[p]! < working.raster.data[p]!) return y;
      }
      return -1;
    };
    expect(firstShadowY(29)).toBeGreaterThan(55);
    expect(firstShadowY(65) - firstShadowY(29)).toBeGreaterThan(3);
    native.parts.product![nativeProductDetail] = 0;
    native.parts.neighbour![nativeProtectedDetail] = 0;
    const unprotected = renderLayerProgramPublication(native.raster, step, permission).after;
    expect(unprotected.data[nativeProductDetail * 4]).toBeLessThan(kept.data[nativeProductDetail * 4]!);
    expect(unprotected.data[nativeProtectedDetail * 4]).toBeLessThan(kept.data[nativeProtectedDetail * 4]!);
  });

  it('refuses a program when the photo has no product base', async () => {
    const shot = studio(101, 107, false);
    await expect(preview(shot, shot)).rejects.toMatchObject({ sourceKind: 'op:studio-shadow' });
  });
});
