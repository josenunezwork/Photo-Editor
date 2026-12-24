import { describe, expect, it } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { buildLayerProgramOperationRaster, renderLayerProgramPublication } from './layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import type { LayerProgram, Raster } from './layerProgramTypes';
import { encodeGeneralImagePixels } from './pixels';
import { buildTier0SceneModel, pixelBoxToNormalizedBox, type SceneModelTools } from './sceneModel';
import { fillMatchRing } from './sources/fillSource';

function makeShadedProductPhoto(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const v = Math.max(0, Math.min(255, Math.round(105 + 0.16 * x + 0.1 * y)));
      data.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function upscale2x(raster: Raster): Raster {
  const width = raster.width * 2;
  const height = raster.height * 2;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const src = ((y >> 1) * raster.width + (x >> 1)) * 4;
      data.set(raster.data.subarray(src, src + 4), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function drawStrokes(
  raster: Raster,
  startX: number,
  startY: number,
  rgb: readonly [number, number, number],
  opacity: number,
): Uint8Array {
  const mask = new Uint8Array(raster.width * raster.height);
  let left = startX;
  for (const letter of ['H', 'E', 'L', 'L', 'O']) {
    for (let r = 0; r < 20; r += 1) {
      for (let c = 0; c < 14; c += 1) {
        const on = c < 3
          || (letter === 'H' && (c >= 11 || (r >= 8 && r < 11)))
          || (letter === 'E' && (r < 3 || (r >= 8 && r < 11) || r >= 17))
          || (letter === 'L' && r >= 17)
          || (letter === 'O' && (c >= 11 || r < 3 || r >= 17));
        if (!on) continue;
        const idx = (startY + r) * raster.width + left + c;
        const o = idx * 4;
        for (let ch = 0; ch < 3; ch += 1) {
          raster.data[o + ch] = Math.round(raster.data[o + ch]! * (1 - opacity) + rgb[ch]! * opacity);
        }
        mask[idx] = 255;
      }
    }
    left += 19;
  }
  return mask;
}

function countProtectedChanges(before: Raster, after: Raster, protectedMask: Uint8Array): number {
  let changes = 0;
  for (let i = 0; i < protectedMask.length; i += 1) {
    if (!protectedMask[i]) continue;
    const o = i * 4;
    if (before.data[o] !== after.data[o] || before.data[o + 1] !== after.data[o + 1] || before.data[o + 2] !== after.data[o + 2]) {
      changes += 1;
    }
  }
  return changes;
}

describe('SceneModelBuilder unseeded neutral grounding & adversarial neighbour safety', () => {
  it('grounds unseeded semi-transparent neutral overlay text via ensurePart when chroma seeds are absent with 0 exterior writes at preview and native Keep', async () => {
    const working = makeShadedProductPhoto(260, 160);
    drawStrokes(working, 64, 66, [246, 246, 246], 0.45);
    const native = upscale2x(working);
    const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: 'b07-unseeded-neutral' })!;

    const permission = new Uint8Array(working.width * working.height);
    for (let y = 54; y < 98; y += 1) permission.fill(255, y * working.width + 52, y * working.width + 172);
    const parts = await scene.ensurePart({
      kind: 'overlay-text',
      texts: ['Remove the watermark'],
      permissionMask: permission,
    });
    expect(parts).toHaveLength(1);
    expect(parts[0]!.provenance).toBe('tier1-mark-stroke');
    expect(parts[0]!.metadata?.neutralOverlay).toBe(true);

    const program: LayerProgram = {
      programId: 'b07-unseeded',
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      attempts: [],
      queries: [],
      reframe: null,
      post: [],
      intent: [{ id: 'goal', layerId: 'remove', say: 'Remove the watermark.' }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'text:overlay' }, source: { fill: 'match-ring' }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program,
      atlas: scene.toPartAtlas(native),
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: working,
      goal: 'Remove the watermark.',
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, band) => fillMatchRing(crop, alpha, band),
    });
    const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(native, steps).after;

    const outsideWorking = Uint8Array.from(permission, v => (v === 0 ? 255 : 0));
    const outsideNative = new Uint8Array(native.width * native.height);
    for (let y = 0; y < native.height; y += 1) {
      for (let x = 0; x < native.width; x += 1) {
        if (!permission[(y >> 1) * working.width + (x >> 1)]) outsideNative[y * native.width + x] = 255;
      }
    }
    expect(countProtectedChanges(working, execution.raster, outsideWorking)).toBe(0);
    expect(countProtectedChanges(native, kept, outsideNative)).toBe(0);
  });

  it('grounds explicit embossed neutral text via find query while keeping adjacent dark hardware and same-colour product neighbours at 0 writes in preview and native Keep', async () => {
    const working = makeShadedProductPhoto(260, 160);
    // Plant embossed neutral strokes in [60..146, 62..84] plus an adjacent dark lock outside the near box.
    drawStrokes(working, 64, 64, [32, 32, 32], 0.5);
    drawStrokes(working, 66, 62, [248, 248, 248], 0.6);
    const protectedLock = new Uint8Array(working.width * working.height);
    for (let y = 62; y < 86; y += 1) {
      for (let x = 166; x < 182; x += 1) {
        working.data.set([20, 20, 20, 255], (y * working.width + x) * 4);
        protectedLock[y * working.width + x] = 255;
      }
    }
    const native = upscale2x(working);
    const protectedLockNative = new Uint8Array(native.width * native.height);
    for (let y = 0; y < native.height; y += 1) {
      for (let x = 0; x < native.width; x += 1) {
        if (protectedLock[(y >> 1) * working.width + (x >> 1)]) protectedLockNative[y * native.width + x] = 255;
      }
    }

    const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: native, documentRevision: 'b07-embossed-find' })!;
    const near = pixelBoxToNormalizedBox({ x: 54, y: 52, width: 108, height: 42 }, working);
    const grounded = await scene.groundPartQuery('emboss', { kind: 'find', noun: 'embossed text', count: 'one', near });
    expect(grounded.status).toBe('resolved');
    if (grounded.status !== 'resolved') return;
    expect(grounded.parts[0]!.metadata?.neutralOverlay).toBe(true);

    const program: LayerProgram = {
      programId: 'b07-emboss',
      sourceSha256: 'c'.repeat(64),
      steerEpoch: 0,
      attempts: [],
      queries: [],
      reframe: null,
      post: [],
      intent: [{ id: 'goal', layerId: 'remove', say: 'Remove the embossed text.' }],
      pre: [{ id: 'remove', kind: 'patch', where: { part: 'emboss' }, source: { fill: 'match-ring' }, detail: 'none' }],
    };
    const execution = await executeLayerProgram({
      program,
      atlas: scene.toPartAtlas(native),
      cache: createLayerRenderCache(),
      target: 'preview',
      workingSource: working,
      goal: 'Remove the embossed text.',
      resolveMatte: adaptResolveMatteForRunner(),
      runSource: (_source, crop, alpha, band) => fillMatchRing(crop, alpha, band),
    });
    const steps = buildLayerProgramOperationRaster(execution).programSteps ?? [];
    const kept = renderLayerProgramPublication(native, steps).after;

    expect(countProtectedChanges(working, execution.raster, protectedLock)).toBe(0);
    expect(countProtectedChanges(native, kept, protectedLockNative)).toBe(0);
  });

  it('refuses a saturated chromatic wordmark on unseeded neutral ensurePart and excludes a dark lock inside a <= 4 px red-stroke gap', async () => {
    const working = makeShadedProductPhoto(240, 140);
    drawStrokes(working, 56, 56, [20, 65, 225], 1.0);
    const pixels = encodeGeneralImagePixels(working.width, working.height, working.data)!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: working, documentRevision: 'b07-reject-blue' })!;
    const perm = new Uint8Array(working.width * working.height);
    for (let y = 46; y < 86; y += 1) perm.fill(255, y * working.width + 46, y * working.width + 162);
    const ensured = await scene.ensurePart({
      kind: 'overlay-text',
      texts: ['Remove the watermark'],
      permissionMask: perm,
    });
    expect(ensured).toEqual([]);

    // Red strokes flanking a 3 px dark stamped lock: lock pixels stay out of grounded markCore.
    const lockPhoto = makeShadedProductPhoto(120, 80);
    const lockMask = new Uint8Array(120 * 80);
    for (let y = 26; y < 44; y += 1) {
      for (let x = 30; x < 42; x += 1) lockPhoto.data.set([220, 28, 32, 255], (y * 120 + x) * 4);
      for (let x = 42; x < 45; x += 1) {
        lockPhoto.data.set([18, 18, 18, 255], (y * 120 + x) * 4);
        lockMask[y * 120 + x] = 255;
      }
      for (let x = 45; x < 57; x += 1) lockPhoto.data.set([220, 28, 32, 255], (y * 120 + x) * 4);
    }
    const lockPixels = encodeGeneralImagePixels(120, 80, lockPhoto.data)!;
    const lockScene = buildTier0SceneModel({ pixels: lockPixels, nativeSize: lockPhoto, documentRevision: 'b07-dark-lock' })!;
    const lockNear = pixelBoxToNormalizedBox({ x: 24, y: 20, width: 42, height: 32 }, lockPhoto);
    const grounded = await lockScene.groundPartQuery('red-mark', { kind: 'find', noun: 'red overlay text', count: 'one', near: lockNear });
    expect(grounded.status).toBe('resolved');
    if (grounded.status === 'resolved') {
      const core = grounded.parts[0]!.markCore!;
      let lockCoreHits = 0;
      for (let i = 0; i < lockMask.length; i += 1) if (lockMask[i] && core[i]! >= 128) lockCoreHits += 1;
      expect(lockCoreHits).toBe(0);
    }
  });
});

// The planner that repairs the edit reads this answer, and the person does too.
describe('the answer to a query for the marked area', () => {
  const size = { width: 8, height: 8 };
  const answerWith = async (tools: SceneModelTools) => {
    const pixels = encodeGeneralImagePixels(8, 8, new Uint8Array(8 * 8 * 4).fill(255))!;
    const scene = buildTier0SceneModel({ pixels, nativeSize: size, documentRevision: 'marked-area', tools })!;
    const answer = await scene.groundPartQuery('q1', { kind: 'person-selection', regionKey: 'marked-area' });
    return answer.status === 'missing' ? answer.reason : answer.status;
  };
  /** A mark that covers the first `pixels` pixels. */
  const mark = (pixels: number) => async () => ({ ...size, alpha: new Uint8Array(8 * 8).fill(255, 0, pixels), score: 1, scoreKind: 'predicted-iou' as const });

  // Every follow-up turn offers the query, so a planner can ask it of a photo nobody marked.
  it('is unchanged on a photo nobody marked', async () => {
    expect(await answerWith({})).toBe('Couldn\u2019t select the person on this device.');
  });

  it('never denies a mark that points at an object to remove, which comes without an area', async () => {
    expect(await answerWith({ resolveRemovalSeed: mark(9) })).not.toMatch(/\bno area\b|\bnot marked\b|\bperson\b/iu);
  });

  it('is the marked area down to one pixel, and says that an empty one is empty', async () => {
    expect(await answerWith({ resolvePersonSelection: mark(1) })).toBe('resolved');
    expect(await answerWith({ resolvePersonSelection: mark(0) })).toMatch(/\bempty\b/u);
  });
});
