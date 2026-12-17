/**
 * `--steer` on the live-task CLI: parse limits, one steered turn through the production controller with a stubbed
 * planner and worker (no Docker, no model), a refused steer recorded as such, and no change without the flag.
 */
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { PartAtlas } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageCanvasPort, GeneralImageTaskInput, GeneralImageTaskView, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { LIVE_TASK_MAX_STEERS, liveTaskOptions, liveTaskReceiptWithSteers, liveTaskSteers, runLiveTaskSteers, type LiveTimelineEvent } from './liveTask';

const base = ['--allow-live', '--image', '/tmp/photo.png', '--goal', 'Brighten the product.', '--out', '/tmp/run'];

describe('--steer parsing', () => {
  it('takes up to three steers in order and none by default', () => {
    expect(liveTaskOptions(base).steers).toEqual([]);
    expect(liveTaskOptions([...base, '--steer', 'Darker.', '--steer', 'A bit warmer.']).steers).toEqual(['Darker.', 'A bit warmer.']);
    expect(LIVE_TASK_MAX_STEERS).toBe(3);
  });

  it('refuses a fourth steer, an empty or oversized steer, a missing value and a bare path', () => {
    expect(() => liveTaskOptions([...base, ...['a', 'b', 'c', 'd'].flatMap(text => ['--steer', text])])).toThrow('At most 3 --steer');
    expect(() => liveTaskSteers(['--steer', '   '])).toThrow('1 to 4000');
    expect(() => liveTaskSteers(['--steer', 'x'.repeat(4001)])).toThrow('1 to 4000');
    expect(() => liveTaskSteers(['--steer'])).toThrow('Invalid --steer');
    expect(() => liveTaskSteers(['--steer', '--goal'])).toThrow('Invalid --steer');
    expect(() => liveTaskSteers(['--steer', '/data/heldout/photo.png'])).toThrow('not a path');
    expect(liveTaskSteers(['--steer', '/ make it darker'])).toEqual(['/ make it darker']);
  });
});

// The production controller with a stubbed planner and worker, as generalImageRecipeLifecycle.test.ts drives it.
const size = { width: 64, height: 64 };
const part = { pick: 1, id: 'product', kind: 'product', label: 'Product', box: { left: 2500, top: 2500, right: 7500, bottom: 7500 }, reliable: true } as const;
const scene: LayerProgramWireScene = { native: size, working: size, backdrop: 'plain', subject: { x: 16, y: 16, width: 32, height: 32 }, tilt: null, corners: [], logoReference: false, upscale: false, parts: [part] };
const mask = new Uint8Array(64 * 64);
for (let y = 16; y < 48; y++) mask.fill(255, y * 64 + 16, y * 64 + 48);
const atlas: PartAtlas = {
  nativeSize: size, workingSize: size, listParts: () => ['product', 'backdrop', 'whole-photo'], listPicks: () => [1],
  getMask: ref => 'pick' in ref ? (ref.pick === 1 ? mask : null) : ref.part === 'whole-photo' ? new Uint8Array(mask.length).fill(255) : ref.part === 'backdrop' ? mask.map(value => 255 - value) : ref.part === 'product' ? mask : null,
  isReliable: () => true,
  getPartMeta: ref => 'pick' in ref || ref.part === 'product' ? { ...part, coverage: 0.25, dominantRgb: [75, 75, 75] } : null,
};
const binding = { documentId: 'doc', revision: 1, generation: 1 };

function stubbedTask() {
  const raw = new Uint8Array(64 * 64 * 4).fill(255);
  for (let i = 0; i < mask.length; i++) raw.fill(mask[i] ? 75 : 228, i * 4, i * 4 + 3);
  const asset = { ...encodeGeneralImagePixels(64, 64, raw)!, id: 'source', name: 'Photo', role: 'source' as const };
  const input: GeneralImageTaskInput = { goal: 'Brighten the product by +0.3 EV', assets: [asset], binding, sharePreviews: false, requireInitialPlan: true, sourceKey: 'source', maxImageCostMicros: 0, maxModelCostMicros: 1_200_000 };
  const exposure = (value: number, layerId: string) => ({ pre: [{ id: layerId, kind: 'adjust' as const, where: { part: 'product' as const }, node: { type: 'exposure' as const, params: { exposure: value } } }], intent: [{ id: `i-${layerId}`, layerId, say: `Exposure ${String(value)}` }] });
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async request => request.layerProgram?.mode === 'diff'
    ? generalImageTestTurn(request, { kind: 'layer-program-diff', queries: [], removeLayerIds: ['exposure'], reframe: null, keepReframe: true, upsertPost: [], summary: 'Darker.', upsertPre: exposure(-0.3, 'darker').pre, intent: exposure(-0.3, 'darker').intent })
    : generalImageTestTurn(request, { kind: 'layer-program-plan', queries: [], reframe: null, post: [], summary: 'Adjust exposure.', ...exposure(0.3, 'exposure') }));
  const canvas: GeneralImageCanvasPort = {
    publish: vi.fn(async () => ({ status: 'published' as const, layerId: 'layer', historyEntryId: 'history', form: 'replacement' as const, binding, sourceKey: 'kept' })),
    capture: async () => ({ binding: { ...binding, revision: 2 }, asset, sourceKey: 'kept' }),
  } as unknown as GeneralImageCanvasPort;
  const worker: GeneralImageWorkerPort = { status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose, experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}) };
  const controller = createGeneralImageTaskController(worker, canvas, {
    layerProgramHooks: {
      buildSceneAndAtlas: () => ({ scene, atlas }),
      groundQuery: async entry => ({ kind: 'resolved', id: entry.id, reliable: true, box: part.box }),
      review: async () => ({ state: 'clean', doubts: [] }),
    },
  });
  onTestFinished(() => controller.dispose());
  return { controller, propose, input };
}

const clock = (timeline: LiveTimelineEvent[], extra: { waitMs?: number } = {}) => ({ at: () => 1, ms: () => 0, timeline, ...extra });

describe('runLiveTaskSteers through the production controller', () => {
  it('makes exactly one steered turn whose userDirections carry the text, and records it', async () => {
    const { controller, propose, input } = stubbedTask();
    await controller.start(input);
    expect(controller.getSnapshot().phase).toBe('ready');
    const plannedBefore = propose.mock.calls.length;
    const steer = vi.spyOn(controller, 'steer');
    const timeline: LiveTimelineEvent[] = [];
    const records = await runLiveTaskSteers(controller, ['Match the look of the earlier sample in the series.'], clock(timeline));
    expect(steer).toHaveBeenCalledTimes(1);
    const steered = propose.mock.calls.slice(plannedBefore).map(([request]) => request);
    const carrying = steered.filter(request => request.userDirections.includes('Match the look of the earlier sample in the series.'));
    console.log(`[steer-test] steered planner calls ${String(steered.length)}, carrying the text ${String(carrying.length)}`);
    // Exactly one steered turn: one planner call, a diff, carrying the person's words (a 0-token parametric steer
    // such as "darker" would make none, so the text is one only the planner can answer).
    expect(steered.map(request => request.layerProgram?.mode)).toEqual(['diff']);
    expect(carrying.length).toBe(steered.length);
    const view = controller.getSnapshot();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ index: 0, text: 'Match the look of the earlier sample in the series.', outcome: 'started', settled: true, phase: view.phase, modelCalls: steered.length, selectedCandidateId: view.selectedCandidateId, candidates: view.candidates.length });
    expect(SETTLED.includes(records[0]!.phase)).toBe(true);
    expect(records[0]!.program?.layers).toEqual([{ id: 'darker', kind: 'adjust' }]);
    expect(timeline).toEqual([expect.objectContaining({ kind: 'steer', index: 0, outcome: 'started', settled: true, modelCalls: steered.length })]);
    expect(liveTaskReceiptWithSteers({ phase: 'x' }, records)).toEqual({ phase: 'x', steers: records });
    expect(Object.keys(liveTaskReceiptWithSteers({ phase: 'x', seconds: 1 }, records)).at(-1)).toBe('steers');
  });

  it("records a refused steer as 'refused', without waiting or retrying, and goes on to the next", async () => {
    const { controller, propose, input } = stubbedTask();
    await controller.start(input);
    const plannedBefore = propose.mock.calls.length;
    const steer = vi.spyOn(controller, 'steer');
    const timeline: LiveTimelineEvent[] = [];
    // Over the controller's goal limit, so steer refuses it; the parser's 4000-character cap is checked separately.
    const records = await runLiveTaskSteers(controller, ['x'.repeat(100_000)], clock(timeline));
    expect(steer).toHaveBeenCalledTimes(1);
    expect(records[0]).toMatchObject({ outcome: 'refused', settled: true, modelCalls: 0 });
    expect(propose.mock.calls.length).toBe(plannedBefore);
    expect(timeline[0]).toMatchObject({ kind: 'steer', outcome: 'refused' });
  });
});

const SETTLED: readonly GeneralImageTaskView['phase'][] = ['ready', 'partial', 'unsupported', 'needs-input', 'failed', 'stopped', 'expired', 'published'];

describe('without --steer nothing changes', () => {
  it('makes no controller call, pushes no timeline event and returns the receipt object itself', async () => {
    const controller = { steer: vi.fn(), getSnapshot: vi.fn(), subscribe: vi.fn() };
    const timeline: LiveTimelineEvent[] = [];
    const records = await runLiveTaskSteers(controller as never, liveTaskOptions(base).steers, clock(timeline));
    expect(records).toEqual([]);
    expect(controller.steer).not.toHaveBeenCalled();
    expect(controller.getSnapshot).not.toHaveBeenCalled();
    expect(controller.subscribe).not.toHaveBeenCalled();
    expect(timeline).toEqual([]);
    const receipt = { replayCapture: null, phase: 'ready', steps: [], diagnostics: { a: 1 } };
    expect(liveTaskReceiptWithSteers(receipt, records)).toBe(receipt);
    expect(JSON.stringify(liveTaskReceiptWithSteers(receipt, records), null, 2)).toBe(JSON.stringify(receipt, null, 2));
  });

  it('a steered turn that never settles ends at the wait and says so', async () => {
    let phase: GeneralImageTaskView['phase'] = 'ready', revision = 0;
    const controller = {
      steer: vi.fn(() => { phase = 'planning'; revision += 1; return 'started' as const; }),
      getSnapshot: () => ({ phase, intentRevision: revision, modelCalls: 0, summary: '', candidates: [], selectedCandidateId: null, layerProgram: null }) as unknown as GeneralImageTaskView,
      subscribe: () => () => undefined,
    };
    const records = await runLiveTaskSteers(controller, ['Darker.'], clock([], { waitMs: 20 }));
    expect(records[0]).toMatchObject({ outcome: 'started', settled: false, phase: 'planning' });
  });
});
