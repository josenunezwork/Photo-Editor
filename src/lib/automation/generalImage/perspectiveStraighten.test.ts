import { describe, expect, it } from 'vitest';
import { perspectiveRoomFixture as grid } from '@/test/perspectiveRoomFixture';
import type { RgbaImage } from '@/lib/marketplace/types';
import { parseGeneralImageFrameTransform } from './framing';
import { renderGeneralImageFrame, warpGeneralImageFrameMask, warpGeneralImageFrameMaskOnto } from './framingRaster';
import { parseGeneralImageDeliveryGateEvaluateRequest } from './deliveryGateProtocol';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 } from './deliveryGateTypes';
import { encodeGeneralImagePixels } from './pixels';
import { applyLayerReframe, createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import { evaluateProgramMeasuredChecks, REFRAME_LAYER_ID } from './measuredVerification';
import { measurePerspectiveCorrection } from './perspectiveStraighten';
import { PERSPECTIVE_STRAIGHTEN_COPY, readPerspectiveStraightenRequest } from './perspectiveStraightenRequest';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';

const REFRAME = { kind: 'perspective', width: 0, height: 0 } as const;

function railCenters(raster: RgbaImage, row: number): number[] {
  const centers: number[] = [];
  let mass = 0, moment = 0;
  for (let col = 0; col < raster.width; col++) {
    const contrast = Math.max(0, 145 - raster.data[(row * raster.width + col) * 4]!);
    if (contrast > 0) {
      mass += contrast;
      moment += (col + 0.5) * contrast;
    } else if (mass > 0) {
      centers.push(moment / mass);
      mass = 0; moment = 0;
    }
  }
  return centers;
}

function maxMeasuredRailAngle(raster: RgbaImage): number {
  const top = Math.round(raster.height * 0.27), bottom = Math.round(raster.height * 0.72);
  const a = railCenters(raster, top), b = railCenters(raster, bottom);
  expect(a).toHaveLength(7);
  expect(b).toHaveLength(7);
  return Math.max(...a.map((x, i) => Math.abs(Math.atan2(b[i]! - x, bottom - top)))) * 180 / Math.PI;
}

describe('perspective straightening', () => {
  it('rectifies seven independently measured rails in preview and native pixels with no new transparent edge', () => {
    const source = grid();
    const native = grid(2);
    const correction = measurePerspectiveCorrection(source, native);
    expect(correction).toMatchObject({ verticalLines: 7 });
    expect(correction!.horizontalLines).toBeGreaterThanOrEqual(2);
    expect(correction!.beforeDegrees).toBeGreaterThan(5);
    expect(maxMeasuredRailAngle(source)).toBeGreaterThan(5);
    const preview = applyLayerReframe(source, REFRAME, null, 'preview', native);
    const { transform, requestedSize } = preview.frame!;
    expect(transform.perspective).toEqual(correction!.inverse);
    expect(requestedSize).toEqual(correction!.output);
    expect(preview.raster.width).toBeLessThan(requestedSize!.width);
    const kept = { ...requestedSize!, data: renderGeneralImageFrame(native, requestedSize!, transform, null) };
    const lastRows = { y: kept.height - 13, height: 13 };
    expect(renderGeneralImageFrame(native, kept, transform, null, lastRows))
      .toEqual(kept.data.slice(lastRows.y * kept.width * 4));
    for (const output of [preview.raster, kept]) {
      expect(maxMeasuredRailAngle(output)).toBeLessThan(0.5);
      expect(output.data.every((value, index) => index % 4 !== 3 || value === 255)).toBe(true);
    }
  });

  it('refuses flat, sparse and already plumb images', () => {
    const alreadyPlumb = grid(1, { projective: false });
    const loneRail = grid(1, { rails: 1 });
    const blank = { ...alreadyPlumb, data: new Uint8Array(alreadyPlumb.data.length).fill(255) };
    for (const source of [blank, loneRail, alreadyPlumb]) {
      expect(measurePerspectiveCorrection(source, source)).toBeNull();
      expect(() => applyLayerReframe(source, REFRAME, null, 'preview')).toThrow(PERSPECTIVE_STRAIGHTEN_COPY.unavailable);
    }
  });

  it('rejects projective coordinates that cross the horizon or sample outside the source', () => {
    const source = { width: 320, height: 240 };
    const raw = { source, output: source, centerX: 160, centerY: 120, scale: 1, rotation: 0 };
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [1, 0, 0, 0, 1, 0, 0, -2, 1] }, false, true)).toBeNull();
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [1, 0, 0.05, 0, 1, 0, 0, 0, 1] }, false, true)).toBeNull();
  });

  it('aligns the identity check mask with the photometric crop without admitting it as an edit mask', () => {
    const source = { width: 20, height: 20 }, output = { width: 10, height: 10 };
    const frame = { source, output, centerX: 10, centerY: 10, scale: 1, rotation: 0,
      perspective: [0.5, 0, 0.25, 0, 0.5, 0.25, 0, 0.04, 1] };
    expect(parseGeneralImageFrameTransform(frame)).toBeNull();
    const admitted = parseGeneralImageDeliveryGateEvaluateRequest({ version: GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2,
      taskId: 'perspective', sourceSha256: 'a'.repeat(64), promptsSha256: 'b'.repeat(64),
      candidate: encodeGeneralImagePixels(10, 10, new Uint8Array(400)), targetAlpha8Base64: null, frame });
    expect(admitted?.frame?.perspective).toEqual(frame.perspective);
    const alpha = new Uint8Array(400);
    alpha[0] = 255;
    alpha[10 * 20 + 10] = 255;
    const warped = warpGeneralImageFrameMask(alpha, admitted!.frame!);
    expect(warped.retained).toBe(0.5);
    expect(warped.mask[5 * 10 + 5]).toBe(255);
    expect(warped.mask.filter(Boolean)).toHaveLength(1);
    expect(() => warpGeneralImageFrameMaskOnto(alpha, admitted!.frame!, source, output, true)).toThrow();
  });

  it('verifies the measured crop dimensions and caches each native crop separately', async () => {
    const source = grid(), native = grid(2);
    const atlas: PartAtlas = { nativeSize: native, workingSize: source, getMask: () => null,
      isReliable: () => false, listPicks: () => [], listParts: () => [] };
    const program: LayerProgram = { programId: 'perspective', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [], post: [], reframe: REFRAME, queries: [], intent: [], attempts: [] };
    const cache = createLayerRenderCache();
    const execute = (nativeSize = native) => executeLayerProgram({
      program, target: 'preview', workingSource: source, cache, atlas: { ...atlas, nativeSize },
      resolveMatte: () => { throw new Error('No matte expected'); },
      runSource: () => { throw new Error('No pixel patch expected'); },
    });
    const result = await execute();
    const requestedOutputSize = result.reframeFrame!.requestedSize!;
    const measure = (after: RgbaImage) => evaluateProgramMeasuredChecks({
      program, before: source, after, nativeSourceSize: native, requestedOutputSize,
    });
    const check = `${REFRAME_LAYER_ID}:output-size`;
    expect(measure(result.raster).passedCheckIds).toContain(check);
    expect(measure({ ...result.raster, width: result.raster.width - 1 }).failedCheckIds).toContain(check);
    const cached = await execute();
    expect(cached.reframeFromCache).toBe(true);
    expect(cached.reframeFrame).toEqual(result.reframeFrame);
    const differentNative = await execute(grid(3));
    expect(differentNative.reframeFromCache).toBe(false);
    expect(differentNative.reframeFrame?.requestedSize).not.toEqual(requestedOutputSize);
  });

  it.each(['preview', 'native-keep'] as const)('rejects a selection and post-frame layers before touching the %s source', async target => {
    const source = grid();
    const original = source.data.slice();
    const atlas: PartAtlas = { nativeSize: source, workingSize: source, getMask: () => null,
      isReliable: () => false, listPicks: () => [], listParts: () => [] };
    const program: LayerProgram = { programId: 'perspective', sourceSha256: 'a'.repeat(64), steerEpoch: 0,
      pre: [], post: [], reframe: REFRAME, queries: [], intent: [], attempts: [] };
    const apply = (input: Partial<Parameters<typeof executeLayerProgram>[0]>) => executeLayerProgram({
      program, target, workingSource: source, cache: createLayerRenderCache(), atlas,
      resolveMatte: () => { throw new Error('No matte expected'); },
      runSource: () => { throw new Error('No pixel patch expected'); },
      signal: new AbortController().signal, ...input,
    });
    const result = await apply({});
    expect(result.reframeFrame?.transform.perspective).toBeDefined();
    expect(maxMeasuredRailAngle(result.raster)).toBeLessThan(0.5);
    const permission = { size: source, alpha: new Uint8Array(source.width * source.height).fill(128) };
    await expect(apply({ userPermissionMask: permission })).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
    await expect(apply({ writePermissionMask: permission })).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
    await expect(apply({ program: { ...program, post: [
      { id: 'recolour', kind: 'patch', where: { part: 'white product' }, source: { fill: [255, 0, 0] }, detail: 'none' },
    ] } })).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
    expect(source.data).toEqual(original);
  });
});

describe('perspective request routing', () => {
  it.each([
    'Straighten the tilted verticals on the wooden lockers so the locker doors stand straight up.',
    'Correct the keystoning.',
    'Please fix the perspective on this interior.',
    'Make the shelving doors upright.',
    'Make the walls and shelves upright.',
    'Straighten this photo so the vertical shelf edges are level and crop cleanly with no blank corners.',
  ])('admits %s', goal => expect(readPerspectiveStraightenRequest(goal)).toBe('crop'));

  it.each([
    'Remove the vertical lines on the locker.',
    'Remove the vertical sticker along the door.',
    'Brighten this product and keep everything else.',
    'Straighten the horizon.',
    'Make this perspective more dramatic.',
    'Don’t straighten the tilted verticals.',
  ])('leaves the existing route for %s', goal => expect(readPerspectiveStraightenRequest(goal)).toBeNull());

  it.each([
    'Fix the keystone without cropping.',
    'Correct the perspective by 2°.',
    'Straighten these verticals. Remove the logo.',
    'Straighten only the vertical lines in the cabinet.',
    'Fix the perspective while preserving the label.',
    'Straighten the leaning shelves without touching the neighboring products.',
    'Lift shadows, then fix the perspective, the shelves and remove the sign that is leaning.',
    'Fix the perspective and blur the background, and brighten the photo.',
    'Correct the keystoning and defocus the backdrop.',
    'Straighten the verticals and soften the background, then lift shadows.',
  ])('refuses an unsupported scope for %s', goal => expect(readPerspectiveStraightenRequest(goal)).toBe('unsupported-scope'));

  it.each([
    ['Correct the perspective and brighten the image.', { kind: 'tone', position: 'post' }],
    ['Straighten the verticals and gently brighten the photo.', { kind: 'tone', position: 'post' }],
    ['Lift shadows, then correct the keystoning.', { kind: 'tone', position: 'pre' }],
    ['Lift shadows, then fix the perspective, the shelves are leaning.', { kind: 'tone', position: 'pre' }],
    ['Align the vertical edges. Crop to 1200 × 900 px.', { kind: 'output-crop', width: 1200, height: 900 }],
  ])('accounts for both actions in %s', (goal, expected) => expect(readPerspectiveStraightenRequest(goal)).toEqual(expected));
});
