import { describe, expect, it } from 'vitest';
import { createSceneModelQueryResolver, runLayerProgramFlow } from './layerProgramFlow';
import { buildLayerProgramOperationRaster, renderNativeLayerProgramPublication } from '@/lib/automation/generalImage/layerProgramKeep';
import { layerStructuralLineConstraint } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, NormRect, PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { NORM_RECT_GRID } from '@/lib/automation/generalImage/measuredVerification';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { synthesizeVerdict } from '@/lib/automation/generalImage/reviewContract';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { runSourceWithContext } from '@/lib/automation/generalImage/sources/runSource';

function pxToNorm(box: PixelRect, width: number, height: number): NormRect {
  return {
    left: Math.floor((box.x / width) * NORM_RECT_GRID),
    top: Math.floor((box.y / height) * NORM_RECT_GRID),
    right: Math.ceil(((box.x + box.width) / width) * NORM_RECT_GRID),
    bottom: Math.ceil(((box.y + box.height) / height) * NORM_RECT_GRID),
  };
}

function makeLockerDoorFixture(scale = 1): {
  readonly clean: Raster;
  readonly scratched: Raster;
  readonly gapMask: Uint8Array;
  readonly scratchMask: Uint8Array;
  readonly nearBox: PixelRect;
} {
  const width = 180 * scale;
  const height = 140 * scale;
  const cleanData = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    cleanData[o] = 172;
    cleanData[o + 1] = 172;
    cleanData[o + 2] = 170;
    cleanData[o + 3] = 255;
  }

  const gapMask = new Uint8Array(width * height);
  const gapY0 = 46 * scale;
  const gapY1 = 48 * scale;
  for (let y = gapY0; y < gapY1; y++) {
    for (let x = 10 * scale; x < 170 * scale; x++) {
      const idx = y * width + x;
      const o = idx * 4;
      cleanData[o] = 64;
      cleanData[o + 1] = 64;
      cleanData[o + 2] = 64;
      gapMask[idx] = 255;
    }
  }

  const scratchedData = cleanData.slice();
  const scratchMask = new Uint8Array(width * height);
  for (let y = 51 * scale; y < 54 * scale; y++) {
    for (let x = 58 * scale; x < 122 * scale; x++) {
      const idx = y * width + x;
      const o = idx * 4;
      scratchedData[o] = 242;
      scratchedData[o + 1] = 242;
      scratchedData[o + 2] = 240;
      scratchMask[idx] = 255;
    }
  }

  return {
    clean: { width, height, data: cleanData },
    scratched: { width, height, data: scratchedData },
    gapMask,
    scratchMask,
    nearBox: { x: 48 * scale, y: 40 * scale, width: 84 * scale, height: 22 * scale },
  };
}

function maskDiffStats(a: Raster, b: Raster, mask: Uint8Array): { mae: number; maxDelta: number; changedPx: number } {
  let sum = 0;
  let count = 0;
  let maxDelta = 0;
  let changedPx = 0;
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    const o = i * 4;
    const d = (Math.abs(a.data[o]! - b.data[o]!) + Math.abs(a.data[o + 1]! - b.data[o + 1]!) + Math.abs(a.data[o + 2]! - b.data[o + 2]!)) / 3;
    sum += d;
    if (d > maxDelta) maxDelta = d;
    if (d > 0) changedPx++;
    count++;
  }
  return { mae: count ? sum / count : 0, maxDelta, changedPx };
}

function makeWireScene(width: number, height: number) {
  const size = { width, height };
  return {
    working: size,
    native: size,
    backdrop: 'plain' as const,
    subject: null,
    tilt: null,
    corners: [],
    parts: [],
    logoReference: false,
    upscale: false,
    inpaintDonorAvailable: true as const,
  };
}

describe('layerProgramFlow structural line protection', () => {
  it('leaves first-pass default removal goals untouched by follow-up structural constraints', () => {
    const firstPassProgram: LayerProgram = {
      programId: 'default-r04',
      sourceSha256: '0'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'i1', layerId: 'remove-tag', say: 'Remove the green price tag covering the wood door seam. Keep the grain and the seams as they were.' }],
      queries: [],
      pre: [{
        id: 'remove-tag',
        kind: 'patch',
        where: { part: 'price-tag' },
        source: { inpaint: 'donor' },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };
    expect(layerStructuralLineConstraint(firstPassProgram, firstPassProgram.pre[0]!)).toBeNull();
  });

  it('protects an adjacent door gap line on first pass, on follow-up protect diff, on intent-only diff, and at 2x native Keep', async () => {
    const working = makeLockerDoorFixture(1);
    const native = makeLockerDoorFixture(2);
    const { width, height } = working.scratched;
    const near = pxToNorm(working.nearBox, width, height);
    const signal = new AbortController().signal;

    const encoded = encodeGeneralImagePixels(width, height, working.scratched.data)!;
    const sceneModel = buildTier0SceneModel({
      pixels: encoded,
      nativeSize: { width: native.scratched.width, height: native.scratched.height },
      documentRevision: 'test-locker-flow',
    })!;
    const atlas = sceneModel.toPartAtlas();
    const groundQuery = createSceneModelQueryResolver(sceneModel);
    const wireScene = {
      ...makeWireScene(width, height),
      native: { width: native.scratched.width, height: native.scratched.height },
    };

    const firstProgram: LayerProgram = {
      programId: 'locker-scratch-test',
      sourceSha256: '1'.repeat(64),
      steerEpoch: 0,
      intent: [{ id: 'intent-scratch', layerId: 'fix-scratch', say: 'Fix the scratch on the locker door.' }],
      queries: [{ id: 'scratch-mark', query: { kind: 'mark-stroke', near } }],
      pre: [{
        id: 'fix-scratch',
        kind: 'patch',
        where: { part: 'scratch-mark' },
        source: { inpaint: 'donor' },
        detail: 'none',
      }],
      reframe: null,
      post: [],
      attempts: [],
    };

    // 1. First-pass repair removes the scratch while keeping 0 pixels changed on the door gap line.
    const first = await runLayerProgramFlow({
      programId: firstProgram.programId,
      sourceSha256: firstProgram.sourceSha256,
      goal: 'fix the scratch',
      existingProgram: firstProgram,
      workingSource: working.scratched,
      nativeSource: native.scratched,
      scene: wireScene,
      atlas,
      pace: 'until-complete',
      imageServicesAllowed: false,
      sharePreviews: false,
      steerEpoch: 0,
      isSteerEpochCurrent: () => true,
      signal,
      runSource: (source, crop, alpha, ring, stage) =>
        runSourceWithContext(source, crop, alpha, ring, { fullPhoto: stage?.raster }),
      groundQuery,
      propose: async () => null,
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });
    expect(first.status).toBe('completed');
    if (first.status !== 'completed') return;
    const beforeScratch = maskDiffStats(working.scratched, working.clean, working.scratchMask);
    const firstScratch = maskDiffStats(first.execution.raster, working.clean, working.scratchMask);
    const firstGap = maskDiffStats(first.execution.raster, working.clean, working.gapMask);
    expect(firstScratch.mae).toBeLessThan(beforeScratch.mae * 0.2);
    expect(firstGap.changedPx).toBe(0);

    // 2. Follow-up with explicit `protect: { part: 'door-frame-lines' }` (unboxed find query!).
    const followProtect = await runLayerProgramFlow({
      programId: firstProgram.programId,
      sourceSha256: firstProgram.sourceSha256,
      goal: 'fix the scratch',
      existingProgram: first.program,
      steerDirection: 'Too far, back off. Keep the door frame lines.',
      workingSource: working.scratched,
      nativeSource: native.scratched,
      scene: wireScene,
      atlas,
      pace: 'until-complete',
      imageServicesAllowed: false,
      sharePreviews: false,
      steerEpoch: 1,
      isSteerEpochCurrent: () => true,
      signal,
      runSource: (source, crop, alpha, ring, stage) =>
        runSourceWithContext(source, crop, alpha, ring, { fullPhoto: stage?.raster }),
      groundQuery,
      propose: async (ctx) => {
        if (ctx.mode !== 'diff') return null;
        return {
          kind: 'layer-program-diff',
          intent: [{ id: 'intent-scratch', layerId: 'fix-scratch', say: 'Fix only the scratch; keep the door frame lines.' }],
          queries: [{ id: 'door-frame-lines', query: { kind: 'find', noun: 'door frame lines', count: 'all' } }],
          removeLayerIds: [],
          upsertPre: [{
            id: 'fix-scratch',
            kind: 'patch',
            where: { part: 'scratch-mark' },
            protect: { part: 'door-frame-lines' },
            source: { inpaint: 'donor' },
            detail: 'none',
          }],
          keepReframe: true,
          reframe: null,
          upsertPost: [],
          summary: 'Protect the door frame lines while fixing the scratch.',
        };
      },
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });
    expect(followProtect.status).toBe('completed');
    if (followProtect.status !== 'completed') return;
    expect(maskDiffStats(followProtect.execution.raster, working.clean, working.scratchMask).mae)
      .toBeLessThan(beforeScratch.mae * 0.2);
    expect(maskDiffStats(followProtect.execution.raster, working.clean, working.gapMask).changedPx).toBe(0);

    // 2x native Keep publication must also keep 0 pixels changed on the door gap line.
    const keepProtectSteps = buildLayerProgramOperationRaster(followProtect.execution).programSteps ?? [];
    const keptProtect = await renderNativeLayerProgramPublication(native.scratched, keepProtectSteps, signal);
    expect(maskDiffStats(keptProtect.after, native.clean, native.gapMask).changedPx).toBe(0);

    // 3. Follow-up where planner rewrites intent WITHOUT a `protect` part, even on a loose mask
    //    that directly covers BOTH the scratch AND the door gap line! Host constraint must still protect the gap line.
    const looseMask = new Uint8Array(width * height);
    for (let y = working.nearBox.y; y < working.nearBox.y + working.nearBox.height; y++) {
      looseMask.fill(255, y * width + working.nearBox.x, y * width + working.nearBox.x + working.nearBox.width);
    }
    const baseAtlas = sceneModel.toPartAtlas();
    const looseAtlas: typeof baseAtlas = {
      ...baseAtlas,
      getMask: (ref, grid, roi) => {
        if ('part' in ref && ref.part === 'loose-scratch-area') {
          const targetSize = grid === 'native-roi' ? baseAtlas.nativeSize : baseAtlas.workingSize;
          const rx = roi?.x ?? 0;
          const ry = roi?.y ?? 0;
          const rw = roi?.width ?? targetSize.width;
          const rh = roi?.height ?? targetSize.height;
          const out = new Uint8Array(rw * rh);
          const sx = width / targetSize.width;
          const sy = height / targetSize.height;
          for (let y = 0; y < rh; y++) {
            const wy = Math.min(height - 1, Math.floor((ry + y) * sy));
            for (let x = 0; x < rw; x++) {
              const wx = Math.min(width - 1, Math.floor((rx + x) * sx));
              out[y * rw + x] = looseMask[wy * width + wx]!;
            }
          }
          return out;
        }
        return baseAtlas.getMask(ref, grid, roi);
      },
      isReliable: (ref) => ('part' in ref && ref.part === 'loose-scratch-area') || baseAtlas.isReliable(ref),
      listParts: () => Object.freeze([...baseAtlas.listParts(), 'loose-scratch-area']),
    };

    const looseWireScene = {
      ...wireScene,
      parts: [{
        id: 'loose-scratch-area',
        kind: 'mark',
        label: 'loose scratch area',
        box: near,
        coverage: 0.08,
        dominantRgb: [180, 180, 180] as readonly [number, number, number],
        reliable: true,
      }],
    };
    const followIntentOnly = await runLayerProgramFlow({
      programId: firstProgram.programId,
      sourceSha256: firstProgram.sourceSha256,
      goal: 'fix the scratch',
      existingProgram: first.program,
      steerDirection: 'Too far, back off. Keep the door frame lines.',
      workingSource: working.scratched,
      nativeSource: native.scratched,
      scene: looseWireScene,
      atlas: looseAtlas,
      pace: 'until-complete',
      imageServicesAllowed: false,
      sharePreviews: false,
      steerEpoch: 2,
      isSteerEpochCurrent: () => true,
      signal,
      runSource: (source, crop, alpha, ring, stage) =>
        runSourceWithContext(source, crop, alpha, ring, { fullPhoto: stage?.raster }),
      groundQuery,
      propose: async (ctx) => {
        if (ctx.mode !== 'diff') return null;
        return {
          kind: 'layer-program-diff',
          intent: [{ id: 'intent-scratch', layerId: 'fix-scratch', say: 'Fix only the scratch and keep the door frame lines.' }],
          queries: [],
          removeLayerIds: [],
          upsertPre: [{
            id: 'fix-scratch',
            kind: 'patch',
            where: { part: 'loose-scratch-area' },
            source: { inpaint: 'donor' },
            detail: 'none',
          }],
          keepReframe: true,
          reframe: null,
          upsertPost: [],
          summary: 'Back off and keep the door frame lines.',
        };
      },
      review: async () => synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] }),
    });
    expect(followIntentOnly.status).toBe('completed');
    if (followIntentOnly.status !== 'completed') return;
    expect(maskDiffStats(followIntentOnly.execution.raster, working.clean, working.scratchMask).mae)
      .toBeLessThan(beforeScratch.mae * 0.25);
    expect(maskDiffStats(followIntentOnly.execution.raster, working.clean, working.gapMask).changedPx).toBe(0);

    // 2x native Keep publication for intent-only follow-up must also protect the door gap line at native resolution!
    const keepIntentSteps = buildLayerProgramOperationRaster(followIntentOnly.execution).programSteps ?? [];
    const keptIntent = await renderNativeLayerProgramPublication(native.scratched, keepIntentSteps, signal);
    expect(maskDiffStats(keptIntent.after, native.clean, native.gapMask).changedPx).toBe(0);
  });
});
