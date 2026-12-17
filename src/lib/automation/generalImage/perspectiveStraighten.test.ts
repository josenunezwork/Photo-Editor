import { describe, expect, it } from 'vitest';
import { perspectiveRoomFixture as grid } from '@/test/perspectiveRoomFixture';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { applyHomography, invertHomography } from '@/lib/homography';
import type { RgbaImage } from '@/lib/marketplace/types';
import { parseGeneralImageFrameTransform } from './framing';
import { renderGeneralImageFrame, warpGeneralImageFrameMask, warpGeneralImageFrameMaskOnto } from './framingRaster';
import { parseGeneralImageDeliveryGateEvaluateRequest } from './deliveryGateProtocol';
import { GENERAL_IMAGE_DELIVERY_GATE_SCHEMA_V2 } from './deliveryGateTypes';
import { encodeGeneralImagePixels } from './pixels';
import { applyLayerReframe, createLayerRenderCache, executeLayerProgram } from './layerProgramRunner';
import { evaluateProgramMeasuredChecks, REFRAME_LAYER_ID } from './measuredVerification';
import { measurePerspectiveCorrection, planFullViewPerspectiveFrame } from './perspectiveStraighten';
import { PERSPECTIVE_STRAIGHTEN_COPY, readPerspectiveStraightenRequest } from './perspectiveStraightenRequest';
import type { LayerProgram, PartAtlas } from './layerProgramTypes';

const REFRAME = { kind: 'perspective', width: 0, height: 0 } as const;

function railCenters(raster: RgbaImage, row: number): number[] {
  const centers: number[] = [];
  let mass = 0, moment = 0;
  for (let col = 0; col < raster.width; col++) {
    const offset = (row * raster.width + col) * 4;
    const contrast = raster.data[offset + 3] === 255 ? Math.max(0, 145 - raster.data[offset]!) : 0;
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
  it('keeps all four marked source edges inside the padded preview and native canvas', () => {
    const markers = [
      { x: 2, y: 170, rgb: [240, 35, 95] },
      { x: 498, y: 184, rgb: [246, 80, 155] },
      { x: 198, y: 2, rgb: [252, 165, 42] },
      { x: 308, y: 358, rgb: [205, 80, 245] },
    ];
    const marked = (scale: number) => {
      const raster = grid(scale);
      for (const marker of markers) {
        for (let y = Math.max(0, marker.y - 6) * scale; y < Math.min(360, marker.y + 6) * scale; y++) {
          for (let x = Math.max(0, marker.x - 6) * scale; x < Math.min(500, marker.x + 6) * scale; x++) {
            raster.data.set([...marker.rgb, 255], (y * raster.width + x) * 4);
          }
        }
      }
      return raster;
    };
    const source = marked(1), native = marked(2);
    const frame = planFullViewPerspectiveFrame(source, native);
    if (!frame || frame === 'canvas-limit' || !frame.requestedSize || !frame.transform.perspective) throw new Error('Expected a full-view transform.');
    const forward = invertHomography(frame.transform.perspective)!;
    const quad = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }].map(point => applyHomography(forward, point)!);
    for (const mapped of quad) {
      expect(Math.min(mapped.x, mapped.y)).toBeGreaterThanOrEqual(-1e-9);
      expect(Math.max(mapped.x, mapped.y)).toBeLessThanOrEqual(1 + 1e-9);
    }
    for (const [input, size] of [[source, frame.transform.output], [native, frame.requestedSize]] as const) {
      const data = renderGeneralImageFrame(input, size, frame.transform, null);
      expect(maxMeasuredRailAngle({ ...size, data })).toBeLessThan(0.5);
      expect([0, size.width - 1, size.width * (size.height - 1), size.width * size.height - 1]
        .filter(index => data[index * 4 + 3] === 0).length).toBeGreaterThan(0);
      // Pixels over one output pixel outside any projected edge have no in-bounds subsample.
      const edges = quad.map(({ x, y }, i) => {
        const next = quad[(i + 1) % 4]!;
        const dx = (next.x - x) * size.width, dy = (next.y - y) * size.height;
        return { x: x * size.width, y: y * size.height, dx, dy, margin: Math.hypot(dx, dy) };
      });
      let exterior = 0, changed = 0;
      for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
        if (!edges.some(edge => edge.dx * (y + 0.5 - edge.y) - edge.dy * (x + 0.5 - edge.x) < -edge.margin)) continue;
        exterior++;
        const i = (y * size.width + x) * 4;
        if (data[i] || data[i + 1] || data[i + 2] || data[i + 3]) changed++;
      }
      expect(exterior).toBeGreaterThan(0);
      expect(changed).toBe(0);
      for (const marker of markers) {
        const mapped = applyHomography(forward, { x: marker.x / 500, y: marker.y / 360 })!;
        const index = (Math.floor(mapped.y * size.height) * size.width + Math.floor(mapped.x * size.width)) * 4;
        expect([...data.slice(index, index + 4)]).toEqual([...marker.rgb, 255]);
      }
      const strip = { y: size.height - 13, height: 13 };
      expect(renderGeneralImageFrame(input, size, frame.transform, null, strip)).toEqual(data.slice(strip.y * size.width * 4));
    }
  });

  it('checks native dimensions even when the fitted preview would be small', () => {
    const source = grid();
    expect(planFullViewPerspectiveFrame(source, { width: MAX_PROJECT_DIMENSION, height: 3000 })).toBe('canvas-limit');
  });

  it('keeps a tall supported room and refuses a thin strip with insufficient line evidence', () => {
    const room = grid();
    const portrait = (width: number) => {
      const data = new Uint8Array(width * room.height * 4);
      const x = Math.floor((room.width - width) / 2);
      for (let y = 0; y < room.height; y++) {
        const offset = (y * room.width + x) * 4;
        data.set(room.data.subarray(offset, offset + width * 4), y * width * 4);
      }
      return { width, height: room.height, data };
    };
    const tall = portrait(280);
    expect(planFullViewPerspectiveFrame(tall, tall)).toMatchObject({ perspectiveFullView: true });
    const strip = portrait(60);
    expect(planFullViewPerspectiveFrame(strip, strip)).toBeNull();
  });

  it('refuses slanted edges that do not agree on a vertical vanishing point', () => {
    const width = 500, height = 360;
    const slopes = [-0.12, 0.19, 0.06, -0.23, 0.23, -0.07, 0.09];
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let y = 0; y < height; y++) {
      for (const [i, slope] of slopes.entries()) {
        const x = Math.round(55 + 65 * i + slope * (y - height / 2));
        for (let col = x - 2; col <= x + 2; col++) data.set([25, 25, 25, 255], (y * width + col) * 4);
      }
    }
    const source = { width, height, data };
    expect(planFullViewPerspectiveFrame(source, source)).toBeNull();
  });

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
      expect(planFullViewPerspectiveFrame(source, source)).toBeNull();
      expect(() => applyLayerReframe(source, REFRAME, null, 'preview')).toThrow(PERSPECTIVE_STRAIGHTEN_COPY.unavailable);
    }
  });

  it('rejects projective coordinates that cross the horizon or sample outside the source', () => {
    const source = { width: 320, height: 240 };
    const raw = { source, output: source, centerX: 160, centerY: 120, scale: 1, rotation: 0 };
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [1, 0, 0, 0, 1, 0, 0, -2, 1] }, false, true)).toBeNull();
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [1, 0, 0.05, 0, 1, 0, 0, 0, 1] }, false, true)).toBeNull();
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [1, 0, 0, 0, 1, 0, 0, -2, 1] }, false, 'full-view')).toBeNull();
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [1, 0, 0, 0, 1, 0, 0, 2, 1] }, false, 'full-view')).toBeNull();
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [1, 0, 0.05, 0, 1, 0, 0, 0, 1] }, false, 'full-view')).toBeNull();
    expect(parseGeneralImageFrameTransform({ ...raw, perspective: [2, 0, -0.5, 0, 2, -0.5, 0, 0, 1] }, false, 'full-view')).toBeNull();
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

  it.each(['preview', 'native-keep'] as const)('runs a reframe-only program under a selection and rejects post-frame layers before touching the %s source', async target => {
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
    // A reframe-only program under a selection: the selection names the face, the frame is the unmasked one.
    for (const masked of [await apply({ userPermissionMask: permission }), await apply({ writePermissionMask: permission })]) {
      expect(masked.raster.data).toEqual(result.raster.data);
    }
    await expect(apply({ userPermissionMask: permission, program: { ...program, post: [
      { id: 'tone', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.2, blackLevel: 0 } } },
    ] } })).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
    await expect(apply({ program: { ...program, post: [
      { id: 'recolour', kind: 'patch', where: { part: 'white product' }, source: { fill: [255, 0, 0] }, detail: 'none' },
    ] } })).rejects.toThrow(PERSPECTIVE_STRAIGHTEN_COPY.scope);
    expect(source.data).toEqual(original);
  });
});

describe('perspective request routing', () => {
  it.each([
    'Straighten the verticals without cropping, with transparent padding.',
    'Fix the perspective and preserve the full field of view. You can enlarge the canvas if needed.',
    'Make the walls upright; no crop. Transparent corners are fine.',
    'Correct the keystoning. Add transparent padding and keep the entire image.',
    'Straighten verticals while keeping the full field of view with transparent padding.',
  ])('uses a full canvas only with explicit permission in %s', goal => expect(readPerspectiveStraightenRequest(goal)).toBe('full-view'));

  it.each([
    'Fix the keystone without cropping.',
    'Fix the perspective and keep the whole photo.',
    'Straighten the perspective, without cropping',
    'Straighten the verticals without cropping but keep the original framing. Transparent padding is fine.',
    'Make the walls upright, keep the full field of view, keep the frame, and expand the canvas.',
  ])('asks which framing the person wants for %s', goal => expect(readPerspectiveStraightenRequest(goal)).toBe('full-view-choice'));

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
    'Fix the keystone without cropping and remove the sign. Add transparent padding.',
    'Fix the keystone only on the wall. Keep the full photo and enlarge the canvas.',
    'Fix the keystone without cropping and preserving the label. Add transparent padding.',
    'Fix the keystone without cropping and crop with no blank corners.',
    'Straighten the verticals and blur the background. Keep the full photo and allow transparent padding.',
    'Fix the perspective and defocus the backdrop. Keep the full photo and add transparent padding.',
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
