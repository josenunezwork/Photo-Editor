import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { measureGeneralImageFramingMargins, generalImageRetainedFrameMatte } from '@/lib/automation/generalImage/framingRaster';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { LOCAL_FRAME_COPY } from '@/lib/automation/generalImage/localFrameCopy';
import { createProgramMemoryStore } from '@/lib/automation/generalImage/roleProgramMemory';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { verifyGeneralImageFrameKeep, type GeneralImageRetainedFrame } from '@/lib/automation/generalImage/framing';
import { PERSPECTIVE_STRAIGHTEN_COPY } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { perspectiveRoomFixture } from '@/test/perspectiveRoomFixture';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageCanvasPort, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { generalImageResultLineFromView } from '@/ui/automation/agentRun/generalImage/generalImageResultLine';
import { createGeneralImageTaskController } from './generalImageTaskController';

const framing = 'Center the product. Resize to 240 × 200 px with 20 px margins.';
const background = 'Replace the background with pure white.';

function photo(busy = false, size = { width: 260, height: 180 }, box = { x: 50, y: 30, width: 75, height: 120 }) {
  const rgba = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) {
    for (let x = 0; x < size.width; x++) {
      const subject = x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
      const base = busy ? (Math.floor(x / 20) + Math.floor(y / 20)) % 2 ? [55, 130, 100] : [200, 165, 115] : [208, 212, 220];
      rgba.set(subject ? [40, 65, 110, 255] : [...base, 255], (y * size.width + x) * 4);
    }
  }
  return { id: 'source', role: 'source' as const, name: 'Photo', ...encodeGeneralImagePixels(size.width, size.height, rgba)! };
}

function fixture(programMemory?: ReturnType<typeof createProgramMemoryStore>) {
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const,
      provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
      qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => generalImageTestTurn(request, request.role === 'critic'
      ? { kind: 'critique', verdict: 'accept', summary: 'The framing fits.', issues: [], metRequirementIds: request.requirements.map(({ id }) => id) }
      : { kind: 'finish', outcome: 'unsupported', summary: 'Old route.', unmet: [] })),
    imageEdit: vi.fn(), experiment: vi.fn(), cancel: vi.fn(async () => {}),
    spendLedger: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, assignment: null, unconfirmed: [] })),
  };
  const publish = vi.fn<GeneralImageCanvasPort['publish']>(async () => ({ status: 'cancelled' }));
  const gate = vi.fn();
  const retained: GeneralImageRetainedFrame[] = [];
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish }, {
    programMemory, onRetainedFrame: (_pixels, frame) => retained.push(frame), deliveryPolicy: { gate, gateVetoesAccept: true },
  });
  const start = (goal: string, source = photo(), areaEdit = false, sharePreviews = false, maxModelCostMicros = 1_500_000, programMemoryProjectId?: string) => controller.start({ goal, assets: [source], sourceKey: null,
    binding: { documentId: 'photo', revision: 1, generation: 1 }, sharePreviews, maxImageCostMicros: 0, maxModelCostMicros, programMemoryProjectId,
    ...(areaEdit ? { areaEdit } : {}),
  });
  return { controller, worker, publish, gate, start, retained };
}

describe('local photo framing', () => {
  it.each([
    { goal: 'Resize to 200 × 200', height: 400, output: { width: 200, height: 200 }, x: 45, opaque: true },
    { goal: 'Resize to 200 × 199', height: 399, output: { width: 200, height: 199 }, x: 45, opaque: false },
    { goal: 'Resize the photo so the long edge is 200 px', height: 399, output: { width: 200, height: 199 }, x: 153, opaque: true },
    { goal: 'Fit within 200 × 190 px while preserving the aspect ratio', height: 399, output: { width: 191, height: 190 }, x: 45, opaque: false },
  ])('keeps the original composition for $goal', async ({ goal, height, output, x, opaque }) => {
    const { controller, worker, start, publish, retained } = fixture();
    const size = { width: height === 400 ? 400 : 401, height };
    const source = photo(false, size, { x, y: 74, width: 95, height: 160 });
    const rgba = decodeGeneralImagePixels(source)!;
    for (let y = 0; y < size.height; y++) {
      for (let col = 0; col < 7; col++) rgba.set([240, 20, 30, 255], (y * size.width + col) * 4);
      if (!opaque) rgba.set([10, 255, 0, 0], (y * size.width + size.width - 1) * 4);
    }
    await start(goal, { ...source, ...encodeGeneralImagePixels(size.width, size.height, rgba)! });
    const candidate = controller.getSnapshot().candidates[0];
    expect(candidate?.pixels).toMatchObject(output);
    const data = decodeGeneralImagePixels(candidate!.pixels)!;
    expect(data).toEqual(downsampleWholePhotoRgba(rgba, size.width, size.height, output.width, output.height));
    expect(data.slice(0, 4)).toEqual(Uint8Array.of(240, 20, 30, 255));
    if (!opaque) expect(data[(output.width - 1) * 4 + 3]).toBeLessThan(255);
    expect(retained[0]).toMatchObject({ subjectMask: null, requestedSize: output, resizeSource: size });
    expect(publish).not.toHaveBeenCalled();
    await controller.keep('human');
    expect(publish).toHaveBeenCalledOnce();
    const issued = publish.mock.calls[0]![0];
    expect(issued.frameKeep?.resizeSource).toEqual(size);
    controller.dispose();
    expect(worker.propose).not.toHaveBeenCalled();
  });

  it('still centers the product when the same size is requested as an explicit frame', async () => {
    const { controller, start, retained } = fixture();
    await start('Frame the product. Make it 200 × 200.', photo(false, { width: 400, height: 400 },
      { x: 45, y: 74, width: 95, height: 160 }));
    expect(retained[0]?.resizeSource).toBeUndefined();
    const frame = retained[0]!;
    expect(frame.requestedSize).toEqual({ width: 200, height: 200 });
    expect(Math.abs(frame.transform.centerX - 92.5)).toBeLessThanOrEqual(1);
    expect(Math.abs(frame.transform.centerY - 154)).toBeLessThanOrEqual(1);
    controller.dispose();
  });

  it('uses the native dimensions when the requested resize exceeds the working capture', async () => {
    const { controller, retained, worker } = fixture();
    const source = photo(false, { width: 100, height: 100 });
    const nativeSourceSize = { width: 401, height: 399 };
    await controller.start({ goal: 'Resize the long edge to 200 px', assets: [source], sourceKey: null, nativeSourceSize,
      binding: { documentId: 'photo', revision: 1, generation: 1 }, sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 0 });
    expect(retained[0]).toMatchObject({ resizeSource: nativeSourceSize, requestedSize: { width: 200, height: 199 } });
    expect(controller.getSnapshot()).toMatchObject({
      phase: 'ready', modelCalls: 0, layerProgramVerdict: { state: 'clean' },
      candidates: [{ resize: true, pixels: { width: 100, height: 100 }, measurement: { changedPixels: 0 } }],
    });
    controller.dispose();
    for (const operation of Object.values(worker)) expect(operation).not.toHaveBeenCalled();
  });

  it.each([
    ['Resize to 120 × 120. Keep the original aspect ratio.', false],
    ['Resize to 130 × 90', true],
  ] as const)('does not locally resize %s (area=%s)', async (goal, areaEdit) => {
    const { controller, worker, start, retained, publish } = fixture();
    await start(goal, photo(), areaEdit, true);
    expect(retained).toHaveLength(0);
    expect(worker.propose).toHaveBeenCalledOnce();
    expect(publish).not.toHaveBeenCalled();
    controller.dispose();
  });

  it.each([
    ['Correct the keystoning in this room.', false],
    ['Straighten the verticals without cropping, with transparent padding.', true],
  ] as const)('previews %s on device and issues a source-bound receipt only on Keep', async (goal, fullView) => {
    const { controller, worker, start, publish, retained } = fixture();
    const raster = perspectiveRoomFixture();
    const source = { id: 'source', role: 'source' as const, name: 'Room', ...encodeGeneralImagePixels(raster.width, raster.height, raster.data)! };
    await start(goal, source, false, true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', modelCalls: 0, modelCostMicros: 0, imageCostMicros: 0,
      layerProgram: { reframe: { kind: 'perspective' } }, layerProgramVerdict: { state: 'clean', doubts: [] } });
    const { width, height } = retained[0]!.requestedSize!;
    if (fullView) {
      expect(retained[0]!.perspectiveFullView).toBe(true);
      expect(controller.getSnapshot().summary).toBe(PERSPECTIVE_STRAIGHTEN_COPY.fullViewDraft(width, height));
      expect(width).toBeGreaterThan(source.width);
      expect(height).toBeGreaterThan(source.height);
      const data = decodeGeneralImagePixels(controller.getSnapshot().candidates[0]!.pixels)!;
      expect(data.some((value, index) => index % 4 === 3 && value === 0)).toBe(true);
    } else {
      expect(controller.getSnapshot().summary).toBe(PERSPECTIVE_STRAIGHTEN_COPY.draft(width, height));
    }
    expect(publish).not.toHaveBeenCalled();
    await controller.keep('human');
    expect(publish).toHaveBeenCalledOnce();
    const { frameKeep, binding, pixels } = vi.mocked(publish).mock.calls[0]![0];
    expect(frameKeep?.transform.perspective).toBeDefined();
    expect(verifyGeneralImageFrameKeep(frameKeep!, binding, source, pixels)).toBe(true);
    controller.dispose();
    for (const operation of Object.values(worker)) expect(operation).not.toHaveBeenCalled();
  });

  it.each([
    ['Straighten the verticals without cropping.', false, PERSPECTIVE_STRAIGHTEN_COPY.fullViewChoice],
    ['Straighten the verticals without cropping. Keep the same framing. Allow transparent padding.', false, PERSPECTIVE_STRAIGHTEN_COPY.fullViewChoice],
    ['Straighten the verticals without cropping. Allow transparent padding.', true, PERSPECTIVE_STRAIGHTEN_COPY.fullViewScope],
  ] as const)('asks for a choice or refuses scoped geometry for %s', async (goal, areaEdit, summary) => {
    const { controller, worker, start, publish, retained } = fixture();
    const raster = perspectiveRoomFixture();
    const source = { id: 'source', role: 'source' as const, name: 'Room', ...encodeGeneralImagePixels(raster.width, raster.height, raster.data)! };
    await start(goal, source, areaEdit, true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary, candidates: [] });
    await controller.keep('human');
    expect(retained).toHaveLength(0);
    expect(publish).not.toHaveBeenCalled();
    controller.dispose();
    for (const operation of Object.values(worker)) expect(operation).not.toHaveBeenCalled();
  });

  it('refuses perspective when only a product silhouette is visible and never starts the worker', async () => {
    const { controller, worker, start, publish, retained } = fixture();
    await start('Correct the keystoning.', photo(), false, true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: PERSPECTIVE_STRAIGHTEN_COPY.unavailable, candidates: [] });
    await controller.keep('human');
    expect(retained).toHaveLength(0);
    expect(publish).not.toHaveBeenCalled();
    controller.dispose();
    for (const operation of Object.values(worker)) expect(operation).not.toHaveBeenCalled();
  });

  it.each([
    [framing, 240, 200, [208, 212, 220]],
    [background, 260, 180, [255, 255, 255]],
    ['Make the background black.', 260, 180, [0, 0, 0]],
    [`${framing} ${background}`, 240, 200, [255, 255, 255]],
    ['Remove the background.', 260, 180, [0, 0, 0]],
    ['make the background white and center the product', 260, 180, [255, 255, 255]],
  ] as const)('delivers %s with no worker calls', async (goal, width, height, corner) => {
    const { controller, worker, start, publish, gate, retained } = fixture();
    await start(goal);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: 0, modelCostMicros: 0, imageCostMicros: 0, pendingPaidTurn: null,
      delivery: { basis: 'best-effort' }, candidates: [{ review: 'unreviewed', pixels: { width, height } }] });
    expect(controller.getSnapshot().layerProgram).toMatchObject({
      sourceSha256: expect.stringMatching(/^[0-9a-f]{64}$/),
      pre: [],
      reframe: { kind: 'frame', width, height },
      post: [],
    });
    const candidate = controller.getSnapshot().candidates[0]!;
    // Drawn as asked, so the bar never says "Not done", though nobody has looked at it yet.
    expect(generalImageResultLineFromView(controller.getSnapshot(), candidate)?.kind).not.toBe('partial');
    expect(candidate.layerProgram).toBe(true);
    const rgba = decodeGeneralImagePixels(candidate.pixels)!;
    expect(Array.from(rgba.slice(0, 3))).toEqual(corner);
    if (goal === background) expect(Array.from(rgba.slice((90 * width + 90) * 4, (90 * width + 90) * 4 + 4))).toEqual([40, 65, 110, 255]);
    if (goal === 'Remove the background.') expect(rgba[3]).toBe(0);
    if (goal === `${framing} ${background}`) {
      const frame = retained[0]!;
      const measured = measureGeneralImageFramingMargins(generalImageRetainedFrameMatte(frame)!.alpha, frame.transform);
      expect(frame.transform.scale).toBeCloseTo(4 / 3, 4);
      expect(measured.topMargin).toBeCloseTo(20, -1);
      expect(measured.bottomMargin).toBeCloseTo(20, -1);
      expect(Math.abs(measured.leftMargin! - measured.rightMargin!)).toBeLessThanOrEqual(1);
    }
    expect(publish).not.toHaveBeenCalled();
    expect(gate).not.toHaveBeenCalled();
    await controller.keep('human');
    expect(publish).toHaveBeenCalledOnce();
    controller.stop();
    controller.dispose();
    for (const operation of Object.values(worker)) expect(operation).not.toHaveBeenCalled();
  });

  it('meets explicit margins when they fit without enlarging the product', async () => {
    const { controller, start, retained } = fixture();
    await start('Resize to 180 × 140 px with 20 px margins. Replace the background with pure white.');
    expect(controller.getSnapshot().phase).toBe('partial');
    const frame = retained[0]!;
    const measured = measureGeneralImageFramingMargins(generalImageRetainedFrameMatte(frame)!.alpha, frame.transform);
    expect(measured.topMargin).toBeCloseTo(20, -1);
    expect(measured.bottomMargin).toBeCloseTo(20, -1);
    expect(frame.transform.scale).toBeLessThan(1);
    controller.dispose();
  });

  it.each([
    ['Center the product. Resize to 900 × 900 with 1 px margins. Replace the background with pure white.', false],
    ['Center the product. Resize to 3000 × 3000 with 5 px margins.', false],
    // A connected engine checks nothing more about a frame drawn here, so it does not make the margins right.
    ['Center the product. Resize to 900 × 900 with 1 px margins. Replace the background with pure white.', true],
  ])('says the margins were missed and why, and still offers the draft: %s (sharing=%s)', async (goal, share) => {
    const { controller, worker, start, retained, publish } = fixture();
    await start(goal, photo(), false, share);
    const view = controller.getSnapshot(), candidate = view.candidates[0]!;
    // Four times the photo's own pixels, on a preview that may be smaller than the size asked for.
    const { transform, requestedSize } = retained[0]!;
    expect(transform.scale * requestedSize!.width / transform.output.width).toBeCloseTo(4, 2);
    expect(view).toMatchObject({ phase: 'partial', delivery: { basis: 'best-effort' } });
    expect(candidate.verificationNotes).toEqual([LOCAL_FRAME_COPY.marginsMissed.enlargement]);
    expect(view.requirements.map(requirement => requirement.status)).not.toContain('met');
    expect(generalImageResultLineFromView(view, candidate)).toMatchObject({ kind: 'partial', text: LOCAL_FRAME_COPY.marginsMissed.enlargement, chips: [] });
    expect(worker.propose).not.toHaveBeenCalled();
    await controller.keep('human');
    expect(publish).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('names the shadow when room for it keeps the product from the margins asked for', async () => {
    const width = 220, height = 200, rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const inside = (dx: number, dy: number) => x >= 67 + dx && x < 137 + dx && y >= 54 + dy && y < 144 + dy;
      rgba.set(inside(0, 0) ? [70, 32, 155, 255] : inside(-60, 8) ? [72, 52, 39, 255] : [240, 239, 238, 255], (y * width + x) * 4);
    }
    const { controller, start, retained } = fixture();
    await start('Center the product. Resize to 260 × 260 with 10 px margins. Replace the background with pure white.',
      { id: 'source', role: 'source' as const, name: 'Photo', ...encodeGeneralImagePixels(width, height, rgba)! });
    expect(retained[0]!.localRaster?.castShadow).toBeDefined();
    expect(controller.getSnapshot().candidates[0]!.verificationNotes).toEqual([LOCAL_FRAME_COPY.marginsMissed.shadow]);
    controller.dispose();
  });

  it('uses worker admission without asking the model for a typed frame when sharing is allowed', async () => {
    const { controller, worker, start, publish } = fixture();
    await start(framing, photo(), false, true);
    expect(worker.status).toHaveBeenCalledOnce();
    expect(worker.propose).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ review: 'accepted' }], delivery: { basis: 'accepted' } });
    expect(publish).not.toHaveBeenCalled();
    controller.dispose();
  });

  it.each([false, true])('honours literal pixel margins on a rectangular frame (sharing=%s)', async share => {
    const { controller, start, retained, worker } = fixture();
    const source = photo(false, { width: 1000, height: 1000 }, { x: 150, y: 330, width: 700, height: 340 });
    await start('Center the product. Resize to 1600 × 800 with 200 px margins.', source, false, share, share ? 0 : 1_500_000);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', delivery: { basis: 'best-effort' } });
    const frame = retained[0]!;
    const scale = frame.transform.scale * 1600 / frame.transform.output.width;
    expect((800 - scale * 340) / 2).toBeCloseTo(200, -1);
    expect(worker.propose).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('keeps a source-sized subject in a large frame as best effort on the private route', async () => {
    const { controller, start, worker, retained } = fixture();
    const source = photo(false, { width: 200, height: 200 }, { x: 50, y: 50, width: 100, height: 100 });
    await start('Center the product. Resize to 2000 × 2000.', source, false, false, 0, 'proj');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', delivery: { basis: 'best-effort' } });
    expect(retained).toHaveLength(1);
    expect(worker.propose).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('keeps a private framing request best effort even when a checked recipe has a different margin', async () => {
    const memory = createProgramMemoryStore();
    const dimensions = { width: 200, height: 200 };
    const goal = 'Center the product. Resize to 200 × 200 with 20 px margins.';
    const admitted = await memory.admitKeptProgram({
      program: {
        programId: 'previous-frame', sourceSha256: 'a'.repeat(64), steerEpoch: 0, pre: [], post: [], attempts: [], queries: [],
        intent: [{ id: 'frame', layerId: 'reframe', say: 'Frame with 40 px margins.' }],
        reframe: { kind: 'frame', ...dimensions, square: true, margin: null, marginPixels: 40, padding: 'auto', subject: { pick: 1 } },
      },
      scene: {
        native: dimensions, working: dimensions, backdrop: 'plain', subject: { x: 50, y: 50, width: 100, height: 100 },
        corners: [], logoReference: false, upscale: false, tilt: null,
        parts: [{ id: 'product', pick: 1, kind: 'product', label: 'Product', reliable: true,
          box: { left: 2500, top: 2500, right: 7500, bottom: 7500 } }],
      },
      goal, keptByPerson: true, measuredChecksPassed: true, verdictState: 'clean', sharePreviews: false,
      replayChecks: ['reframe:output-size', 'reframe:margins'],
    });
    expect(admitted.status).toBe('admitted');
    const { controller, start, worker, gate } = fixture(memory);
    await start(goal, photo(false, dimensions, { x: 50, y: 50, width: 100, height: 100 }), false, false, 0, 'proj');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', delivery: { basis: 'best-effort' } });
    expect(worker.propose).not.toHaveBeenCalled();
    expect(gate).not.toHaveBeenCalled();
    controller.dispose();
  });

  it.each(['side', 'axis', 'dimension'])('sends longest-%s margins to the planner', async unit => {
    const { controller, start, retained, worker } = fixture();
    await start(`Resize to 1600 × 800 with 10% margins on each end of its longest ${unit}.`, photo(), false, true);
    expect(retained).toHaveLength(0);
    expect(worker.propose).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('keeps the model path available when the local enlargement limit prevents the requested margins', async () => {
    const { controller, worker, start, retained } = fixture();
    await start('Center the product. Resize to 3000 × 3000 with 5 px margins.', photo(), false, true);
    expect(retained).toHaveLength(0);
    expect(worker.propose).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it.each([
    [`${framing} Remove the logo.`, false, false],
    ['Square it and brighten.', false, false],
    [`${background} Brighten the product.`, false, false],
    [`${background} Remove the caption.`, false, false],
    [`${framing} Rotate it left.`, false, false],
    [framing, true, false],
    [framing, false, true],
  ] as const)('keeps the existing route for %s (busy=%s, area=%s)', async (goal, busy, area) => {
    const { controller, worker, start, retained } = fixture();
    await start(goal, photo(busy), area, true);
    expect(retained).toHaveLength(0);
    expect(worker.status).toHaveBeenCalled();
    expect(worker.propose).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('cannot deliver a draft after a synchronous Stop during start', async () => {
    const { controller, worker, start, retained, publish } = fixture();
    const unsubscribe = controller.subscribe(() => {
      if (controller.getSnapshot().transitionPending) {
        unsubscribe();
        controller.stop();
      }
    });
    await start(framing);
    expect(retained).toHaveLength(0);
    expect(publish).not.toHaveBeenCalled();
    expect(worker.propose).not.toHaveBeenCalled();
    controller.dispose();
  });
});
