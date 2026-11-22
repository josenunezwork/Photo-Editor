import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { pickGatePassingBatchWinner } from './generalImageMultiPlan';
import { GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID, type GeneralImageMultiPlanProposal } from '@/lib/automation/generalImage/multiPlanTypes';
import * as pixelsModule from '@/lib/automation/generalImage/pixels';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageRegionResource } from '@/lib/automation/generalImage/regionTypes';
import { GeneralImageWorkingInputs } from './generalImageWorkingInput';
import { GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION, GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA } from '@/lib/automation/generalImage/featureCapabilities';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GENERAL_IMAGE_WORKING_INPUT_SCHEMA } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } from '@/lib/automation/generalImage/localRepairInputTypes';
import { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } from '@/lib/automation/generalImage/continuationReviewTypes';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { GeneralImageUnsentModelRequestError } from '@/lib/automation/generalImage/errors';
import { createCanonicalApprovedRegion } from '@/lib/automation/generalImage/pixelLock';
import { generalImageWorkingPixelDigest } from './generalImageWorkingScope';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageExperimentOutcome, type GeneralImageModelRequest, type GeneralImagePixels, type GeneralImageTaskInput, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { encodeBatchSubjectExclusions } from '@/lib/automation/generalImage/multiPlanPolicy';
import { parseGeneralImageAssets } from '@/lib/automation/generalImage/protocol';

function makeRgba(width: number, height: number, fill: readonly [number, number, number, number]): GeneralImagePixels {
  const bytes = new Uint8Array(width * height * 4);
  for (let i = 0; i < bytes.length; i += 4) {
    bytes[i] = fill[0];
    bytes[i + 1] = fill[1];
    bytes[i + 2] = fill[2];
    bytes[i + 3] = fill[3];
  }
  const encoded = encodeGeneralImagePixels(width, height, bytes);
  if (!encoded) throw new Error('Failed to encode test RGBA pixels.');
  return encoded;
}

function makeLeftHalfMask(width: number, height: number): GeneralImageAsset {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      bytes[off + 3] = x < width / 2 ? 255 : 0;
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, bytes);
  if (!encoded) throw new Error('Failed to encode test mask pixels.');
  return {
    id: 'mask',
    name: 'Mask',
    role: 'mask',
    ...encoded,
  };
}

function makeMaskedEditPixels(
  width: number,
  height: number,
  base: readonly [number, number, number, number],
  inside: readonly [number, number, number, number],
): GeneralImagePixels {
  const bytes = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const off = (y * width + x) * 4;
      const c = x < width / 2 ? inside : base;
      bytes[off] = c[0];
      bytes[off + 1] = c[1];
      bytes[off + 2] = c[2];
      bytes[off + 3] = c[3];
    }
  }
  const encoded = encodeGeneralImagePixels(width, height, bytes);
  if (!encoded) throw new Error('Failed to encode masked test pixels.');
  return encoded;
}

const IMAGE_SERVICE = {
  provider: 'openai',
  model: 'gpt-image-1.5',
  maxCostMicrosPerCall: 50_000,
  executionRevision: 'openai-v1',
};

function makeCanvas(source: GeneralImageAsset, mask?: GeneralImageAsset): GeneralImageCanvasPort {
  return {
    capture: vi.fn(async () => ({
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      asset: source,
      ...(mask ? { selectionMask: mask } : {}),
    })),
    publish: vi.fn(async () => ({
      status: 'published' as const,
      historyEntryId: 'history-1',
      layerId: 'layer-1',
      form: 'replacement' as const,
      binding: { documentId: 'doc-1', revision: 2, generation: 1 },
      sourceKey: null,
    })),
  };
}

function makeStatus(withImageService = true, withQualityEvidence = false): GeneralImageWorkerStatus {
  return {
    version: GENERAL_IMAGE_PROTOCOL,
    workerId: 'worker-multi-plan-test',
    runtime: 'ready',
    provider: 'openai',
    model: 'gpt-5',
    providerReady: true,
    modelRouting: GENERAL_IMAGE_TEST_POLICY,
    imageService: withImageService ? IMAGE_SERVICE : null,
    generativeReview: {
      version: GENERAL_IMAGE_GENERATIVE_REVIEW_SCHEMA,
      executionRevision: GENERAL_IMAGE_GENERATIVE_REVIEW_REVISION,
      ready: true,
    },
    ...(withQualityEvidence ? {
      qualityEvidence: {
        version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
        ready: true,
      },
    } : {}),
  };
}

function makeTaskInput(
  goal: string,
  source: GeneralImageAsset,
  mask: GeneralImageAsset | null,
  overrides: Partial<GeneralImageTaskInput> = {},
): GeneralImageTaskInput {
  return {
    goal,
    assets: mask ? [source, mask] : [source],
    binding: { documentId: 'doc-1', revision: 1, generation: 1 },
    sourceKey: null,
    areaOrigin: 'person',
    sharePreviews: true,
    maxImageCostMicros: 0,
    maxModelCostMicros: 5_000_000,
    ...overrides,
  };
}

function makeController(
  worker: GeneralImageWorkerPort,
  canvas: GeneralImageCanvasPort,
  options: Parameters<typeof createGeneralImageTaskController>[2] = {},
) {
  let seq = 0;
  const batch = worker.experimentBatch ?? (async (request, signal) => ({
    subjectExclusions: null,
    outcomes: await Promise.all(request.experiments.map(entry => worker.experiment(entry, signal))),
  })) satisfies NonNullable<GeneralImageWorkerPort['experimentBatch']>;
  return createGeneralImageTaskController({ ...worker, experimentBatch: batch }, canvas, {
    createTaskId: () => `task-${++seq}`,
    ...options,
  });
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function twoPlans(): GeneralImageMultiPlanProposal {
  return {
    kind: 'multi-plan',
    explanation: 'Try two source edits.',
    plans: [
      { id: 'a', strategy: 'Glass recess', base: 'source', helpers: ['glass_recess'], action: { kind: 'experiment', program: '# A', explanation: 'Add depth.' } },
      { id: 'b', strategy: 'Interior tone', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# B', explanation: 'Adjust the tone.' } },
    ],
  };
}

describe('generalImage multi-plan hard-task controller flow', () => {
  it.each(['confident', 'low-confidence', 'missing-crop', 'gate-failed'] as const)(
    'uses early delivery only after a complete passing branch check (%s)', async scenario => {
      const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
      const mask = makeLeftHalfMask(8, 8);
      const candidate = (value: number): GeneralImageExperimentOutcome => ({
        kind: 'candidate',
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [value, 100, 120, 255]),
        report: { summary: 'Draft.', measurements: {} },
      });
      const early = candidate(80);
      const late = candidate(160);
      const release = deferred<void>();
      const aborted = vi.fn(async () => { release.resolve(undefined); });
      const stages: string[] = [];
      let plans = 0;
      let winnerArrived = false;
      let releaseTimer: ReturnType<typeof setTimeout> | undefined;
      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => makeStatus()),
        propose: vi.fn(async (req: GeneralImageModelRequest) => {
          if (req.role === 'planner') {
            if (++plans === 1) return generalImageTestTurn(req, twoPlans());
            const action = { kind: 'image-edit' as const, prompt: 'Refine the glass.', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Follow up.' };
            return generalImageTestTurn(req, req.roundForecast ? {
              kind: 'round-forecast', decision: 'continue', findingIds: req.roundForecast.openFindingIds.slice(0, 1),
              additionalRounds: 1, reason: 'Refine the draft.', action,
            } : action);
          }
          if (req.branchInspectionPairs) {
            stages.push('quick check');
            winnerArrived = true;
            if (scenario !== 'confident') release.resolve(undefined);
            expect(req.previews.filter(preview => preview.crop)).toHaveLength(2 * req.branchInspectionPairs);
            return generalImageTestTurn(req, {
              kind: 'critique', verdict: 'accept', summary: 'The glass is ready.', issues: [],
              metRequirementIds: req.requirements.map(requirement => requirement.id),
              branchCheck: {
                confidence: scenario === 'low-confidence' ? 'medium' : 'high',
                cropObservations: scenario === 'missing-crop' ? [] : Array.from({ length: req.branchInspectionPairs }, () => 'The frame stays aligned and contents show through the glass.'),
              },
            });
          }
          if (req.batchReview) {
            stages.push('sheet');
            return generalImageTestTurn(req, {
              kind: 'batch-critique', ranking: ['B', 'A'], winnerLabel: 'B', summary: 'B is ready.',
              candidates: (['B', 'A'] as const).map(label => ({ label, verdict: 'accept', summary: 'Reviewed.', issues: [], metRequirementIds: req.requirements.map(requirement => requirement.id), unmetRequirementIds: [], findings: [] })),
            });
          }
          return generalImageTestTurn(req, { kind: 'critique', verdict: plans > 1 ? 'accept' : 'revise', summary: 'Reviewed.', issues: [] });
        }),
        experiment: vi.fn(),
        experimentBatch: async (_request, _signal, onBranch) => {
          onBranch?.(0, early, null, aborted);
          releaseTimer = setTimeout(release.resolve, 750);
          await release.promise;
          clearTimeout(releaseTimer);
          if (aborted.mock.calls.length) return { subjectExclusions: null, outcomes: [] };
          return { subjectExclusions: null, outcomes: [early, late] };
        },
        imageEdit: vi.fn(async () => ({
          pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [200, 100, 120, 255]),
          summary: 'Paid fallback.', measurements: {}, chargedMicros: 400, costStatus: 'actual' as const,
        })),
        cancel: vi.fn(async () => undefined),
      };
      const canvas = makeCanvas(source, mask);
      let sawImageReservation = false;
      const controller = makeController(worker, canvas, {
        deliveryPolicy: { gate: item => {
          const vetoed = scenario === 'gate-failed' && item.id === 'candidate-1';
          if (vetoed) release.resolve(undefined);
          return { pass: !vetoed, failures: vetoed ? ['test gate'] : [], measured: [] };
        } },
      });
      controller.subscribe(() => { sawImageReservation ||= (controller.getSnapshot().imageHeldMicros ?? 0) > 0; });
      try {
        await controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask, { maxImageCostMicros: 100_000 }));
        expect.soft(sawImageReservation).toBe(false);
        expect.soft(worker.imageEdit).not.toHaveBeenCalled();
        expect(controller.getSnapshot(), JSON.stringify({ stages, attempts: controller.getSnapshot().attempts })).toMatchObject({
          phase: 'ready', terminalReason: 'accepted', selectedCandidateId: scenario === 'confident' ? 'candidate-1' : 'candidate-2',
          imageHeldMicros: 0, imageCostMicros: 0,
        });
        expect(winnerArrived).toBe(scenario !== 'gate-failed');
        expect(stages).toEqual(scenario === 'confident' ? ['quick check'] : scenario === 'gate-failed' ? ['sheet'] : ['quick check', 'sheet']);
        expect(aborted).toHaveBeenCalledTimes(scenario === 'confident' ? 1 : 0);
        expect(controller.getSnapshot().attempts.filter(attempt => attempt.outcome === 'stopped-early')).toHaveLength(scenario === 'confident' ? 1 : 0);
        expect(worker.cancel).not.toHaveBeenCalled();
        expect(canvas.publish).not.toHaveBeenCalled();
      } finally {
        clearTimeout(releaseTimer);
        controller.dispose();
      }
    },
  );

  it.each(['missed', 'kept', 'different-strategy', 'time', 'allowance', 'turn-limit', 'person-override'] as const)(
    'calibrates continuations against the next reviewed round (%s)', async scenario => {
      const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
      const mask = makeLeftHalfMask(8, 8);
      const candidate = (value: number): GeneralImageExperimentOutcome => ({
        kind: 'candidate', pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [value, 100, 120, 255]),
        report: { summary: 'Draft.', measurements: {} },
      });
      let time = 1_000;
      let plannerTurns = 0;
      let forecasts = 0;
      let localAttempts = 0;
      const forecastRequests: GeneralImageModelRequest[] = [];
      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => makeStatus()),
        propose: vi.fn(async (req: GeneralImageModelRequest) => {
          const reqIds = req.requirements.map(requirement => requirement.id);
          if (req.role === 'critic') {
            if (req.batchReview) {
              if (scenario === 'time') time = 450_000;
              return generalImageTestTurn(req, {
                kind: 'batch-critique', ranking: ['A', 'B'], winnerLabel: 'A', summary: 'Need two fixes.',
                candidates: (['A', 'B'] as const).map(label => ({
                  label, verdict: 'revise', summary: 'Glass is hazy.', issues: [], metRequirementIds: [], unmetRequirementIds: reqIds, findings: [],
                })),
              });
            }
            const accepted = localAttempts > 1 && scenario !== 'turn-limit' || scenario === 'person-override';
            const met = accepted ? reqIds : scenario === 'kept' ? reqIds.slice(0, 1) : [];
            return generalImageTestTurn(req, {
              kind: 'critique', verdict: accepted ? 'accept' : 'revise', summary: accepted ? 'Ready.' : 'Still needs correction.',
              metRequirementIds: met, unmetRequirementIds: reqIds.filter(id => !met.includes(id)), issues: [],
            });
          }
          if (++plannerTurns === 1) return generalImageTestTurn(req, { kind: 'plan', requirements: ['Clear the hazy panel.', 'Keep the frame aligned.'], summary: 'Repair the glass.' });
          if (plannerTurns === 2) return generalImageTestTurn(req, twoPlans());
          const program = (scenario === 'different-strategy' || scenario === 'turn-limit') && forecasts > 0
            ? 'panel = np.median(images["source"], axis=0)'
            : `draft = recolor_to_target(images["source"], images["mask"], [${forecasts + 1}, 10, 20])`;
          const action = { kind: 'experiment' as const, program, explanation: 'Improve the panel.' };
          if (!req.roundForecast) return generalImageTestTurn(req, action);
          forecastRequests.push(req);
          forecasts += 1;
          if (scenario === 'person-override' || (scenario === 'missed' && req.feedback.includes('next approach repeats earlier work'))) {
            return generalImageTestTurn(req, { kind: 'round-forecast', decision: 'stop', reason: 'The glass still needs work.' });
          }
          return generalImageTestTurn(req, {
            kind: 'round-forecast', decision: 'continue', additionalRounds: 1,
            findingIds: [req.roundForecast.openFindingIds[0]!], reason: 'Address the remaining glass issue.', action,
          });
        }),
        experiment: vi.fn(async () => candidate(120 + 10 * ++localAttempts)),
        experimentBatch: async (_request, _signal, onBranch) => {
          const outcomes = [candidate(80), candidate(95)];
          outcomes.forEach((outcome, index) => onBranch?.(index, outcome, null, async () => undefined));
          return { outcomes, subjectExclusions: null };
        },
        imageEdit: vi.fn(),
        cancel: vi.fn(async () => undefined),
      };
      const controller = makeController(worker, makeCanvas(source, mask), {
        now: () => time, taskTimeoutMs: 600_000, ...(scenario === 'turn-limit' ? { maxModelCalls: 8 } : {}),
        deliveryPolicy: { gate: () => ({ pass: true, failures: [], measured: [] }) },
      });
      try {
        await controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask, {
          maxModelCostMicros: scenario === 'allowance' ? 150_000 : 5_000_000,
        }));
        const diagnostics = () => JSON.stringify({ summary: controller.getSnapshot().summary, error: controller.getSnapshot().error, requestedForecasts: forecastRequests.length, plannerTurns, trajectory: controller.getSnapshot().roundTrajectory });
        if (scenario === 'person-override') {
          expect(controller.getSnapshot(), diagnostics()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', canProceed: true });
          expect(worker.experiment).not.toHaveBeenCalled();
          await controller.proceed();
          expect(controller.getSnapshot(), diagnostics()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
          expect(localAttempts).toBe(1);
          expect(forecasts).toBe(1);
          expect(controller.getSnapshot().roundTrajectory?.forecasts[0]).toMatchObject({ outcome: 'stopped', personOverrode: true });
        } else if (scenario === 'turn-limit') {
          expect(controller.getSnapshot(), diagnostics()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', canProceed: false, modelCalls: 7 });
          expect(forecastRequests).toHaveLength(2);
          expect(localAttempts).toBe(2);
        } else if (scenario === 'time' || scenario === 'allowance') {
          expect(controller.getSnapshot(), diagnostics()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', canProceed: false });
          expect(forecastRequests).toHaveLength(0);
          expect(worker.experiment).not.toHaveBeenCalled();
        } else if (scenario === 'missed') {
          expect(controller.getSnapshot(), diagnostics()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', canProceed: true });
          expect(controller.getSnapshot().roundTrajectory?.forecasts.map(entry => entry.outcome)).toEqual(['missed', 'repeated-strategy', 'stopped']);
          expect(localAttempts).toBe(1);
        } else {
          expect(controller.getSnapshot(), diagnostics()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
          expect(controller.getSnapshot().roundTrajectory?.forecasts.map(entry => entry.outcome)).toEqual(scenario === 'kept' ? ['kept', 'kept'] : ['missed', 'kept']);
          expect(localAttempts).toBe(2);
        }
        expect(worker.imageEdit).not.toHaveBeenCalled();
        expect(controller.getSnapshot().roundTrajectory?.rounds[0]?.attempts).toHaveLength(2);
        for (const request of forecastRequests) expect(request.feedback).toContain('Reviewed round trajectory');
      } finally { controller.dispose(); }
    },
  );

  it.each([
    ['experiment', 'person', false],
    ['experiment', 'engine', false],
    ['image-edit', 'person', false],
    ['experiment', 'person', true],
  ] as const)('keeps easy %s requests byte-identical to main (%s area, retry: %s)', async (kind, areaOrigin, retry) => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const requests: Array<readonly [string, unknown]> = [];
    const pixels = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [20, 40, 120, 255]);
    let reviews = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(kind === 'image-edit')),
      propose: vi.fn(async req => {
        requests.push(['turn', req]);
        if (req.role === 'critic') {
          if (retry && ++reviews === 1) {
            return generalImageTestTurn(req, { kind: 'critique', verdict: 'revise', summary: 'The blue is slightly light.', issues: ['Darken the blue slightly.'] });
          }
          return generalImageTestTurn(req, { kind: 'critique', verdict: 'accept', summary: 'Recolored the locker.', issues: [] });
        }
        return generalImageTestTurn(req, kind === 'experiment'
          ? { kind, program: retry ? `recolor_to_target(images["source"], images["mask"], ${reviews === 0 ? '[20, 40, 120]' : '[10, 30, 100]'})` : 'recolor()', explanation: 'Recolor the locker.' }
          : { kind, prompt: 'Recolor the locker.', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Recolor the locker.' });
      }),
      experiment: vi.fn(async req => {
        requests.push(['experiment', req]);
        const result = retry && reviews > 0 ? makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [10, 30, 100, 255]) : pixels;
        return { kind: 'candidate' as const, pixels: result, report: { summary: 'Recolored the locker.', measurements: {} } };
      }),
      experimentBatch: vi.fn(),
      imageEdit: vi.fn(async req => {
        requests.push(['image-edit', req]);
        return { pixels, summary: 'Recolored the locker.', measurements: {}, chargedMicros: 1, costStatus: 'actual' as const };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask), { now: () => 1234 });
    await controller.start(makeTaskInput('Recolor the metal locker to navy blue.', source, mask, {
      areaOrigin, maxImageCostMicros: kind === 'image-edit' ? 100_000 : 0,
    }));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
    expect(worker.experimentBatch).not.toHaveBeenCalled();
    expect(requests.map(([path]) => path)).toEqual(retry ? ['turn', kind, 'turn', 'turn', kind, 'turn'] : ['turn', kind, 'turn']);
    // Captured by replaying this fixture against main's controller at dffcf55d19cfa42912df21dd1ce5bba0cb4b1083.
    const mainDigests = {
      'experiment': [
        '6fd2ec764fa59ec9424aa0cca1859b3b2e813399b9d462dbe43a1760264e50a2',
        'f649006d8cc5e820fff3e591a6612bb09ad912f05fc15a2c860ab29cd1f912cd',
        '0336ca6cd8c5a9d4a9776c219a07b84425e81b339cf1d026deb6535d655c8a40',
      ],
      'image-edit': [
        '0a8d3eb249251c8b2de8840d92a050b33dd3e81d46bcdc638b7c41e976f49b7d',
        '0fe99792a6052326592518c7df60c85400408f65848f43777786fdc9d0f6403c',
        '4cbd366b4a30b55a1d4634373dd3c73b040939dae3c35028cc00c8727267d36c',
      ],
      'experiment-retry': [
        '6fd2ec764fa59ec9424aa0cca1859b3b2e813399b9d462dbe43a1760264e50a2',
        'cead9f3bebb10e5728e9dad5b861a72d5d67695efefd3deed3c9e10d40a291e4',
        '0336ca6cd8c5a9d4a9776c219a07b84425e81b339cf1d026deb6535d655c8a40',
        '0762c660c396bb01debf914bfade12242abab847a331f3d50ae445ccbc981e34',
        '87561810b0d2a3a27879a79f1de5f41951ba1bd7655d80291ff2e405cff2438c',
        'c3b41cc1c6e21d070b7c8ab7688f04eb387b21dcf110951c295cd53820e7f06c',
      ],
    };
    const wireDigests = requests.map(([, request]) => createHash('sha256').update(JSON.stringify(request)).digest('hex'));
    expect(wireDigests).toEqual(mainDigests[retry ? 'experiment-retry' : kind]);
    controller.dispose();
  });

  it('promotes an easy task into multi-plan branching after the first reviewed candidate gets a major revise finding', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const plannerRequests: GeneralImageModelRequest[] = [];
    let plannerTurn = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false, true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurn += 1;
          plannerRequests.push(req);
          if (plannerTurn === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Recolor the locker door to navy blue.'],
              summary: 'Simple recolor task.',
              difficulty: 'easy',
            });
          }
          if (plannerTurn === 2) {
            return generalImageTestTurn(req, {
              kind: 'experiment',
              program: 'def edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0)',
              explanation: 'First single-plan attempt.',
              requirementIds: ['req-1'],
            });
          }
          return generalImageTestTurn(req, {
            kind: 'finish',
            outcome: 'partial',
            summary: 'Captured branching trigger after first major revise.',
            unmet: [],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'revise',
          summary: 'Color shifted across the locker seam with a major artifact.',
          issues: ['Major color band across locker door.'],
          metRequirementIds: [],
          unmetRequirementIds: ['req-1'],
          qualityEvidence: {
            version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
            viewSetDigest: req.qualityEvidence!.viewSetDigest,
            findings: [{
              requirementId: 'req-1',
              viewIds: req.qualityEvidence!.views.slice(0, 2).map(v => v.viewId),
              bbox: { x: 0.05, y: 0.05, width: 0.45, height: 0.8 },
              category: 'lighting',
              sourceObservation: 'Uniform painted door.',
              candidateObservation: 'Severe color band.',
              origin: 'introduced',
              disposition: 'defect',
              severity: 'major',
              confidence: 'high',
              suggestedIntervention: 'local-compositing',
            }],
          },
        });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [80, 90, 140, 255]),
        report: { summary: 'First attempt.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput('Recolor the metal locker to navy blue.', source, mask, { requireInitialPlan: true }));

    expect(plannerRequests).toHaveLength(3);
    expect(plannerRequests[0]!.multiPlan).toBeUndefined();
    expect(plannerRequests[1]!.multiPlan).toBeUndefined();
    expect(plannerRequests[2]!.multiPlan).toMatchObject({
      trigger: 'first-candidate-major-or-global-revise',
      minPlans: 2,
      maxPlans: 3,
    });
    controller.dispose();
  });

  it.each([true, false])('offers an independent first-plan difficulty trigger when enabled (%s)', async enabled => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const requests: GeneralImageModelRequest[] = [];
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async req => {
        requests.push(req);
        return generalImageTestTurn(req, requests.length === 1
          ? { kind: 'plan', requirements: ['Turn the door navy.'], summary: 'Recolor the door.', difficulty: 'hard' }
          : { kind: 'finish', outcome: 'partial', summary: 'Planned the recolor.', unmet: [] });
      }),
      experiment: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask), { plannerDifficultyTrigger: enabled });
    try {
      await controller.start(makeTaskInput('Recolor the metal locker to navy blue.', source, mask, { requireInitialPlan: true }));
      expect(requests).toHaveLength(2);
      expect(requests[0]).toMatchObject({ planAllowed: true, planRequired: true });
      expect(requests[0]!.multiPlan).toBeUndefined();
      if (enabled) {
        expect(requests[0]!.planDifficultyAllowed).toBe(true);
        expect(requests[1]!.multiPlan).toMatchObject({ trigger: 'planner-rated-hard' });
      } else {
        expect(requests[0]).not.toHaveProperty('planDifficultyAllowed');
        expect(requests[1]!.multiPlan).toBeUndefined();
      }
      expect(requests[1]).not.toHaveProperty('planDifficultyAllowed');
      expect(worker.experiment).not.toHaveBeenCalled();
    } finally {
      controller.dispose();
    }
  });

  it('triggers branching on hard intent, runs K=3 plans concurrently with pixel lock & delivery gate, reviews on ONE sheet, and records all branches in the ledger', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const seenRequests: GeneralImageModelRequest[] = [];
    let activeExp = 0;
    let peakExp = 0;
    const expResolvers: Array<() => void> = [];

    const candA = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [70, 80, 90, 255]);
    const candB = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [40, 120, 80, 255]);
    const candC = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [160, 110, 60, 255]);

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(true)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenRequests.push(req);
        if (req.role === 'planner') {
          expect(req.multiPlan).toBeDefined();
          expect(req.multiPlan!.trigger).toBe('hard-intent');
          expect(req.multiPlan!.maxPaidImageBranches).toBe(0);
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Try three distinct Python glass strategies.',
            plans: [
              {
                id: 'plan-a',
                strategy: 'glass-recess-v2',
                base: 'source',
                helpers: ['glass_recess'],
                action: {
                  kind: 'experiment',
                  program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)',
                  explanation: 'Recess interiors via glass_recess.',
                },
              },
              {
                id: 'plan-b',
                strategy: 'harmonize-glass-tone',
                base: 'source',
                helpers: ['harmonize_subject_to_scene'],
                action: {
                  kind: 'experiment',
                  program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)',
                  explanation: 'Harmonize interior tone.',
                },
              },
              {
                id: 'plan-c',
                strategy: 'contact-shadow',
                base: 'source',
                helpers: ['add_contact_shadow'],
                action: { kind: 'experiment', program: '# C\ndef edit(images, context): pass', explanation: 'Ground the contents.' },
              },
            ],
          });
        }

        // Critic receives ONE batchReview contact sheet with A, B, C!
        expect(req.batchReview).toBeDefined();
        expect(req.batchReview!.candidates.map(c => c.label)).toEqual(['A', 'B', 'C']);
        // Critic ranks C #1 (which FAILS delivery gate) and A #2 (which passes delivery gate) -> gate must promote A!
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['C', 'A', 'B'],
          winnerLabel: 'C',
          summary: 'C had the best depth, A was clean, B stayed too bright.',
          candidates: [
            { label: 'C', verdict: 'accept', summary: 'Deepest glass.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'A', verdict: 'accept', summary: 'Clean recessed glass.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            {
              label: 'B',
              verdict: 'revise',
              summary: 'Interiors remained too flat.',
              issues: ['Flat interiors'],
              metRequirementIds: [],
              unmetRequirementIds: [],
              findings: [{
                requirementId: 'req-1',
                bbox: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
                category: 'lighting',
                sourceObservation: 'Flat items.',
                candidateObservation: 'Still bright and flat.',
                origin: 'inherited',
                disposition: 'defect',
                severity: 'major',
                confidence: 'high',
                suggestedIntervention: 'regenerate',
              }],
            },
          ],
        });
      }),
      experiment: vi.fn(async (req): Promise<GeneralImageExperimentOutcome> => {
        activeExp += 1;
        peakExp = Math.max(peakExp, activeExp);
        await new Promise<void>(resolve => {
          expResolvers.push(resolve);
          if (expResolvers.length === 3) for (const r of expResolvers.splice(0)) r();
        });
        activeExp -= 1;
        return {
          kind: 'candidate',
          pixels: req.program.includes('# A') ? candA : req.program.includes('# B') ? candB : candC,
          report: { summary: req.program.includes('# A') ? 'Ran A.' : 'Ran B.', measurements: {} },
        };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    // Delivery gate vetoes candidate-3 (branch C) while passing A and B!
    const gate = vi.fn((candidate: { id: string }) => ({
      pass: candidate.id !== 'candidate-3',
      failures: candidate.id === 'candidate-3' ? ['person-identity'] : [],
      measured: ['person-identity'],
    }));

    const controller = makeController(worker, makeCanvas(source, mask), {
      deliveryPolicy: { gateVetoesAccept: true, gate },
    });

    await controller.start(makeTaskInput(
      'Make what you see through the locker glass look real with natural depth.',
      source,
      mask,
      { maxImageCostMicros: 100_000 },
    ));

    const view = controller.getSnapshot();
    // 1 planner call + 1 critic call for ALL 3 candidates!
    expect(seenRequests.filter(r => r.role === 'planner')).toHaveLength(1);
    expect(seenRequests.filter(r => r.role === 'critic')).toHaveLength(1);
    expect(peakExp).toBe(3);
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(view.candidates.map(candidate => candidate.measurement.maxOutsideMaskDelta)).toEqual([0, 0, 0]);
    // Delivery gate vetoed C (#1) and promoted A (#2, candidate-1)!
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.phase).toBe('ready');
    // Non-winner B's findings are preserved on the candidate & attempt records!
    const candBRecord = view.candidates.find(c => c.id === 'candidate-2')!;
    expect(candBRecord.qualityEvidence?.findings).toHaveLength(1);
    expect(view.attempts).toHaveLength(3);
    controller.dispose();
  });

  it.each(['paid', 'CURRENT', 'repair-integration'])('refuses a concurrent %s plan before dispatch', async kind => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const blocked = kind === 'paid'
      ? { kind: 'image-edit', prompt: 'Replace the glass', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Paid edit.' }
      : { kind: 'experiment', input: kind, program: 'blocked', explanation: 'Continuation.' };
    let calls = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async req => {
        if (calls++ > 0) return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'Finished.', unmet: [] });
        const proposal = twoPlans();
        const turn = generalImageTestTurn(req, proposal);
        // Simulate an adapter returning a raw proposal outside its typed contract.
        return { ...turn, proposal: { ...proposal, plans: [proposal.plans[0], { ...proposal.plans[1], action: blocked }] } } as unknown as ReturnType<typeof generalImageTestTurn>;
      }),
      experiment: vi.fn(),
      experimentBatch: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask, { maxImageCostMicros: 150_000 }));
    expect(worker.experimentBatch).not.toHaveBeenCalled();
    expect(worker.experiment).not.toHaveBeenCalled();
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', imageCostMicros: 0 });
    expect(calls).toBe(2);
    controller.dispose();
  });

  it('offers only single-plan work for an unbounded hard task and asks before a whole-photo image edit', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async req => {
        expect(req.multiPlan).toBeUndefined();
        return generalImageTestTurn(req, { kind: 'image-edit', prompt: 'Ground the locker bank in the warehouse.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Add contact shadows.' });
      }),
      experiment: vi.fn(),
      experimentBatch: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source));
    await controller.start(makeTaskInput('Make the lockers sit in the room with contact shadows.', source, null, { maxImageCostMicros: 150_000 }));
    expect(worker.experimentBatch).not.toHaveBeenCalled();
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'needs-input', imageCostMicros: 0 });
    controller.dispose();
  });

  it('offers the composite batch as soon as a bounded source region exists and forwards auxiliary masks', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
    const makeRegion = async (id: string, width: number): Promise<GeneralImageRegionResource> => {
      const alpha = Uint8Array.from({ length: 64 }, (_, index) => index % 8 < width ? 255 : 0);
      return {
        id, taskId: 'task-1', intentEpoch: 0, sourceAssetId: source.id, sourceSha256,
        maskSha256: await sha256Bytes(alpha), width: 8, height: 8, version: 1,
        bounds: { x: 0, y: 0, width, height: 8 }, coverage: width / 8,
        provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64),
        score: 0.9, scoreKind: 'detector-confidence', parentIds: [], overlayPreviewId: null,
        alpha8Base64: Buffer.from(alpha).toString('base64'),
      };
    };
    const [broad, floor] = await Promise.all([makeRegion('scene', 8), makeRegion('floor', 4)]);
    const operation = (text: string) => ({
      kind: 'region' as const, explanation: 'Locate the target.',
      operation: { kind: 'segment' as const, sourceAssetId: source.id, modelId: 'sam3.1-multiplex' as const,
        prompt: { kind: 'text' as const, text, exemplarBox: null } },
    });
    const proposals = twoPlans();
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        ...makeStatus(false),
        regionCapabilities: [{ modelId: 'sam3.1-multiplex' as const, checkpointSha256: 'c'.repeat(64),
          scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      region: vi.fn()
        .mockResolvedValueOnce({ regions: [broad], outcome: { kind: 'instances', matchedCount: 1, returnedCount: 1, hasMore: false } })
        .mockResolvedValueOnce({ regions: [floor], outcome: { kind: 'instances', matchedCount: 1, returnedCount: 1, hasMore: false } }),
      propose: vi.fn()
        .mockImplementationOnce(async req => {
          expect(req.multiPlan).toBeUndefined();
          return generalImageTestTurn(req, operation('scene'));
        })
        .mockImplementationOnce(async req => {
          expect(req.multiPlan).toBeUndefined();
          return generalImageTestTurn(req, operation('floor'));
        })
        .mockImplementationOnce(async req => {
          expect(req.multiPlan?.trigger).toBe('hard-intent');
          return generalImageTestTurn(req, {
            ...proposals, plans: proposals.plans.map(plan => ({
              ...plan, action: { ...plan.action, targetRegionId: floor.id, maskRegionIds: [broad.id] },
            })),
          });
        })
        .mockImplementation(async req => generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'Finished.', unmet: [] })),
      experiment: vi.fn(),
      experimentBatch: vi.fn(async () => ({ subjectExclusions: null, outcomes: [] })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const canvas = makeCanvas(source);
    const controller = makeController(worker, canvas);
    await controller.start(makeTaskInput('The lockers look pasted onto the floor. Make them sit in the room.', source, null, { areaOrigin: 'engine' }));
    expect(worker.experimentBatch).toHaveBeenCalledOnce();
    expect(worker.experimentBatch).toHaveBeenCalledWith(expect.objectContaining({
      experiments: Array.from({ length: 2 }, () => expect.objectContaining({ targetRegionId: floor.id, maskRegionIds: [broad.id], assets: [source] })),
    }), expect.any(AbortSignal), expect.any(Function));
    expect(worker.imageEdit).not.toHaveBeenCalled();
    expect(canvas.publish).not.toHaveBeenCalled();
    controller.dispose();
  });

  it.each([49_999, 100_000])('uses the serial image path and its allowance after the batch (%i micros)', async maxImageCostMicros => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const pixels = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]);
    const calls: string[] = [];
    let plannerTurns = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async req => {
        if (req.role === 'planner') {
          plannerTurns += 1;
          if (plannerTurns === 1) return generalImageTestTurn(req, twoPlans());
          if (plannerTurns === 2) return generalImageTestTurn(req, { kind: 'image-edit', prompt: 'Refine the glass.', sourceAssetId: 'source', maskAssetId: 'mask', explanation: 'Follow up.' });
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'No allowance left.', unmet: [] });
        }
        if (req.batchReview) {
          calls.push('batch-review');
          return generalImageTestTurn(req, {
            kind: 'batch-critique', ranking: ['A', 'B'], winnerLabel: 'A', summary: 'Both could use more work.',
            candidates: (['A', 'B'] as const).map(label => ({ label, verdict: 'revise', summary: 'Refine glass.', issues: [], metRequirementIds: [], unmetRequirementIds: ['req-1'], findings: [] })),
          });
        }
        return generalImageTestTurn(req, { kind: 'critique', verdict: 'accept', summary: 'Refined the glass.', issues: [] });
      }),
      experiment: vi.fn(),
      experimentBatch: vi.fn(async () => {
        calls.push('batch');
        return { subjectExclusions: null, outcomes: [pixels, pixels].map(candidate => ({ kind: 'candidate' as const, pixels: candidate, report: { summary: 'Draft.', measurements: {} } })) };
      }),
      imageEdit: vi.fn(async () => {
        calls.push('image-edit');
        return { pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [160, 80, 95, 255]), summary: 'Refined.', measurements: {}, chargedMicros: 12_000, costStatus: 'actual' as const };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask, { maxImageCostMicros }));
    expect(calls).toEqual(maxImageCostMicros >= 50_000 ? ['batch', 'batch-review', 'image-edit'] : ['batch', 'batch-review']);
    expect(controller.getSnapshot().imageCostMicros).toBe(maxImageCostMicros >= 50_000 ? 12_000 : 0);
    controller.dispose();
  });

  it('caps batch critic 100%/200% zoom crops to at most the top 2 candidates', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    let criticTurn = 0;
    const criticRequests: GeneralImageModelRequest[] = [];

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Run 3 distinct Python plans.',
            plans: [
              { id: 'a', strategy: 'glass-recess', base: 'source', helpers: ['glass_recess'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
              { id: 'b', strategy: 'harmonize', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
              { id: 'c', strategy: 'contact-shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# C\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'C' } },
            ],
          });
        }
        criticTurn += 1;
        criticRequests.push(req);
        if (criticTurn === 1) {
          return generalImageTestTurn(req, {
            kind: 'inspect',
            shortlist: ['A', 'C'],
            views: [
              { assetId: 'candidate-1', rect: { x: 0, y: 0, width: 4, height: 4 }, zoom: 2 },
              { assetId: 'candidate-3', rect: { x: 0, y: 0, width: 4, height: 4 }, zoom: 2 },
            ],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['C', 'A', 'B'],
          winnerLabel: 'C',
          summary: 'C wins after 200% inspection of top 2.',
          candidates: [
            { label: 'C', verdict: 'accept', summary: 'Best detail.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'A', verdict: 'revise', summary: 'Slight halo.', issues: ['Halo'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'revise', summary: 'Too flat.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async (req) => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], req.program.includes('# A') ? [70, 70, 70, 255] : req.program.includes('# B') ? [90, 90, 90, 255] : [120, 120, 120, 255]),
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
    ));
    expect(criticRequests).toHaveLength(2);
    // Turn 2 critic received 200% zoom crops for ONLY top-2 candidates (candidate-1 & candidate-3), never candidate-2!
    const cropAssetIds = criticRequests[1]!.previews.filter(p => p.crop).map(p => p.assetId);
    expect(cropAssetIds).toContain('candidate-1');
    expect(cropAssetIds).toContain('candidate-3');
    expect(cropAssetIds).not.toContain('candidate-2');
    expect(criticRequests[1]!.batchReview?.shortlistedCandidateIds).toEqual(['candidate-1', 'candidate-3']);
    expect(controller.getSnapshot().selectedCandidateId).toBe('candidate-3');
    controller.dispose();

    // Candidate C's crop is refused before it leaves the browser when the shortlist says A and B.
    let inconsistentCriticTurn = 0;
    const inconsistentWorker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          return generalImageTestTurn(req, {
            kind: 'multi-plan',
            explanation: 'Run 3 distinct Python plans.',
            plans: [
              { id: 'a', strategy: 'glass-recess', base: 'source', helpers: ['glass_recess'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
              { id: 'b', strategy: 'harmonize', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
              { id: 'c', strategy: 'contact-shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# C\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'C' } },
            ],
          });
        }
        inconsistentCriticTurn += 1;
        if (inconsistentCriticTurn === 1) {
          return generalImageTestTurn(req, {
            kind: 'inspect',
            shortlist: ['A', 'B'],
            views: [{ assetId: 'candidate-3', rect: { x: 0, y: 0, width: 4, height: 4 }, zoom: 2 }],
          });
        }
        expect(req.previews.filter(preview => preview.crop)).toEqual([]);
        expect(req.batchReview?.shortlistedCandidateIds).toBeUndefined();
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['A', 'B', 'C'],
          winnerLabel: 'A',
          summary: 'A and B ranked ahead of inspected C.',
          candidates: [
            { label: 'A', verdict: 'accept', summary: 'Best A.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'revise', summary: 'Second B.', issues: ['Minor'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'C', verdict: 'revise', summary: 'Third C.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async req => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], req.program.includes('# A') ? [70, 70, 70, 255] : req.program.includes('# B') ? [90, 90, 90, 255] : [120, 120, 120, 255]),
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const inconsistentController = makeController(inconsistentWorker, makeCanvas(source, mask));
    await inconsistentController.start(makeTaskInput(
      'Make what you see through the locker glass look real.',
      source,
      mask,
    ));
    expect(inconsistentController.getSnapshot()).toMatchObject({ phase: 'ready', selectedCandidateId: 'candidate-1', inspections: 0 });
    inconsistentController.dispose();
  });

  it('offers merge_candidate_regions with both complementary candidates as inputs on the next planner turn', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const plannerRequests: GeneralImageModelRequest[] = [];
    const experimentRequests: Array<{ assetIds: readonly string[]; program: string }> = [];
    let plannerCall = 0;

    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerCall += 1;
          plannerRequests.push(req);
          if (plannerCall === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Match cool warehouse lighting on lockers.', 'Add realistic floor contact shadow.'],
              summary: 'Ground composite lockers.',
              difficulty: 'hard',
            });
          }
          if (plannerCall === 2) {
            return generalImageTestTurn(req, {
              kind: 'multi-plan',
              explanation: 'Try lighting harmonize vs contact shadow.',
              plans: [
                { id: 'a', strategy: 'cool-lighting', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Cool lighting.', requirementIds: ['req-1'] } },
                { id: 'b', strategy: 'floor-shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'Floor shadow.', requirementIds: ['req-2'] } },
              ],
            });
          }
          // Turn 3: planner sees complementaryMerge and calls merge_candidate_regions!
          return generalImageTestTurn(req, {
            kind: 'experiment',
            program: '# MERGE\ndef edit(images, context):\n    return merge_candidate_regions(images["previous-candidate"], images["donor-candidate"], images["mask"][..., 3] > 0)',
            explanation: 'Merge cool lighting from A with floor shadow from B.',
            requirementIds: ['req-1', 'req-2'],
          });
        }
        // Critic turn 1: batch critique showing complementary strengths (A meets req-1, B meets req-2).
        if (req.batchReview) {
          return generalImageTestTurn(req, {
            kind: 'batch-critique',
            ranking: ['A', 'B'],
            winnerLabel: 'A',
            summary: 'A solved cool lighting; B solved floor contact shadow.',
            candidates: [
              {
                label: 'A',
                verdict: 'revise',
                summary: 'Cool lighting matches, missing floor shadow.',
                issues: ['Missing floor shadow.'],
                metRequirementIds: ['req-1'],
                unmetRequirementIds: ['req-2'],
                findings: [{ requirementId: 'req-2', bbox: { x: 0.1, y: 0.7, width: 0.7, height: 0.2 }, category: 'contact', sourceObservation: 'No shadow.', candidateObservation: 'No floor shadow.', origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' }],
              },
              {
                label: 'B',
                verdict: 'revise',
                summary: 'Floor shadow looks real, lockers stayed warm.',
                issues: ['Warm lockers.'],
                metRequirementIds: ['req-2'],
                unmetRequirementIds: ['req-1'],
                findings: [{ requirementId: 'req-1', bbox: { x: 0.1, y: 0.1, width: 0.7, height: 0.5 }, category: 'lighting', sourceObservation: 'Warm lockers.', candidateObservation: 'Still warm.', origin: 'inherited', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' }],
              },
            ],
          });
        }
        // Critic turn 2: accepts merged candidate!
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Combined cool lighting and realistic floor contact shadow.',
          issues: [],
          metRequirementIds: ['req-1', 'req-2'],
          unmetRequirementIds: [],
        });
      }),
      experiment: vi.fn(async (req): Promise<GeneralImageExperimentOutcome> => {
        experimentRequests.push({ assetIds: req.assets.map((a: GeneralImageAsset) => a.id), program: req.program });
        const fill: readonly [number, number, number, number] = req.program.includes('# MERGE')
          ? [140, 180, 210, 255]
          : req.program.includes('# A')
            ? [60, 90, 140, 255]
            : [110, 80, 50, 255];
        return {
          kind: 'candidate',
          pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], fill),
          report: { summary: 'Executed.', measurements: {} },
        };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput(
      'Make the lockers sit in the room naturally with realistic floor contact shadows and matching lighting.',
      source,
      mask,
      { requireInitialPlan: true },
    ));

    // Turn 3 planner request received complementaryMerge offering merge_candidate_regions + both inputs!
    const turn3 = plannerRequests[2]!;
    expect(turn3.multiPlan?.complementaryMerge).toEqual({
      primaryCandidateId: 'candidate-1',
      donorCandidateId: 'candidate-2',
      primaryAssetId: 'previous-candidate',
      donorAssetId: GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID,
      primaryStrengths: ['met:req-1'],
      donorStrengths: ['met:req-2'],
      suggestedHelper: 'merge_candidate_regions',
    });
    expect(turn3.feedback).toContain('plan=A:cool-lighting');
    expect(turn3.feedback).toContain('plan=B:floor-shadow');

    // Merge experiment received BOTH previous-candidate AND donor-candidate!
    const mergeExp = experimentRequests.find(e => e.program.includes('# MERGE'))!;
    expect(mergeExp.assetIds).toContain('previous-candidate');
    expect(mergeExp.assetIds).toContain(GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID);
    expect(controller.getSnapshot().phase).toBe('ready');
    controller.dispose();
  });

  it('never marks, selects, wins, or keeps a candidate that failed the delivery gate or hard checks, and returns no winner when all batch candidates fail', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const candA = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [70, 80, 90, 255]);
    const candB = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [40, 120, 80, 255]);

    const makePlans = () => ({
      kind: 'multi-plan' as const,
      explanation: 'Run two distinct Python glass strategies.',
      plans: [
        { id: 'a', strategy: 'glass-recess', base: 'source' as const, helpers: ['glass_recess'], action: { kind: 'experiment' as const, program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
        { id: 'b', strategy: 'harmonize', base: 'source' as const, helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment' as const, program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
      ],
    });

    // Scenario 1: A fails delivery gate, B passes; critic marks BOTH accept with ranking ['A', 'B'].
    const canvas1 = makeCanvas(source, mask);
    const worker1: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') return generalImageTestTurn(req, makePlans());
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['A', 'B'],
          winnerLabel: 'A',
          summary: 'Both look good; A slightly ahead.',
          candidates: [
            { label: 'A', verdict: 'accept', summary: 'Clean glass A.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'accept', summary: 'Clean glass B.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async req => ({
        kind: 'candidate' as const,
        pixels: req.program.includes('# A') ? candA : candB,
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const gate1 = vi.fn((candidate: { id: string }) => ({
      pass: candidate.id !== 'candidate-1',
      failures: candidate.id === 'candidate-1' ? ['person-identity'] : [],
      measured: ['person-identity'],
    }));
    const controller1 = makeController(worker1, canvas1, { deliveryPolicy: { gateVetoesAccept: false, gate: gate1 } });
    await controller1.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));

    const view1 = controller1.getSnapshot();
    const failedA = view1.candidates.find(c => c.id === 'candidate-1')!;
    const passedB = view1.candidates.find(c => c.id === 'candidate-2')!;
    // A failed the delivery gate -> MUST NEVER be marked accepted!
    expect(failedA.review).not.toBe('accepted');
    expect(passedB.review).toBe('accepted');
    expect(view1.selectedCandidateId).toBe('candidate-2');
    expect(view1.journal.some(item => item.summary.includes('winner B (candidate-2)'))).toBe(true);
    // Attempting to select failed candidate A must be refused; selection stays on passing B!
    controller1.selectCandidate('candidate-1');
    expect(controller1.getSnapshot().selectedCandidateId).toBe('candidate-2');
    controller1.dispose();

    // Scenario 2: Every batch candidate fails the delivery gate -> pickGatePassingBatchWinner returns null, no winner, nothing selected, Keep refused!
    const canvas2 = makeCanvas(source, mask);
    let plannerTurn2 = 0;
    const worker2: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurn2 += 1;
          if (plannerTurn2 === 1) return generalImageTestTurn(req, makePlans());
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'All candidates failed the gate.', unmet: ['person-identity'] });
        }
        return generalImageTestTurn(req, {
          kind: 'batch-critique',
          ranking: ['A', 'B'],
          winnerLabel: 'A',
          summary: 'A ranked first.',
          candidates: [
            { label: 'A', verdict: 'accept', summary: 'Glass A.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
            { label: 'B', verdict: 'accept', summary: 'Glass B.', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          ],
        });
      }),
      experiment: vi.fn(async req => ({
        kind: 'candidate' as const,
        pixels: req.program.includes('# A') ? candA : candB,
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const gateEntered = deferred<void>();
    const gateResult = deferred<{ pass: boolean; failures: string[]; measured: string[] }>();
    const allFailGate = vi.fn(() => {
      gateEntered.resolve();
      return gateResult.promise;
    });
    const controller2 = createGeneralImageFollowupController(
      () => makeController(worker2, canvas2, { deliveryPolicy: { gateVetoesAccept: false, gate: allFailGate } }),
      canvas2,
    );
    const allFailRun = controller2.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));
    await gateEntered.promise;
    const followups = generalImageFollowups(controller2)!;
    expect(followups.snapshot().count).toBe(1);
    followups.strength(0.5);
    expect(followups.snapshot().strength).toBe(0.5);
    expect(await controller2.keep('human')).toEqual({ status: 'invalid' });
    expect(canvas2.publish).not.toHaveBeenCalled();
    const followup = followups.send('Make the tint cooler.');
    expect(followups.snapshot().busy).toBe(false);
    await followup;
    gateResult.resolve({ pass: false, failures: ['person-identity'], measured: ['person-identity'] });
    await allFailRun;

    const view2 = controller2.getSnapshot();
    expect(view2.candidates.every(c => c.review !== 'accepted')).toBe(true);
    expect(view2.selectedCandidateId).toBeNull();
    expect(view2.incumbentCandidateId).toBeNull();
    expect(followups.snapshot().count).toBe(0);
    // Neither model Keep nor human Keep may publish a gate-failed candidate!
    controller2.selectCandidate('candidate-1');
    expect(controller2.getSnapshot().selectedCandidateId).toBeNull();
    expect(await controller2.keep()).toEqual({ status: 'invalid' });
    expect(await controller2.keep('human')).toEqual({ status: 'invalid' });
    expect(canvas2.publish).not.toHaveBeenCalled();

    // Direct helper check: when every candidate fails the gate, pickGatePassingBatchWinner returns null!
    const directPicked = pickGatePassingBatchWinner(
      {
        kind: 'batch-critique',
        ranking: ['A', 'B'],
        winnerLabel: 'A',
        summary: 'A ranked first.',
        candidates: [
          { label: 'A', verdict: 'accept', summary: 'A', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
          { label: 'B', verdict: 'accept', summary: 'B', issues: [], metRequirementIds: [], unmetRequirementIds: [], findings: [] },
        ],
      },
      new Map([['A', view2.candidates[0]!], ['B', view2.candidates[1]!]]),
      () => false,
    );
    expect(directPicked).toBeNull();
    controller2.dispose();

    // Scenario 3: Keep re-checks the delivery gate on a selected candidate even if Keep is clicked while review/gate is still in flight.
    const canvas3 = makeCanvas(source, mask);
    let criticStarted!: () => void;
    const criticStartedPromise = new Promise<void>(resolve => { criticStarted = resolve; });
    let resolveAsyncGate!: (res: { pass: boolean; failures: readonly string[]; measured: readonly string[] }) => void;
    const worker3: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn((req: GeneralImageModelRequest, signal: AbortSignal) => {
        if (req.role === 'planner') {
          return Promise.resolve(generalImageTestTurn(req, {
            kind: 'experiment',
            program: 'def edit(images, context):\n    return recolor_to_target(images["source"], images["mask"][..., 3] > 0)',
            explanation: 'Recolor.',
          }));
        }
        criticStarted();
        return new Promise<never>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: candA,
        report: { summary: 'Done.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const failingAsyncGate = vi.fn(() => new Promise<{ pass: boolean; failures: readonly string[]; measured: readonly string[] }>(resolve => {
      resolveAsyncGate = resolve;
    }));
    const controller3 = makeController(worker3, canvas3, { deliveryPolicy: { gateVetoesAccept: true, gate: failingAsyncGate } });
    const run3 = controller3.start(makeTaskInput('Recolor the locker door.', source, mask));
    await criticStartedPromise;
    expect(controller3.getSnapshot().selectedCandidateId).toBe('candidate-1');
    // User invokes Keep while review & gate are still in flight -> Keep MUST await and re-check the delivery gate!
    const keepPromise = controller3.keep('human');
    resolveAsyncGate({ pass: false, failures: ['person-identity'], measured: ['person-identity'] });
    expect(await keepPromise).toEqual({ status: 'invalid' });
    expect(canvas3.publish).not.toHaveBeenCalled();
    controller3.stop();
    await run3;
    controller3.dispose();
  });

  it.each(['stop', 'supersede'] as const)('discards a batch that loses ownership inside retention (%s)', async mode => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const waiting = deferred<void>();
    const retention = deferred<boolean>();
    const retain = vi.spyOn(GeneralImageWorkingInputs.prototype, 'retain').mockImplementationOnce(async () => {
      waiting.resolve();
      return retention.promise;
    });
    const pixels = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]);
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async req => generalImageTestTurn(req, req.goal.startsWith('Make') ? twoPlans() : { kind: 'finish', outcome: 'partial', summary: 'New task.', unmet: [] })),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels, report: { summary: 'Old result.', measurements: {} },
        // Retention is explicitly held by the test above while the task lifecycle changes.
        workingOutput: { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA } as NonNullable<Extract<GeneralImageExperimentOutcome, { kind: 'candidate' }>['workingOutput']>,
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask));
    try {
      const oldRun = controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask, { maxImageCostMicros: 150_000 }));
      await waiting.promise;
      controller.stop();
      if (mode === 'supersede') await controller.start(makeTaskInput('Recolor the locker.', source, mask));
      const before = controller.getSnapshot();
      retention.resolve(true);
      await oldRun;
      expect(controller.getSnapshot()).toMatchObject({
        taskId: before.taskId, phase: before.phase, candidates: [], attempts: [], journal: before.journal,
      });
      expect(retain).toHaveBeenCalledOnce();
    } finally {
      retention.resolve(false);
      retain.mockRestore();
      controller.dispose();
    }
  });

  it('does not write hold activity when a subscriber stops on the batch hold notification', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async req => generalImageTestTurn(req, twoPlans())),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const,
        pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]),
        report: { summary: 'Draft.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask));
    controller.setPace('each-candidate');
    let stopped: ReturnType<typeof controller.getSnapshot> | undefined;
    const unsubscribe = controller.subscribe(() => {
      const snapshot = controller.getSnapshot();
      if (snapshot.phase !== 'held' || snapshot.holdPoint !== 'before-critic') return;
      controller.stop();
      stopped = controller.getSnapshot();
    });
    try {
      await controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));
      expect(stopped?.phase).toBe('stopped');
      expect(controller.getSnapshot().journal).toEqual(stopped?.journal);
      expect(vi.mocked(worker.propose).mock.calls.map(([req]) => req.role)).toEqual(['planner']);
    } finally {
      unsubscribe();
      controller.dispose();
    }
  });

  it('notifies Ask to drop a draft whose delivery gate fails after Stop and retirement', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const pixels = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]);
    const gateStarted = deferred<void>();
    const gateResult = deferred<{ pass: boolean; failures: string[]; measured: string[] }>();
    const gate = vi.fn(() => {
      gateStarted.resolve();
      return gateResult.promise;
    });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async req => generalImageTestTurn(req, twoPlans())),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels, report: { summary: 'Draft.', measurements: {} } })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const canvas = makeCanvas(source, mask);
    const ask = createGeneralImageFollowupController(
      () => makeController(worker, canvas, { deliveryPolicy: { gate } }), canvas,
    );
    const followups = generalImageFollowups(ask)!;
    const onChange = vi.fn(() => ask.getSnapshot().selectedCandidateId);
    const unsubscribe = ask.subscribe(onChange);
    const running = ask.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));
    const failure = { pass: false, failures: ['person-identity'], measured: ['person-identity'] };
    try {
      await gateStarted.promise;
      expect(followups.snapshot().count).toBe(1);
      expect(followups.preview()).toMatchObject(pixels);
      ask.stop();
      await vi.waitFor(() => expect(ask.getSnapshot()).toMatchObject({ phase: 'stopped', activeRequest: null }));
      expect(worker.cancel).toHaveBeenCalledTimes(1);
      expect(followups.snapshot().count).toBe(1);
      const stoppedAttempts = ask.getSnapshot().attempts;
      expect(stoppedAttempts.length).toBeGreaterThan(0);
      onChange.mockClear();
      gateResult.resolve(failure);
      await running;
      expect(onChange).toHaveReturnedWith(null);
      expect(followups.snapshot()).toMatchObject({ count: 0, selected: 0 });
      expect(followups.preview()).toMatchObject(source);
      expect(followups.pixels()).toBe(source);
      expect(ask.getSnapshot()).toMatchObject({ selectedCandidateId: null, candidates: [] });
      expect(ask.getSnapshot().attempts).toEqual(stoppedAttempts);
      expect(await ask.keep('human')).toEqual({ status: 'invalid' });
      expect(canvas.publish).not.toHaveBeenCalled();
    } finally {
      gateResult.resolve(failure);
      unsubscribe();
      ask.dispose();
    }
  });

  it.each(['stops', 'changes direction'])('refunds an unsent batch review after the person %s', async action => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const reviewing = deferred<void>();
    const reply = deferred<ReturnType<typeof generalImageTestTurn>>();
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async req => {
        if (req.role === 'critic') {
          reviewing.resolve();
          return reply.promise;
        }
        return generalImageTestTurn(req, req.intentEpoch === 0 ? twoPlans() : { kind: 'finish', outcome: 'partial', summary: 'Handled the new direction.', unmet: [] });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]), report: { summary: 'Draft.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask));
    const criticCeiling = GENERAL_IMAGE_TEST_POLICY.critic.maxCostMicrosPerCall;
    const run = controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask, {
      maxModelCostMicros: 1000 + criticCeiling,
    }));
    await reviewing.promise;
    if (action === 'stops') {
      controller.stop();
      await Promise.resolve();
    }
    else await controller.steer('Use a subtler effect.');
    const afterAction = controller.getSnapshot();
    expect(afterAction).toMatchObject({ modelCalls: 2, modelCostMicros: 1000 + criticCeiling });
    reply.reject(new GeneralImageUnsentModelRequestError());
    await run;
    if (action === 'stops') {
      expect(controller.getSnapshot()).toMatchObject({
        phase: 'stopped', journal: afterAction.journal, modelCalls: 1, modelCostMicros: 1000,
        tasks: [expect.objectContaining({ outcome: 'stopped', modelCalls: 1 })],
      });
    } else {
      expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', intentRevision: 1, modelCalls: 2, modelCostMicros: 2000 });
      expect(vi.mocked(worker.propose).mock.calls.some(([req]) => req.role === 'planner' && req.intentEpoch === 1)).toBe(true);
    }
    controller.dispose();
  });

  it('replans serially when the worker omits the protected batch result contract', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    let plannerTurns = 0;
    const outcome = {
      kind: 'candidate' as const, pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]),
      report: { summary: 'Draft.', measurements: {} },
    };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async req => {
        if (req.role === 'critic') return generalImageTestTurn(req, { kind: 'critique', verdict: 'accept', summary: 'Serial draft.', issues: [] });
        if (plannerTurns++ === 0) return generalImageTestTurn(req, twoPlans());
        expect(req.multiPlan).toBeUndefined();
        return generalImageTestTurn(req, { kind: 'experiment', program: 'serial', explanation: 'Use the ordinary path.' });
      }),
      experiment: vi.fn(async () => outcome),
      experimentBatch: vi.fn(async () => ({ outcomes: [outcome, outcome] } as unknown as Awaited<ReturnType<NonNullable<GeneralImageWorkerPort['experimentBatch']>>>)),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask));
    await controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));
    expect(controller.getSnapshot()).toMatchObject({
      phase: 'ready', candidates: [{ id: 'candidate-1', review: 'accepted' }],
      attempts: [{ outcome: 'failed' }, { outcome: 'failed' }, { outcome: 'candidate' }],
    });
    expect(worker.experiment).toHaveBeenCalledOnce();
    controller.dispose();
  });

  it('checks candidate bytes against the same protected area the worker reports', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const edited = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]);
    const safeBytes = pixelsModule.decodeGeneralImagePixels(edited)!;
    safeBytes.set([30, 30, 30, 255], 0);
    const safe = encodeGeneralImagePixels(8, 8, safeBytes)!;
    const allowed = new Uint8Array(64).fill(255);
    allowed[0] = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async req => generalImageTestTurn(req, req.role === 'planner'
        ? twoPlans()
        : { kind: 'critique', verdict: 'accept', summary: 'Safe result.', issues: [] })),
      experiment: vi.fn(),
      experimentBatch: vi.fn(async () => ({
        subjectExclusions: encodeBatchSubjectExclusions(allowed)!,
        outcomes: [edited, safe].map(pixels => ({ kind: 'candidate' as const, pixels, report: { summary: 'Draft.', measurements: {} } })),
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const registerCanonicalRegion = vi.fn(async () => 'protected-region');
    const controller = makeController(worker, { ...makeCanvas(source, mask), registerCanonicalRegion });
    const canonicalRegion = await createCanonicalApprovedRegion(new Uint8Array(16 * 16).fill(255, 0, 128), 16, 16);
    await controller.start({
      ...makeTaskInput('Make what you see through the locker glass look real.', source, mask),
      canonicalRegionKey: 'original-region', canonicalRegion,
    });
    expect(controller.getSnapshot()).toMatchObject({
      selectedCandidateId: 'candidate-2',
      candidates: [{ hardChecks: 'failed', review: 'rejected' }, { hardChecks: 'passed', review: 'accepted', canonicalRegionKey: 'protected-region' }],
    });
    expect(registerCanonicalRegion).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      baseRegionKey: 'original-region', workingCoordinates: true, isCurrent: expect.any(Function),
    }));
    expect(pixelsModule.decodeGeneralImagePixels(controller.followupMask!()!)![3]).toBe(0);
    expect(pixelsModule.decodeGeneralImagePixels(mask)![3]).toBe(255);
    controller.dispose();
  });

  it('rejects a branch without an outside-mask measurement and reviews the one remaining candidate normally', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const measure = vi.spyOn(pixelsModule, 'measureGeneralImageCandidate').mockReturnValueOnce({
      changedPixels: 32, totalPixels: 64, meanAbsoluteDelta: 30, maxOutsideMaskDelta: null, opaquePixels: 64,
    });
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus()),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') return generalImageTestTurn(req, twoPlans());
        expect(req.batchReview).toBeUndefined();
        expect(req.previews.filter(preview => preview.role === 'candidate').map(preview => preview.assetId)).toEqual(['candidate-2']);
        return generalImageTestTurn(req, { kind: 'critique', verdict: 'accept', summary: 'Valid survivor.', issues: [] });
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]), report: { summary: 'Draft.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, makeCanvas(source, mask));
    try {
      await controller.start(makeTaskInput('Make what you see through the locker glass look real.', source, mask));
      expect(controller.getSnapshot()).toMatchObject({
        phase: 'ready', selectedCandidateId: 'candidate-2',
        candidates: [{ hardChecks: 'failed', review: 'rejected' }, { hardChecks: 'passed', review: 'accepted' }],
      });
    } finally {
      measure.mockRestore();
      controller.dispose();
    }
  });

  it.each([false, true])('admits only one Keep after the async gate (reentrant Stop=%s)', async reentrantStop => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const entered = deferred<void>();
    const gate = deferred<{ pass: boolean; failures: string[]; measured: string[] }>();
    const canvas = makeCanvas(source, mask);
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn((req, signal) => {
        if (req.role === 'planner') return Promise.resolve(generalImageTestTurn(req, { kind: 'experiment', program: 'local', explanation: 'Recolor.' }));
        entered.resolve();
        return new Promise<never>((_resolve, reject) => signal.addEventListener('abort', () => {
          if (reentrantStop) controller.stop();
          reject(signal.reason);
        }, { once: true }));
      }),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [90, 110, 140, 255]), report: { summary: 'Draft.', measurements: {} },
      })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = makeController(worker, canvas, { deliveryPolicy: { gateVetoesAccept: true, gate: () => gate.promise } });
    const run = controller.start(makeTaskInput('Recolor the locker.', source, mask));
    await entered.promise;
    const first = controller.keep('human');
    const second = controller.keep('human');
    gate.resolve({ pass: true, failures: [], measured: ['person-identity'] });
    const results = await Promise.all([first, second]);
    expect(results.map(result => result.status)).toEqual([reentrantStop ? 'cancelled' : 'published', 'invalid']);
    expect(canvas.publish).toHaveBeenCalledTimes(reentrantStop ? 0 : 1);
    expect(controller.getSnapshot().steps).toHaveLength(reentrantStop ? 0 : 1);
    await run;
    controller.dispose();
  });

  it('produces bound batch review and repair receipts for CURRENT/REPAIR continuation and never marks local Python branches generative', async () => {
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const candA = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [80, 90, 100, 255]);
    const candB = makeMaskedEditPixels(8, 8, [30, 30, 30, 255], [60, 110, 75, 255]);
    const goal = 'Make what you see through the locker glass look real.';

    const sourceSha256 = (await generalImageWorkingPixelDigest(source))!;
    const maskSha256 = (await generalImageWorkingPixelDigest(mask))!;
    const serviceContextDigest = await digestGeneralImageImageServiceContext(IMAGE_SERVICE);
    const candADigest = (await generalImageWorkingPixelDigest(candA))!;
    const candBDigest = (await generalImageWorkingPixelDigest(candB))!;

    const makeProof = async (outputId: string, pixelsDigest: string, taskId: string, intentEpoch: number, requirements: readonly { id: string; text: string; proof?: GeneralImageModelRequest['requirements'][number]['proof'] }[]) => {
      const scopeDigest = await digestGeneralImageWorkingScope({
        taskId,
        intentEpoch,
        width: 8,
        height: 8,
        sourceSha256,
        protectionMaskSha256: maskSha256,
        serviceContextDigest,
        goal,
        userDirections: [],
        requirements,
      });
      return {
        version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA,
        taskId,
        intentEpoch,
        outputId,
        kind: 'python' as const,
        sourceSha256,
        protectionMaskSha256: maskSha256,
        scopeDigest,
        serviceContextDigest,
        width: 8,
        height: 8,
        candidatePixelDigest: pixelsDigest,
        candidatePngDigest: 'a'.repeat(64),
        effectiveMaskSha256: maskSha256,
      };
    };

    const fullStatus = (): GeneralImageWorkerStatus => ({
      ...makeStatus(true),
      workingInput: { version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA, ready: true },
      repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
      localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true },
      continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
    });

    const twoPlanProposal = {
      kind: 'multi-plan' as const,
      explanation: 'Run two distinct local Python glass strategies.',
      plans: [
        { id: 'a', strategy: 'glass-recess', base: 'source' as const, helpers: ['glass_recess'], action: { kind: 'experiment' as const, program: '# A\ndef edit(images, context):\n    return glass_recess(images["source"], images["mask"][..., 3] > 0)', explanation: 'A' } },
        { id: 'b', strategy: 'harmonize', base: 'source' as const, helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment' as const, program: '# B\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'B' } },
      ],
    };

    // Part A: Accepted batch winner with open requirement becomes CURRENT; local Python branches route to 'critic' (NOT 'expert-critic').
    let plannerTurnA = 0;
    const seenRequestsA: GeneralImageModelRequest[] = [];
    let reqsA: readonly { id: string; text: string; proof?: GeneralImageModelRequest['requirements'][number]['proof'] }[] = [];
    const workerA: GeneralImageWorkerPort = {
      status: vi.fn(async () => fullStatus()),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenRequestsA.push(req);
        if (req.role === 'planner') {
          plannerTurnA += 1;
          if (plannerTurnA === 1) {
            return generalImageTestTurn(req, { kind: 'plan', requirements: ['Recess glass reflection.', 'Balance edge contrast.'], summary: 'Two-step glass plan.' });
          }
          reqsA = req.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) }));
          if (plannerTurnA === 2) {
            return generalImageTestTurn(req, twoPlanProposal);
          }
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'CURRENT available for follow-up.', unmet: [reqsA[1]!.id] });
        }
        const boundA = req.batchWorkingReviews?.find(b => b.label === 'A');
        const r1 = reqsA[0]!.id;
        const r2 = reqsA[1]!.id;
        const proposal = {
          kind: 'batch-critique' as const,
          ranking: ['A', 'B'] as const,
          winnerLabel: 'A' as const,
          summary: 'A satisfies first requirement; second remains open.',
          candidates: [
            { label: 'A' as const, verdict: 'accept' as const, summary: 'A met first requirement.', issues: [], metRequirementIds: [r1], unmetRequirementIds: [r2], findings: [] },
            { label: 'B' as const, verdict: 'revise' as const, summary: 'B needs more work.', issues: ['Flat'], metRequirementIds: [], unmetRequirementIds: [r1, r2], findings: [] },
          ],
        };
        const turn = generalImageTestTurn(req, proposal);
        return boundA
          ? {
              ...turn,
              batchWorkingAcceptedReviews: [{
                version: GENERAL_IMAGE_WORKING_INPUT_SCHEMA,
                taskId: req.taskId,
                intentEpoch: req.intentEpoch,
                outputId: boundA.outputId,
                acceptedReviewId: 'accepted-batch-a',
                scopeDigest: boundA.scopeDigest,
                candidatePixelDigest: candADigest,
                reviewInputDigest: 'b'.repeat(64),
                routingPolicyId: req.routingPolicyId,
                model: turn.receipt.model,
                metRequirementIds: [r1],
                unmetRequirementIds: [r2],
              }],
            }
          : turn;
      }),
      experiment: vi.fn(async req => {
        const isA = req.program.includes('# A');
        const workingOutput = await makeProof(isA ? 'out-a' : 'out-b', isA ? candADigest : candBDigest, req.taskId, req.intentEpoch, reqsA);
        return {
          kind: 'candidate' as const,
          pixels: isA ? candA : candB,
          workingOutput,
          report: { summary: 'Done.', measurements: {} },
        };
      }),
      activateWorkingInput: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerA = makeController(workerA, makeCanvas(source, mask));
    controllerA.setPace('until-complete');
    await controllerA.start(makeTaskInput(goal, source, mask, { maxImageCostMicros: 100_000, assignmentAllowanceMicros: 100_000 }));
    const criticReqA = seenRequestsA.find(r => r.role === 'critic')!;
    expect(criticReqA).toBeDefined();
    // Local Python branches MUST NOT be marked generative -> critic route stays 'critic', NOT 'expert-critic'!
    expect(criticReqA.routing.route).toBe('critic');
    expect(criticReqA.batchWorkingReviews).toHaveLength(2);
    expect(criticReqA.repairReviewVersion).toBe(GENERAL_IMAGE_REPAIR_INPUT_SCHEMA);
    // Next planner turn after partial accept MUST receive CURRENT workingInput!
    const plannerAfterBatchA = seenRequestsA.filter(r => r.role === 'planner')[2]!;
    expect(plannerAfterBatchA.workingInput?.ready).toBe(true);
    expect(controllerA.followupCandidateLineage?.('candidate-1')).toEqual({ isPaidImageCandidate: false, isGenerativeDerived: false });
    controllerA.dispose();

    // Part B: Revised batch winner becomes REPAIR (both repairInput and localRepairInput offered on next planner turn).
    let plannerTurnB = 0;
    const seenRequestsB: GeneralImageModelRequest[] = [];
    let reqsB: readonly { id: string; text: string; proof?: GeneralImageModelRequest['requirements'][number]['proof'] }[] = [];
    const workerB: GeneralImageWorkerPort = {
      status: vi.fn(async () => fullStatus()),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        seenRequestsB.push(req);
        if (req.role === 'planner') {
          plannerTurnB += 1;
          if (plannerTurnB === 1) {
            return generalImageTestTurn(req, { kind: 'plan', requirements: ['Recess glass reflection.'], summary: 'Glass plan.' });
          }
          reqsB = req.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) }));
          if (plannerTurnB === 2) {
            return generalImageTestTurn(req, twoPlanProposal);
          }
          return generalImageTestTurn(req, { kind: 'finish', outcome: 'partial', summary: 'REPAIR available for follow-up.', unmet: [reqsB[0]!.id] });
        }
        const boundA = req.batchWorkingReviews?.find(b => b.label === 'A');
        const r1 = reqsB[0]!.id;
        const proposal = {
          kind: 'batch-critique' as const,
          ranking: ['A', 'B'] as const,
          winnerLabel: 'A' as const,
          summary: 'A is closer but still has haze.',
          candidates: [
            { label: 'A' as const, verdict: 'revise' as const, summary: 'A still has haze.', issues: ['Residual haze on glass'], metRequirementIds: [], unmetRequirementIds: [r1], findings: [] },
            { label: 'B' as const, verdict: 'revise' as const, summary: 'B is too dark.', issues: ['Too dark'], metRequirementIds: [], unmetRequirementIds: [r1], findings: [] },
          ],
        };
        const turn = generalImageTestTurn(req, proposal);
        return boundA
          ? {
              ...turn,
              batchWorkingRepairReviews: [{
                version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA,
                purpose: 'reviewed-repair' as const,
                verdict: 'revise' as const,
                taskId: req.taskId,
                intentEpoch: req.intentEpoch,
                outputId: boundA.outputId,
                reviseReviewId: 'revise-batch-a',
                reviewSequence: 1,
                scopeDigest: boundA.scopeDigest,
                candidatePixelDigest: candADigest,
                candidatePngDigest: 'a'.repeat(64),
                effectiveMaskSha256: maskSha256,
                reviewInputDigest: 'c'.repeat(64),
                routingPolicyId: req.routingPolicyId,
                route: turn.receipt.route as 'critic' | 'expert-critic',
                model: turn.receipt.model,
                summary: 'A still has haze.',
                issues: ['Residual haze on glass'],
                metRequirementIds: [],
                unmetRequirementIds: [r1],
              }],
            }
          : turn;
      }),
      experiment: vi.fn(async req => {
        const isA = req.program.includes('# A');
        const workingOutput = await makeProof(isA ? 'out-rev-a' : 'out-rev-b', isA ? candADigest : candBDigest, req.taskId, req.intentEpoch, reqsB);
        return {
          kind: 'candidate' as const,
          pixels: isA ? candA : candB,
          workingOutput,
          report: { summary: 'Done.', measurements: {} },
        };
      }),
      activateRepairInput: vi.fn(),
      activateLocalRepairInput: vi.fn(),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerB = makeController(workerB, makeCanvas(source, mask));
    await controllerB.start(makeTaskInput(goal, source, mask, { maxImageCostMicros: 100_000, assignmentAllowanceMicros: 100_000 }));
    const plannerAfterBatchB = seenRequestsB.filter(r => r.role === 'planner')[2]!;
    expect(plannerAfterBatchB.repairInput?.summary).toBe('A still has haze.');
    expect(plannerAfterBatchB.localRepairInput?.summary).toBe('A still has haze.');
    controllerB.dispose();
  });

  it('attaches donor-candidate only to merge experiments and suppresses complementaryMerge when it would exceed maxTotalPixels', async () => {
    // Part A: With complementaryPair active, unrelated experiments MUST NOT receive donor-candidate; merge experiments DO.
    const source: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(8, 8, [30, 30, 30, 255]) };
    const mask = makeLeftHalfMask(8, 8);
    const seenExperiments: Array<{ program: string; assetIds: readonly string[] }> = [];
    let plannerTurnA = 0;

    const workerA: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurnA += 1;
          if (plannerTurnA === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Match cool warehouse lighting.', 'Add realistic floor contact shadow.'],
              summary: 'Ground composite.',
              difficulty: 'hard',
            });
          }
          if (plannerTurnA === 2) {
            return generalImageTestTurn(req, {
              kind: 'multi-plan',
              explanation: 'Run two complementary branches.',
              plans: [
                { id: 'a', strategy: 'lighting', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Lighting.' } },
                { id: 'b', strategy: 'shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'Shadow.' } },
              ],
            });
          }
          return generalImageTestTurn(req, plannerTurnA === 3
            ? { kind: 'experiment', program: '# UNRELATED', explanation: 'Try a focused source adjustment.' }
            : { kind: 'experiment', program: '# MERGE\ndef edit(images, context):\n    return merge_candidate_regions(images["previous-candidate"], images["donor-candidate"], images["mask"][..., 3] > 0)', explanation: 'Combine the two results.' });
        }
        if (req.batchReview && plannerTurnA === 2) {
          return generalImageTestTurn(req, {
            kind: 'batch-critique',
            ranking: ['A', 'B'],
            winnerLabel: 'A',
            summary: 'A solved lighting, B solved shadow.',
            candidates: [
              { label: 'A', verdict: 'revise', summary: 'Good lighting.', issues: ['Missing shadow'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], findings: [] },
              { label: 'B', verdict: 'revise', summary: 'Good shadow.', issues: ['Warm lighting'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
            ],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: plannerTurnA === 3 ? 'reject' : 'accept',
          summary: plannerTurnA === 3 ? 'Keep the complementary recipes.' : 'Merged candidate satisfies both.',
          issues: [],
          metRequirementIds: plannerTurnA === 3 ? [] : ['req-1', 'req-2'],
          unmetRequirementIds: plannerTurnA === 3 ? ['req-1', 'req-2'] : [],
        });
      }),
      experiment: vi.fn(async req => {
        seenExperiments.push({ program: req.program, assetIds: req.assets.map((a: GeneralImageAsset) => a.id) });
        const color: readonly [number, number, number, number] = req.program.includes('# A')
          ? [70, 90, 120, 255]
          : req.program.includes('# B')
            ? [120, 90, 70, 255]
            : req.program.includes('# MERGE')
              ? [150, 170, 190, 255]
              : [95, 105, 115, 255];
        return { kind: 'candidate' as const, pixels: makeMaskedEditPixels(8, 8, [30, 30, 30, 255], color), report: { summary: 'Done.', measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerA = makeController(workerA, makeCanvas(source, mask));
    await controllerA.start(makeTaskInput('Make the lockers sit in the room naturally with realistic floor contact shadows.', source, mask));
    const unrelatedExp = seenExperiments.find(e => e.program.includes('# UNRELATED'))!;
    const mergeExp = seenExperiments.find(e => e.program.includes('# MERGE'))!;
    expect(unrelatedExp).toBeDefined();
    expect(mergeExp).toBeDefined();
    expect(unrelatedExp.assetIds).not.toContain(GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID);
    expect(mergeExp.assetIds).toContain('previous-candidate');
    expect(mergeExp.assetIds).toContain(GENERAL_IMAGE_DONOR_CANDIDATE_ASSET_ID);
    controllerA.dispose();

    // Part B: On a masked 1536x1536 task (4 rasters = 9,437,184 > maxTotalPixels 8,388,608),
    // complementaryMerge MUST NOT be offered and every dispatched Python experiment MUST stay <= maxTotalPixels.
    const largeSource: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...makeRgba(1536, 1536, [30, 30, 30, 255]) };
    const largeMask = makeLeftHalfMask(1536, 1536);
    const largeCandA = makeMaskedEditPixels(1536, 1536, [30, 30, 30, 255], [70, 90, 120, 255]);
    const largeCandB = makeMaskedEditPixels(1536, 1536, [30, 30, 30, 255], [120, 90, 70, 255]);
    const largeCandC = makeMaskedEditPixels(1536, 1536, [30, 30, 30, 255], [140, 160, 180, 255]);
    let plannerTurnB = 0;
    const seenPlannerReqsB: GeneralImageModelRequest[] = [];
    const seenLargeAssets: Array<readonly GeneralImageAsset[]> = [];

    const workerB: GeneralImageWorkerPort = {
      status: vi.fn(async () => makeStatus(false)),
      propose: vi.fn(async (req: GeneralImageModelRequest) => {
        if (req.role === 'planner') {
          plannerTurnB += 1;
          seenPlannerReqsB.push(req);
          if (plannerTurnB === 1) {
            return generalImageTestTurn(req, {
              kind: 'plan',
              requirements: ['Match cool warehouse lighting.', 'Add realistic floor contact shadow.'],
              summary: 'Ground composite.',
              difficulty: 'hard',
            });
          }
          if (plannerTurnB === 2) {
            return generalImageTestTurn(req, {
              kind: 'multi-plan',
              explanation: 'Run two complementary branches.',
              plans: [
                { id: 'a', strategy: 'lighting', base: 'source', helpers: ['harmonize_subject_to_scene'], action: { kind: 'experiment', program: '# A\ndef edit(images, context):\n    return harmonize_subject_to_scene(images["source"], images["mask"][..., 3] > 0)', explanation: 'Lighting.' } },
                { id: 'b', strategy: 'shadow', base: 'source', helpers: ['add_contact_shadow'], action: { kind: 'experiment', program: '# B\ndef edit(images, context):\n    return add_contact_shadow(images["source"], images["mask"][..., 3] > 0)', explanation: 'Shadow.' } },
              ],
            });
          }
          return generalImageTestTurn(req, {
            kind: 'experiment',
            program: '# REFINE\ndef edit(images, context):\n    return add_contact_shadow(images["previous-candidate"], images["mask"][..., 3] > 0)',
            explanation: 'Refine previous candidate within pixel budget.',
          });
        }
        if (req.batchReview) {
          return generalImageTestTurn(req, {
            kind: 'batch-critique',
            ranking: ['A', 'B'],
            winnerLabel: 'A',
            summary: 'A solved lighting, B solved shadow.',
            candidates: [
              { label: 'A', verdict: 'revise', summary: 'Good lighting.', issues: ['Missing shadow'], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'], findings: [] },
              { label: 'B', verdict: 'revise', summary: 'Good shadow.', issues: ['Warm lighting'], metRequirementIds: ['req-2'], unmetRequirementIds: ['req-1'], findings: [] },
            ],
          });
        }
        return generalImageTestTurn(req, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Refined candidate accepted.',
          issues: [],
          metRequirementIds: ['req-1', 'req-2'],
          unmetRequirementIds: [],
        });
      }),
      experiment: vi.fn(async req => {
        seenLargeAssets.push(req.assets);
        const pixels = req.program.includes('# A') ? largeCandA : req.program.includes('# B') ? largeCandB : largeCandC;
        return { kind: 'candidate' as const, pixels, report: { summary: 'Done.', measurements: {} } };
      }),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };

    const controllerB = makeController(workerB, makeCanvas(largeSource, largeMask));
    await controllerB.start(makeTaskInput('Make the lockers sit in the room naturally with realistic floor contact shadows.', largeSource, largeMask));
    const plannerTurn3 = seenPlannerReqsB[2]!;
    expect(plannerTurn3.multiPlan?.complementaryMerge).toBeUndefined();
    expect(seenLargeAssets.length).toBe(3);
    for (const assets of seenLargeAssets) {
      const totalPixels = assets.reduce((sum, asset) => sum + asset.width * asset.height, 0);
      expect(totalPixels).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
      expect(parseGeneralImageAssets(assets)).not.toBeNull();
    }
    controllerB.dispose();
  });

});
