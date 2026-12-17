import { describe, expect, it, vi } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset, GeneralImageCanvasPort, GeneralImagePixels, GeneralImageTaskInput, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_UPSCALE_COPY, verifyGeneralImageUpscaleKeep } from '@/lib/automation/generalImage/upscale';
import type { GeneralImageUpscaler } from '@/lib/automation/generalImage/upscaleRaster';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';
import { modelStartError } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

const pixels = (width: number, height: number, value = 255) => encodeGeneralImagePixels(width, height, new Uint8Array(width * height * 4).fill(value))!;
const source: GeneralImageAsset = { id: 'source', role: 'source', name: 'Locker.jpg', ...pixels(8, 8) };

function setup(options: GeneralImageTaskControllerOptions = {}) {
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const remote = vi.fn(async (): Promise<never> => { throw new Error('Unexpected worker call'); });
  const worker: GeneralImageWorkerPort = { status: remote, propose: remote, experiment: remote, imageEdit: remote, spendLedger: remote, cancel: remote };
  const publish = vi.fn<GeneralImageCanvasPort['publish']>(async ({ binding, form }) => ({ status: 'published', binding, form, historyEntryId: 'keep', layerId: 'upscale', sourceKey: null }));
  const upscale = vi.fn<GeneralImageUpscaler>(async (_source, target) => pixels(target.width, target.height));
  const controller = createGeneralImageTaskController(worker, { capture: async () => null, publish }, { upscale, ...options });
  const start = (overrides: Partial<GeneralImageTaskInput> = {}) => controller.start({
    goal: 'Make this a sharp 25 × 25 product photo without changing the product.',
    assets: [source], binding, sourceKey: null, sharePreviews: false,
    maxModelCostMicros: 50_000, maxImageCostMicros: 50_000, ...overrides,
  });
  return { controller, binding, publish, remote, upscale, start };
}

describe('on-device upscale delivery', () => {
  it('drafts the requested dimensions locally and publishes the exact admitted raster only on Keep', async () => {
    const fixture = setup({ deliveryPolicy: { gate: async () => { throw new Error('Previews were not shared'); }, gateVetoesAccept: true } });
    try {
      await fixture.start();
      const view = fixture.controller.getSnapshot();
      expect(view).toMatchObject({ phase: 'partial', imageCostMicros: 0, modelCostMicros: 0, modelCalls: 0, steps: [],
        unmet: [GENERAL_IMAGE_UPSCALE_COPY.sharpnessUnverified], delivery: { basis: 'best-effort' } });
      expect(view.delivery?.gate.measured).toEqual(['upscale-source-fidelity']);
      const candidate = view.candidates[0]!;
      expect(candidate).toMatchObject({ upscale: true, pixels: { width: 25, height: 25 } });
      expect(fixture.publish).not.toHaveBeenCalled();
      expect(await fixture.controller.keep()).toEqual({ status: 'invalid' });
      expect((await fixture.controller.keep('human')).status).toBe('published');
      expect(await fixture.controller.keep('human')).toEqual({ status: 'invalid' });
      expect(fixture.publish).toHaveBeenCalledOnce();
      expect(fixture.remote).not.toHaveBeenCalled();
      const args = fixture.publish.mock.calls[0]![0];
      expect(args.pixels).toBe(candidate.pixels);
      expect(verifyGeneralImageUpscaleKeep(args.upscaleKeep!, fixture.binding, source, args.pixels)).toBe(true);
    } finally { fixture.controller.dispose(); }
  });

  it('gives the configured identity gate a source-size projection and respects its veto', async () => {
    const gate = vi.fn<NonNullable<NonNullable<GeneralImageTaskControllerOptions['deliveryPolicy']>['gate']>>(() => ({ pass: false, failures: ['product-identity'], measured: ['product-identity'] }));
    const fixture = setup({ deliveryPolicy: { gate, gateVetoesAccept: true } });
    try {
      await fixture.start({ sharePreviews: true });
      expect(gate).toHaveBeenCalledWith(expect.objectContaining({ pixels: expect.objectContaining({ width: 8, height: 8 }) }), expect.objectContaining({ target: null }));
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', selectedCandidateId: null, candidates: [] });
      expect(await fixture.controller.keep('human')).toEqual({ status: 'invalid' });
      expect(fixture.publish).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it.each([
    { goal: 'Upscale to 40 × 40', summary: GENERAL_IMAGE_UPSCALE_COPY.size },
    { goal: 'Upscale to 20 × 30', summary: GENERAL_IMAGE_UPSCALE_COPY.ratio },
    { goal: 'Upscale 2×', areaEdit: true, summary: GENERAL_IMAGE_UPSCALE_COPY.scope },
  ])('discloses the limit for $goal without inferring or trying a paid fallback', async ({ summary, ...overrides }) => {
    const fixture = setup();
    try {
      await fixture.start(overrides);
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary });
      expect(fixture.upscale).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('says the upscaler needs a connection once when its files could not be fetched offline', async () => {
    const fixture = setup({ upscale: async () => { throw modelStartError('offline', 'Failed to fetch dynamically imported module'); } });
    try {
      await fixture.start();
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: MODEL_START_COPY.message, candidates: [] });
      expect(fixture.publish).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('gives its usual unavailable message, not the connection one, for a missing or damaged file or a start that timed out', async () => {
    for (const end of ['failed', 'timed-out'] as const) {
      const fixture = setup({ upscale: async () => { throw modelStartError(end, 'litert_wasm_internal.wasm: HTTP 404'); } });
      try {
        await fixture.start();
        expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: GENERAL_IMAGE_UPSCALE_COPY.unavailable, candidates: [] });
      } finally { fixture.controller.dispose(); }
    }
  });

  it('checks the actual output against the original before making it keepable', async () => {
    const fixture = setup({ upscale: async () => pixels(25, 25, 0) });
    try {
      await fixture.start();
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', summary: GENERAL_IMAGE_UPSCALE_COPY.fidelity, candidates: [] });
      expect(fixture.publish).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('honors Stop from the initial task notification before starting inference', async () => {
    const fixture = setup();
    const unsubscribe = fixture.controller.subscribe(() => {
      const { taskId, phase } = fixture.controller.getSnapshot();
      if (taskId && phase === 'idle') fixture.controller.stop();
    });
    try {
      await fixture.start();
      expect(fixture.controller.getSnapshot().phase).toBe('stopped');
      expect(fixture.upscale).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { unsubscribe(); fixture.controller.dispose(); }
  });

  it('discards inference that returns after Stop', async () => {
    let finish!: (pixels: GeneralImagePixels) => void;
    const upscale = vi.fn<GeneralImageUpscaler>(() => new Promise(resolve => { finish = resolve; }));
    const fixture = setup({ upscale });
    try {
      const run = fixture.start();
      await vi.waitFor(() => expect(upscale).toHaveBeenCalledOnce());
      fixture.controller.stop();
      expect(upscale.mock.calls[0]![2].aborted).toBe(true);
      finish(pixels(25, 25));
      await run;
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'stopped', candidates: [] });
      expect(fixture.publish).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('holds the enlargement before delivery and resumes without a worker turn', async () => {
    let finish!: (pixels: GeneralImagePixels) => void;
    const upscale = vi.fn<GeneralImageUpscaler>(() => new Promise(resolve => { finish = resolve; }));
    const fixture = setup({ upscale });
    try {
      const run = fixture.start();
      await vi.waitFor(() => expect(upscale).toHaveBeenCalledOnce());
      expect(fixture.controller.hold()).toBe(true);
      finish(pixels(25, 25));
      await vi.waitFor(() => expect(fixture.controller.getSnapshot().phase).toBe('held'));
      expect(fixture.controller.getSnapshot().candidates).toEqual([]);
      await fixture.controller.resume();
      await run;
      expect(fixture.controller.getSnapshot().phase).toBe('partial');
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });

  it('can replace the draft with a new scale while retaining the captured original', async () => {
    const fixture = setup();
    try {
      await fixture.start();
      const original = fixture.controller.getSnapshot();
      await fixture.controller.correct('Upscale 2×');
      expect(fixture.controller.getSnapshot()).toMatchObject({
        taskId: original.taskId,
        layerProgram: {
          programId: original.layerProgram?.programId,
          sourceSha256: original.layerProgram?.sourceSha256,
          steerEpoch: 1,
          reframe: { kind: 'upscale', scale: 2, width: 16, height: 16 },
        },
      });
      expect(fixture.controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ pixels: { width: 16, height: 16 } }] });
      expect(fixture.upscale.mock.calls.map(([input]) => input.rgbaBase64)).toEqual([source.rgbaBase64, source.rgbaBase64]);
      expect(fixture.publish).not.toHaveBeenCalled();
      expect(fixture.remote).not.toHaveBeenCalled();
    } finally { fixture.controller.dispose(); }
  });
});
