import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { classifyGeneralImageFollowupFailure, createGeneralImageFollowupController, generalImageFollowups, refusedFollowupRegionalRepair } from './generalImageFollowupController';
import type { GeneralImageTaskController, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { requestsRemovalRepair } from './generalImageProgramDrafts';
import * as flowModule from './layerProgramFlow';

const gemini = { provider: 'gemini', model: 'gemini-image', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 1_500_000 };

function fixture(imageService: GeneralImageWorkerStatus['imageService']) {
  const bytes = new Uint8Array(4 * 4 * 4).fill(120);
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(4, 4, bytes)! };
  const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready', provider: 'openai', model: 'fixture',
    providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
      : request.layerProgram?.mode === 'diff'
        ? generalImageTestTurn(request, { kind: 'layer-program-cannot-meet', layerId: 'l-1', reason: 'No diff.', deliverBestDraft: true, summary: 'No diff.' })
        : generalImageTestTurn(request, { kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Brighten.', layerId: 'l-1' }], queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1 }, opacity: 1 } }],
          reframe: null, post: [], summary: 'Brighten.' })),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: source, binding, sourceKey: 'key' })),
    publish: vi.fn(),
  };
  let task = 0;
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++task}`,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  onTestFinished(() => controller.dispose());
  const start = (maxImageCostMicros: number) => controller.start({ goal: 'Brighten the photo.', assets: [source], binding, sourceKey: 'key',
    sharePreviews: false, maxImageCostMicros, maxModelCostMicros: 2_000_000 });
  return { controller, session: () => generalImageFollowups(controller)!, start, worker };
}

describe('(e) imageRouteAvailable on the follow-up snapshot', () => {
  it.each([
    ['available, allowed and a regional call fits', gemini, 2_000_000, true],
    ['consent off (no image allowance)', gemini, 0, false],
    ['regional ceiling does not fit the remaining allowance', gemini, 100_000, false],
    ['image service unavailable', null, 2_000_000, false],
  ] as const)('%s', async (_name, service, allowance, expected) => {
    const f = fixture(service);
    await f.start(allowance);
    expect(f.session().snapshot().count).toBeGreaterThan(0);
    expect(f.session().snapshot().imageRouteAvailable).toBe(expected);
  });
});

describe('(d) follow-up admission of the regional removal repair', () => {
  it('recognises removal-repair wording and not new edits', () => {
    expect(requestsRemovalRepair('Preserve surrounding texture')).toBe(true);
    expect(requestsRemovalRepair('Restore the surrounding texture')).toBe(true);
    expect(requestsRemovalRepair('Remove the ring on her finger')).toBe(false);
    expect(requestsRemovalRepair('Preserve fine detail')).toBe(false);
    expect(requestsRemovalRepair('Make it brighter')).toBe(false);
    expect(requestsRemovalRepair('Keep the background pattern but make the product brighter')).toBe(false);
    expect(requestsRemovalRepair('Remove the halo around the lamp')).toBe(false);
    expect(requestsRemovalRepair('Fix the leftover')).toBe(true);
    expect(requestsRemovalRepair('Clean up the removal.')).toBe(true);
  });

  it.each([
    ['available and allowed', gemini, 2_000_000, 'Preserve surrounding texture'],
    ['consent off', gemini, 0, null],
    ['image service unavailable', null, 2_000_000, null],
    ['only the remainder (below the regional ceiling) is left', gemini, 100_000, null],
  ] as const)('passes the follow-up words to the flow only when %s', async (_name, service, allowance, expected) => {
    const run = flowModule.runLayerProgramFlow;
    const seen: (string | null | undefined)[] = [];
    const spy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
      if (input.steerDirection) seen.push(input.regionalRepairInstruction);
      return run(input);
    });
    onTestFinished(() => spy.mockRestore());
    const f = fixture(service);
    await f.start(allowance);
    await f.session().send('Preserve surrounding texture');
    expect(seen).toEqual([expected]);
  });
});

describe('failureCause on a failed follow-up pass', () => {
  it.each([
    ['consent off', gemini, 0, 'Preserve surrounding texture', 'consent-off'],
    ['service unavailable', null, 2_000_000, 'Preserve surrounding texture', 'service-unavailable'],
    ['planner declines an ordinary edit', gemini, 2_000_000, 'Make the shelf look older', 'planner-cannot'],
  ] as const)('%s', async (_name, service, allowance, words, cause) => {
    const f = fixture(service);
    await f.start(allowance);
    expect(f.session().snapshot().failureCause).toBeNull();
    await f.session().send(words);
    const state = f.session().snapshot();
    expect(state.notice).not.toBeNull();
    expect(state.failureCause).toBe(cause);
  });
});

describe('late refusals and stale provider failures', () => {
  const owner = { imageRouteBlocker: () => null } as unknown as GeneralImageTaskController;
  const view = (patch: Partial<GeneralImageTaskView>) => ({ phase: 'ready', candidates: [], ...patch }) as unknown as GeneralImageTaskView;

  it('treats a follow-up refused at the matte, people or feasibility gate as a failed pass with its cause', () => {
    for (const [gate, cause] of [['matte', 'scope-refused'], ['people', 'scope-refused'], ['feasibility', 'scope-refused']] as const) {
      const refused = view({ regionalRepairTrace: [{ route: 'followup', layerId: 's1', admitted: false, gate, reason: 'x' }] });
      expect(refusedFollowupRegionalRepair(refused)).not.toBeNull();
      expect(classifyGeneralImageFollowupFailure(owner, 'Preserve surrounding texture', refused)).toBe(cause);
    }
    expect(refusedFollowupRegionalRepair(view({ regionalRepairTrace: [{ route: 'followup', layerId: 's1', admitted: true, gate: null, reason: 'x' }] }))).toBeNull();
    expect(refusedFollowupRegionalRepair(view({}))).toBeNull();
  });

  it('does not blame the provider for a failure left over from an earlier pass', () => {
    const stale = view({ imageServiceFailure: 'billing' as GeneralImageTaskView['imageServiceFailure'], phase: 'unsupported' });
    expect(classifyGeneralImageFollowupFailure(owner, 'Make the shelf look older', stale, stale.imageServiceFailure)).toBe('planner-cannot');
    expect(classifyGeneralImageFollowupFailure(owner, 'Make the shelf look older', stale, null)).toBe('provider-error');
  });
});

describe('product defaults and session-wide spend', () => {
  // The Ask panel starts a task with paid images allowed whenever the worker offers a service and no choice is
  // remembered, at DEFAULT_IMAGE_ALLOWANCE_MICROS. Read it from the panel so a default change shows up here.
  const panelDefaultAllowance = async () => {
    const { readFileSync } = await import('node:fs');
    const panel = readFileSync('src/ui/automation/agentRun/generalImage/GeneralImageTaskPanel.tsx', 'utf8');
    const match = /const DEFAULT_IMAGE_ALLOWANCE_MICROS = ([\d_]+);/u.exec(panel);
    expect(match, 'panel default allowance constant').not.toBeNull();
    return Number(match![1]!.replaceAll('_', ''));
  };

  it('with the product default allowance the regional route is open and the follow-up is admitted', async () => {
    const allowance = await panelDefaultAllowance();
    expect(allowance).toBe(2_000_000);
    const run = flowModule.runLayerProgramFlow;
    const seen: (string | null | undefined)[] = [];
    const spy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
      if (input.steerDirection) seen.push(input.regionalRepairInstruction);
      return run(input);
    });
    onTestFinished(() => spy.mockRestore());
    const f = fixture(gemini);
    await f.start(allowance);
    expect(f.session().snapshot().imageRouteAvailable).toBe(true);
    await f.session().send('Preserve surrounding texture');
    expect(seen).toEqual(['Preserve surrounding texture']);
  });

  it('three follow-up taps share one spent set: one paid call, then two refusals as spent', async () => {
    const run = flowModule.runLayerProgramFlow;
    const sets = new Set<Set<string>>();
    const outcomes: string[] = [];
    const spy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
      if (input.regionalRepairInstruction) {
        // The flow's own rule (one call per photo and removal layer), applied to the set the task hands in.
        const spent = input.spentPaidRemovals!;
        sets.add(spent);
        const key = `${input.sourceSha256}\u0000l-1`;
        outcomes.push(spent.has(key) ? 'spent' : 'call');
        spent.add(key);
      }
      return run(input);
    });
    onTestFinished(() => spy.mockRestore());
    const f = fixture(gemini);
    await f.start(2_000_000);
    for (let tap = 0; tap < 3; tap++) await f.session().send('Preserve surrounding texture');
    expect(outcomes).toEqual(['call', 'spent', 'spent']);
    expect(sets.size).toBe(1);
  });
});

it('the controller snapshot carries the program attempts for the receipt', async () => {
  const f = fixture(gemini);
  await f.start(2_000_000);
  expect(Array.isArray(f.controller.getSnapshot().layerProgram?.attempts)).toBe(true);
});

it('each worker source outcome lands on the controller snapshot', async () => {
  const workerSources = await import('./generalImageProgramWorkerSources');
  const realSources = workerSources.createGeneralImageProgramWorkerSources;
  let report = null as ((outcome: { kind: string; refused: boolean; removalMethod?: number; textureTiles?: number; summary: string }) => void) | null;
  const sourcesSpy = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((worker, ports) => {
    report = ports.onWorkerSourceOutcome ?? null;
    return realSources(worker, ports);
  });
  const run = flowModule.runLayerProgramFlow;
  const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
    report?.({ kind: 'op:remove-mark', refused: false, removalMethod: 4, textureTiles: 3, summary: 'patch synthesis' });
    report?.({ kind: 'inpaint:lama', refused: false, summary: 'x'.repeat(2_000) });
    return run(input);
  });
  onTestFinished(() => { sourcesSpy.mockRestore(); flowSpy.mockRestore(); });
  const f = fixture(gemini);
  await f.start(2_000_000);
  expect(f.controller.getSnapshot().workerSourceOutcomes).toEqual([
    { kind: 'op:remove-mark', refused: false, removalMethod: 4, textureTiles: 3, summary: 'patch synthesis' },
    { kind: 'inpaint:lama', refused: false, summary: 'x'.repeat(300) },
  ]);
});

it('fringe growth from grounding lands on the controller snapshot', async () => {
  const run = flowModule.runLayerProgramFlow;
  const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(input => {
    input.onFringeGrowth?.([{ id: 'sticker', grownPx: 12, ringResidueBefore: 40, ringResidueAfter: 2 }]);
    return run(input);
  });
  onTestFinished(() => flowSpy.mockRestore());
  const f = fixture(gemini);
  await f.start(2_000_000);
  expect(f.controller.getSnapshot().fringeGrowth).toEqual([{ id: 'sticker', grownPx: 12, ringResidueBefore: 40, ringResidueAfter: 2 }]);
});
