import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageDeliveryGateResult, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { GENERAL_IMAGE_DEADLINE_RESERVE_MS } from './generalImageDeadlineReserve';
import { GENERAL_IMAGE_BEST_EFFORT_COPY } from './generalImageBestEffortDelivery';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
/** Pixel 0 is protected (alpha 0): an edit that changes it fails the hard checks. */
const protectPixel0: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(2, 1, new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]))! };
const edit: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): return images', explanation: 'One local result' };
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Stopping here.', unmet: [] };
const finding = (severity: GeneralImageQualityFinding['severity'], views: readonly string[], origin: GeneralImageQualityFinding['origin'] = 'inherited'): GeneralImageQualityFinding => ({
  requirementId: 'req-1', viewIds: views.slice(0, 2), bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Rough edge.', origin, disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing',
});
type Verdict = 'accept' | 'revise' | 'uncertain';
/** A critic verdict with localized findings bound to the request's quality views. */
const review = (request: GeneralImageModelRequest, verdict: Verdict, severities: readonly GeneralImageQualityFinding['severity'][] = [], origin?: GeneralImageQualityFinding['origin']): GeneralImageProposal => {
  const views = request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId);
  return {
    kind: 'critique', verdict, ...(verdict === 'uncertain' ? { uncertainReason: 'ambiguous-result' as const } : {}), summary: verdict === 'accept' ? 'Checked' : verdict === 'revise' ? 'Edge remains' : 'Cannot tell', issues: verdict === 'accept' ? [] : ['Edge remains'],
    qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: severities.map(severity => finding(severity, views, origin)) },
  };
};
type Script = Readonly<{
  planner?: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal;
  critic: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal;
  onEdit?: (index: number) => void; mask?: boolean; repairCalls?: number; options?: GeneralImageTaskControllerOptions;
  pixel?: (index: number) => readonly [number, number, number];
}>;
async function run(script: Script, clock = { at: 0 }) {
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = []; let edits = 0;
  const policy = { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: script.repairCalls ?? GENERAL_IMAGE_TEST_POLICY.maxRepairCallsPerTask };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: policy, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') { planners.push(request); return generalImageTestTurn(request, (script.planner ?? (() => edit))(request, planners.length)); }
      critics.push(request); return generalImageTestTurn(request, script.critic(request, critics.length));
    }),
    experiment: vi.fn(async () => {
      edits += 1; script.onEdit?.(edits);
      const [r, g, b] = script.pixel?.(edits) ?? [20 + edits, 20, 30];
      return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([r, g, b, 255, 40, 50, 60, 255]))!, report: { summary: 'Edited', measurements: {} } };
    }),
    imageEdit: vi.fn(async () => {
      edits += 1; script.onEdit?.(edits);
      const [r, g, b] = script.pixel?.(edits) ?? [20 + edits, 20, 30];
      return { pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([r, g, b, 255, 40, 50, 60, 255]))!, summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { now: () => clock.at, createTaskId: () => 'task-1', ...script.options });
  await controller.start({ goal: 'Improve appearance', assets: script.mask ? [source, protectPixel0] : [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
  return { worker, controller, planners, critics };
}
const reviewOf = (candidates: readonly GeneralImageCandidate[], id: string | null) => candidates.find(candidate => candidate.id === id)?.review;
const PASS: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['de_p95'] };
const FAIL: GeneralImageDeliveryGateResult = { pass: false, failures: ['product hue drift'], measured: ['de_p95'] };
/** Critic 1 cites a major (inherited) defect; every later review is uncertain with a minor finding, so no minor-only result exists. */
const majorThenUncertain = (request: GeneralImageModelRequest, index: number) => index === 1 ? review(request, 'revise', ['major']) : review(request, 'uncertain', ['minor']);

describe('best-effort delivery at an uncertain stop', () => {
  it('delivers the clean revise-major candidate with basis best-effort and the Best effort summary', async () => {
    const f = await run({ critic: majorThenUncertain });
    const view = f.controller.getSnapshot();
    expect(view).toMatchObject({ phase: 'partial', terminalReason: 'uncertain-stopped', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_BEST_EFFORT_COPY['uncertain-stopped'], delivery: { candidateId: 'candidate-1', basis: 'best-effort', source: 'controller', stopReason: 'uncertain-stopped', gate: { pass: true } } });
    expect(view.summary.startsWith('Best effort:')).toBe(true);
    expect(view.delivery!.rank[0]).toBe(3);
    expect(view.tasks.at(-1)).toMatchObject({ outcome: 'partial', delivery: { candidateId: 'candidate-1', basis: 'best-effort' } });
    f.controller.dispose();
  });
  it('with best effort off keeps the old stop: ready, no delivery, the selection untouched', async () => {
    const f = await run({ critic: majorThenUncertain, options: { deliveryPolicy: { bestEffort: false } } });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'uncertain-stopped', summary: 'Cannot tell', delivery: null });
    f.controller.dispose();
  });
  it('gives phase partial, no selection and delivery null when every candidate fails the gate, and a throwing gate fails too', async () => {
    for (const gate of [vi.fn(() => FAIL), vi.fn((): GeneralImageDeliveryGateResult => { throw new Error('gate down'); })]) {
      const f = await run({ critic: majorThenUncertain, options: { deliveryPolicy: { gate } } });
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'uncertain-stopped', selectedCandidateId: null, delivery: null, summary: 'Cannot tell' });
      expect(gate).toHaveBeenCalled();
      f.controller.dispose();
    }
  });
  it('waits for an asynchronous gate and records its result', async () => {
    const gate = vi.fn(async (candidate: GeneralImageCandidate) => candidate.id === 'candidate-1' ? PASS : FAIL);
    const f = await run({ critic: majorThenUncertain, options: { deliveryPolicy: { gate } } });
    await vi.waitFor(() => expect(f.controller.getSnapshot().delivery).toMatchObject({ candidateId: 'candidate-1', basis: 'best-effort', gate: PASS }));
    f.controller.dispose();
  });
  it('gives phase partial, no selection and delivery null when every candidate fails the hard checks', async () => {
    const f = await run({ mask: true, planner: (_request, index) => index === 1 ? edit : finish, critic: () => { throw new Error('a hard-check failure is never reviewed'); } });
    const view = f.controller.getSnapshot();
    expect(view.candidates.every(candidate => candidate.hardChecks === 'failed')).toBe(true);
    expect(view).toMatchObject({ phase: 'partial', terminalReason: 'planner-complete', selectedCandidateId: null, delivery: null });
    f.controller.dispose();
  });
});

describe('best-effort delivery at failure stops', () => {
  it('delivers best effort at the repair limit', async () => {
    const f = await run({ repairCalls: 1, critic: request => review(request, 'revise', ['major']) });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'repair-limit', summary: GENERAL_IMAGE_BEST_EFFORT_COPY['repair-limit'], delivery: { basis: 'best-effort', stopReason: 'repair-limit' } });
    expect(f.controller.getSnapshot().selectedCandidateId).toBe(f.controller.getSnapshot().delivery!.candidateId);
    f.controller.dispose();
  });
  it('delivers best effort when the planner request fails with a checked candidate in hand', async () => {
    const f = await run({ critic: request => review(request, 'revise', ['major']), planner: (_request, index) => { if (index === 2) throw new Error('socket hang up'); return edit; } });
    expect(f.critics).toHaveLength(1);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'provider-unavailable', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_BEST_EFFORT_COPY['provider-unavailable'], delivery: { candidateId: 'candidate-1', basis: 'best-effort', stopReason: 'provider-unavailable' } });
    f.controller.dispose();
  });
  it('keeps a planner request failure with no candidate as a failed task with no delivery', async () => {
    const f = await run({ critic: request => review(request, 'revise', ['major']), planner: () => { throw new Error('socket hang up'); } });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'failed', terminalReason: 'provider-unavailable', selectedCandidateId: null });
    expect(f.controller.getSnapshot().delivery ?? null).toBeNull();
    f.controller.dispose();
  });
  it('starts the identity check before the review returns', async () => {
    const gate = vi.fn(() => PASS); let gateCallsAtFirstReview = -1;
    const f = await run({ options: { deliveryPolicy: { gate, gateVetoesAccept: true } }, critic: request => { if (gateCallsAtFirstReview < 0) gateCallsAtFirstReview = gate.mock.calls.length; return review(request, 'accept'); } });
    expect(gateCallsAtFirstReview).toBe(1);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
    f.controller.dispose();
  });
  it('delivers best effort inside the deadline reserve', async () => {
    const clock = { at: 0 };
    const f = await run({ critic: request => review(request, 'revise', ['major']), onEdit: () => { clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS + 1; } }, clock);
    expect(f.critics).toHaveLength(1);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'deadline-none', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_BEST_EFFORT_COPY.deadline, delivery: { candidateId: 'candidate-1', basis: 'best-effort', stopReason: 'deadline-none' } });
    f.controller.dispose();
  });
  it('still prefers the minor-only result, recorded with basis minor', async () => {
    const f = await run({ repairCalls: 1, critic: (request, index) => review(request, 'revise', index === 1 ? ['minor'] : ['major']) });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'budget-minor', selectedCandidateId: 'candidate-1', delivery: { candidateId: 'candidate-1', basis: 'minor', stopReason: 'repair-limit' } });
    f.controller.dispose();
  });
  it('excludes a visible new artifact (an introduced major finding) from best-effort delivery while keeping the best gate-passing selection', async () => {
    const f = await run({ critic: (request, index) => review(request, index === 1 ? 'revise' : 'uncertain', ['major'], 'introduced') });
    expect(f.controller.getSnapshot().candidates.length).toBeGreaterThan(1);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', delivery: null });
    f.controller.dispose();
  });
});

describe('opt-in relaxed accept', () => {
  // Each edit differs enough in ΔE76 so every repair candidate visibly changes the cited area against its predecessor.
  const bright = (index: number) => (
    index === 1 ? [190, 20, 30] as const : index === 2 ? [20, 200, 30] as const : [30, 30, 210] as const
  );
  it('attempts at least two free on-device repair turns on revise before relaxed-accepted, and leaves the review as revise', async () => {
    const f = await run({ pixel: bright, critic: request => review(request, 'revise', ['minor']), options: { deliveryPolicy: { relaxedAccept: true } } });
    const view = f.controller.getSnapshot();
    expect(f.planners.map(request => request.routing.route)).toEqual(['routine', 'repair', 'repair']);
    expect(f.critics).toHaveLength(3);
    expect(view).toMatchObject({ phase: 'ready', terminalReason: 'relaxed-accepted', selectedCandidateId: 'candidate-3', delivery: { candidateId: 'candidate-3', basis: 'relaxed-accept', stopReason: null } });
    expect(reviewOf(view.candidates, 'candidate-3')).toBe('revise');
    f.controller.dispose();
  });
  it('does not end on candidate-1 after a revise verdict with no structured findings, allowing the repair turn to achieve accept', async () => {
    const f = await run({
      pixel: bright,
      critic: (request, index) => review(request, index === 1 ? 'revise' : 'accept', []),
      options: { deliveryPolicy: { relaxedAccept: true } },
    });
    const view = f.controller.getSnapshot();
    expect(f.planners.map(request => request.routing.route)).toEqual(['routine', 'repair']);
    expect(f.critics).toHaveLength(2);
    expect(view).toMatchObject({ phase: 'ready', terminalReason: 'accepted', selectedCandidateId: 'candidate-2', delivery: { candidateId: 'candidate-2', basis: 'accepted', stopReason: null } });
    f.controller.dispose();
  });
  it('still relaxed-accepts candidate-1 immediately when task time is exhausted', async () => {
    const clock = { at: 0 };
    const f = await run({
      pixel: bright,
      onEdit: () => { clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS + 1; },
      critic: request => review(request, 'revise', []),
      options: { deliveryPolicy: { relaxedAccept: true } },
    }, clock);
    const view = f.controller.getSnapshot();
    expect(f.critics).toHaveLength(1);
    expect(view).toMatchObject({ phase: 'ready', terminalReason: 'relaxed-accepted', selectedCandidateId: 'candidate-1', delivery: { candidateId: 'candidate-1', basis: 'relaxed-accept', stopReason: null } });
    f.controller.dispose();
  });
  it('still relaxed-accepts candidate-1 immediately when the repair budget or model-call cap is exhausted', async () => {
    // 1. Model-call cap exhausted: 6 planner turns (4 inspect + 1 failed/no-op + 1 edit) + 1 critic = 7/8 calls used, so no repair+review fits.
    const capExhausted = await run({
      pixel: bright,
      critic: request => review(request, 'revise', ['minor']),
      options: { maxModelCalls: 8, deliveryPolicy: { relaxedAccept: true } },
      planner: (_request, index) => index <= 4
        ? { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] }
        : edit,
    });
    expect(capExhausted.critics).toHaveLength(1);
    expect(capExhausted.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'relaxed-accepted', selectedCandidateId: 'candidate-1', delivery: { candidateId: 'candidate-1', basis: 'relaxed-accept', stopReason: null } });
    capExhausted.controller.dispose();

    // 2. Repair-route call limit exhausted: turn 1 produces a zero-change experiment (routing turn 2 onto route 'repair'),
    // exhausting maxRepairCallsPerTask=1 before candidate-2 is reviewed.
    const repairLimitExhausted = await run({
      repairCalls: 1,
      pixel: index => index === 1 ? [10, 20, 30] : [190, 20, 30],
      critic: request => review(request, 'revise', []),
      options: { deliveryPolicy: { relaxedAccept: true } },
    });
    expect(repairLimitExhausted.planners.map(request => request.routing.route)).toEqual(['routine', 'repair']);
    expect(repairLimitExhausted.critics).toHaveLength(1);
    expect(repairLimitExhausted.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'relaxed-accepted', selectedCandidateId: 'candidate-2', delivery: { candidateId: 'candidate-2', basis: 'relaxed-accept', stopReason: null } });
    repairLimitExhausted.controller.dispose();
  });
  it('attempts a free on-device repair turn after a paid image-edit revise without allowing an extra paid call', async () => {
    const repairPixel = encodeGeneralImagePixels(2, 1, new Uint8Array([20, 200, 40, 255, 40, 50, 60, 255]))!;
    const paidPixel = encodeGeneralImagePixels(2, 1, new Uint8Array([190, 20, 30, 255, 40, 50, 60, 255]))!;
    const { sha256Bytes } = await import('@/lib/automation/core/digest');
    const { decodeGeneralImagePixels } = await import('@/lib/automation/generalImage/pixels');
    const { digestGeneralImageImageServiceContext } = await import('@/lib/automation/generalImage/imageServiceContext');
    const { digestGeneralImageWorkingScope } = await import('@/lib/automation/generalImage/workingInputProtocol');
    const { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } = await import('@/lib/automation/generalImage/repairInputTypes');
    const { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } = await import('@/lib/automation/generalImage/localRepairInputTypes');
    const { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } = await import('@/lib/automation/generalImage/continuationReviewTypes');
    const service = { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
    const planners: GeneralImageModelRequest[] = [];
    const critics: GeneralImageModelRequest[] = [];
    let outputProof: import('@/lib/automation/generalImage/workingInputTypes').GeneralImageWorkingOutputProof | null = null;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: service,
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true },
        continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          planners.push(request);
          if (planners.length === 1) {
            return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Remove overlay text', sourceAssetId: 'source', maskAssetId: null, explanation: 'First paid edit' });
          }
          return generalImageTestTurn(request, { kind: 'experiment', program: 'def edit(images, context): return images', explanation: 'Free on-device cleanup' });
        }
        critics.push(request);
        const turn = generalImageTestTurn(request, review(request, critics.length === 1 ? 'revise' : 'accept', []));
        if (critics.length === 1 && outputProof) {
          return {
            ...turn,
            workingRepairReview: {
              version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair' as const, verdict: 'revise' as const,
              taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: outputProof.outputId, reviseReviewId: 'rev-1', reviewSequence: 1,
              scopeDigest: outputProof.scopeDigest, candidatePixelDigest: outputProof.candidatePixelDigest, candidatePngDigest: outputProof.candidatePngDigest,
              effectiveMaskSha256: outputProof.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId,
              route: turn.receipt.route === 'expert-critic' ? 'expert-critic' as const : 'critic' as const, model: turn.receipt.model,
              summary: 'Edge remains', issues: ['Edge remains'], metRequirementIds: [], unmetRequirementIds: [],
            },
          };
        }
        return turn;
      }),
      imageEdit: vi.fn(async () => {
        const planner = planners[0]!;
        const scopeDigest = await digestGeneralImageWorkingScope({
          taskId: planner.taskId, intentEpoch: planner.intentEpoch, width: 2, height: 1, sourceSha256, protectionMaskSha256: null,
          serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections,
          requirements: planner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })),
        });
        outputProof = {
          version: 'general-image-working-input-v1', taskId: planner.taskId, intentEpoch: planner.intentEpoch, outputId: 'out-1', kind: 'image-service',
          sourceSha256, protectionMaskSha256: null, scopeDigest, serviceContextDigest, width: 2, height: 1,
          candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(paidPixel)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: null,
        };
        return { pixels: paidPixel, workingOutput: outputProof, summary: 'Paid edit', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const };
      }),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: repairPixel, report: { summary: 'Cleaned up on-device', measurements: {} } })),
      activateLocalRepairInput: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      now: () => 0, createTaskId: () => 'task-paid-repair', deliveryPolicy: { relaxedAccept: true },
    });
    await controller.start({ goal: 'Remove red text', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
    expect(planners.map(request => request.routing.route)).toEqual(['routine', 'repair']);
    expect(planners[1]!.imageServicesAllowed).toBe(false);
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(worker.experiment).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted', selectedCandidateId: 'candidate-2', imageCostMicros: 10 });
    controller.dispose();
  });
  it('on a repair, tests the change inside the previous finding\'s box in source pixels', async () => {
    // Each repair repaints only the left pixel. A finding on the right half was therefore not addressed; one on the left half was.
    const pixel = (index: number) => (
      index === 1 ? [190, 20, 30] as const : index === 2 ? [20, 200, 30] as const : [30, 30, 210] as const
    );
    const half = (x: number) => (request: GeneralImageModelRequest, index: number): GeneralImageProposal => {
      const proposal = review(request, 'revise', [index === 1 ? 'major' : 'minor']) as Extract<GeneralImageProposal, { kind: 'critique' }>;
      return { ...proposal, qualityEvidence: { ...proposal.qualityEvidence!, findings: proposal.qualityEvidence!.findings.map(item => ({ ...item, bbox: { x, y: 0, width: 0.5, height: 1 } })) } };
    };
    const addressed = await run({ pixel, critic: half(0), options: { deliveryPolicy: { relaxedAccept: true } } });
    expect(addressed.critics).toHaveLength(3);
    expect(addressed.controller.getSnapshot()).toMatchObject({ terminalReason: 'relaxed-accepted', selectedCandidateId: 'candidate-3' });
    addressed.controller.dispose();
    const untouched = await run({ pixel, critic: half(0.5), options: { deliveryPolicy: { relaxedAccept: true } } });
    expect(untouched.controller.getSnapshot().terminalReason).not.toBe('relaxed-accepted');
    untouched.controller.dispose();
  });
  it('replays T3-mailbox-text-02 and T4-mailbox-text-04 traces: never relaxed-accepts after 1 repair or when the critic cites a visible artifact finding', async () => {
    const makeArtifactRevise = (
      request: GeneralImageModelRequest,
      summary: string,
      issues: readonly string[],
      observations: readonly { readonly bbox: { x: number; y: number; width: number; height: number }; readonly text: string }[],
    ): GeneralImageProposal => {
      const views = request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
      return {
        kind: 'critique',
        verdict: 'revise',
        summary,
        issues: [...issues],
        metRequirementIds: [],
        unmetRequirementIds: ['req-1'],
        qualityEvidence: {
          version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
          viewSetDigest: request.qualityEvidence!.viewSetDigest,
          findings: observations.map(item => ({
            requirementId: 'req-1',
            viewIds: views,
            bbox: item.bbox,
            category: 'other',
            sourceObservation: 'Clean mailbox surface.',
            candidateObservation: item.text,
            origin: 'introduced',
            disposition: 'defect',
            severity: 'minor',
            confidence: 'high',
            suggestedIntervention: 'local-compositing',
          })),
        },
      };
    };

    // T3 trace: cand-1 revised (erased label 1), cand-2 (after 1 repair) revised with introduced minor smudge + blurring -> must NOT relaxed-accept; repair #2 achieves accept.
    const t3 = await run({
      pixel: bright,
      critic: (request, index) => {
        if (index === 1) return review(request, 'revise', ['major']);
        if (index === 2) {
          return makeArtifactRevise(
            request,
            'Removed the red promotional text across the mailbox, though a grey smudge artifact remains on the lower-left corner of the number 1 plate.',
            [
              "A grey smudge and broken border artifact appears on the lower-left corner of the number 1 label plate where the 't' of 'Custom' was erased [x 0.5050, y 0.2380, w 0.0500, h 0.0400].",
              'Fine subtext on the U.S. MAIL plaque shows minor blurring compared to the crisp original lettering.',
            ],
            [
              { bbox: { x: 0.505, y: 0.238, width: 0.05, height: 0.04 }, text: 'Grey smudge and broken border artifact on number 1 plate.' },
              { bbox: { x: 0.45, y: 0.65, width: 0.08, height: 0.04 }, text: 'Minor blurring on U.S. MAIL plaque.' },
            ],
          );
        }
        return review(request, 'accept', []);
      },
      options: { deliveryPolicy: { relaxedAccept: true, gate: () => PASS } },
    });
    expect(t3.planners.map(request => request.routing.route)).toEqual(['routine', 'repair', 'repair']);
    expect(t3.critics).toHaveLength(3);
    expect(t3.controller.getSnapshot()).toMatchObject({
      phase: 'ready',
      terminalReason: 'accepted',
      selectedCandidateId: 'candidate-3',
      delivery: { candidateId: 'candidate-3', basis: 'accepted' },
    });
    t3.controller.dispose();

    // T4 trace: cand-1 revised (ghosts), cand-2 (after 1 repair) and cand-3 (after 2 repairs) still cite visible smudge/patching artifacts -> NEVER promoted to ready/relaxed-accepted even after >=2 repairs or exhausted budget.
    const t4 = await run({
      pixel: bright,
      repairCalls: 2,
      critic: (request, index) => {
        if (index === 1) return review(request, 'revise', ['major']);
        return makeArtifactRevise(
          request,
          'Removed the red diagonal CUSTOM text, but left dark smudges extending onto the white background and smeared vertical frame edges.',
          [
            'Grey-brown smudge artifacts protrude from the right mailbox edge onto the white background.',
            'Smeared brown patching disrupts the vertical frame trim and panel seams.',
          ],
          [
            { bbox: { x: 0.568, y: 0.308, width: 0.096, height: 0.116 }, text: 'Grey-brown smudge artifacts protrude onto white background.' },
            { bbox: { x: 0.35, y: 0.38, width: 0.25, height: 0.28 }, text: 'Smeared brown patching disrupts vertical frame trim.' },
          ],
        );
      },
      options: { deliveryPolicy: { relaxedAccept: true, gate: () => PASS } },
    });
    expect(t4.planners.map(request => request.routing.route)).toEqual(['routine', 'repair', 'repair']);
    expect(t4.critics).toHaveLength(3);
    expect(t4.controller.getSnapshot().terminalReason).not.toBe('relaxed-accepted');
    expect(t4.controller.getSnapshot().phase).toBe('partial');
    t4.controller.dispose();
  });
  it('does not relax a major finding, an unchanged cited area, or a gate fail', async () => {
    const major = await run({ pixel: bright, repairCalls: 1, critic: request => review(request, 'revise', ['major']), options: { deliveryPolicy: { relaxedAccept: true } } });
    expect(major.controller.getSnapshot().terminalReason).toBe('repair-limit'); major.controller.dispose();
    // A one-level nudge of one pixel stays below ΔE76 2 mean and the 5% share above ΔE76 5 on the whole 2-pixel frame.
    const nudged = await run({ pixel: () => [11, 20, 30], repairCalls: 1, critic: request => review(request, 'revise', ['minor']), options: { deliveryPolicy: { relaxedAccept: true } } });
    expect(nudged.controller.getSnapshot().terminalReason).not.toBe('relaxed-accepted'); nudged.controller.dispose();
    const gated = await run({ pixel: bright, repairCalls: 1, critic: request => review(request, 'revise', ['minor']), options: { deliveryPolicy: { relaxedAccept: true, gate: () => FAIL } } });
    expect(gated.controller.getSnapshot().terminalReason).not.toBe('relaxed-accepted'); gated.controller.dispose();
  });
  it('off (the default) keeps repairing after the same revise verdict', async () => {
    const f = await run({ pixel: bright, repairCalls: 1, critic: request => review(request, 'revise', ['minor']) });
    expect(f.planners.map(request => request.routing.route)).toEqual(['routine', 'repair']);
    expect(f.controller.getSnapshot().terminalReason).not.toBe('relaxed-accepted');
    f.controller.dispose();
  });
  it('an explicit relaxedAccept false is byte-identical to the default on the accept path', async () => {
    const accept = (request: GeneralImageModelRequest, index: number) => review(request, index === 1 ? 'revise' : 'accept', index === 1 ? ['minor'] : []);
    const snapshot = async (options?: GeneralImageTaskControllerOptions) => { const f = await run({ pixel: bright, critic: accept, ...(options ? { options } : {}) }); const json = JSON.stringify(f.controller.getSnapshot()); f.controller.dispose(); return json; };
    const baseline = await snapshot();
    expect(await snapshot({ deliveryPolicy: { relaxedAccept: false } })).toBe(baseline);
    expect(JSON.parse(baseline)).toMatchObject({ phase: 'ready', terminalReason: 'accepted', selectedCandidateId: 'candidate-2', delivery: { candidateId: 'candidate-2', basis: 'accepted', stopReason: null } });
  });
  it('relaxedAccept on leaves a run whose first review accepts byte-identical to the default', async () => {
    const acceptFirst = (request: GeneralImageModelRequest) => review(request, 'accept', []);
    const snapshot = async (options?: GeneralImageTaskControllerOptions) => { const f = await run({ pixel: bright, critic: acceptFirst, ...(options ? { options } : {}) }); const json = JSON.stringify(f.controller.getSnapshot()); f.controller.dispose(); return json; };
    const baseline = await snapshot();
    expect(await snapshot({ deliveryPolicy: { relaxedAccept: true } })).toBe(baseline);
    expect(JSON.parse(baseline)).toMatchObject({ phase: 'ready', terminalReason: 'accepted', selectedCandidateId: 'candidate-1', delivery: { candidateId: 'candidate-1', basis: 'accepted' } });
  });
  it('never replaces a cleaner on-device glass candidate with a later streaky/hazy image-service candidate under relaxedAccept', async () => {
    const W = 160;
    const H = 80;
    const panes = [
      { x: 8, y: 12, w: 28, h: 52 },
      { x: 46, y: 12, w: 28, h: 52 },
      { x: 84, y: 12, w: 28, h: 52 },
      { x: 122, y: 12, w: 28, h: 52 },
    ] as const;
    const srcBytes = new Uint8Array(W * H * 4);
    const maskBytes = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) srcBytes.set([110, 112, 116, 255], i * 4);
    for (const p of panes) {
      for (let y = p.y; y < p.y + p.h; y += 1) {
        for (let x = p.x; x < p.x + p.w; x += 1) {
          const off = (y * W + x) * 4;
          srcBytes.set([140, 144, 150, 255], off);
          maskBytes.set([255, 255, 255, 255], off);
        }
      }
    }
    // Candidate 1 (on-device glass_recess): cleanly darkens all 4 panes with no repeated bright streaks.
    const cleanBytes = new Uint8Array(srcBytes);
    // Candidate 2 (image-service): paints an identical bright diagonal white streak across all 4 panes.
    const streakyBytes = new Uint8Array(srcBytes);
    for (const p of panes) {
      for (let y = p.y; y < p.y + p.h; y += 1) {
        for (let x = p.x; x < p.x + p.w; x += 1) {
          const off = (y * W + x) * 4;
          cleanBytes.set([112, 116, 122, 255], off);
          const u = (x - p.x) / p.w;
          const v = (y - p.y) / p.h;
          const onDiag = Math.abs(u - v) < 0.22;
          streakyBytes.set(onDiag ? [225, 228, 232, 255] : [140, 144, 150, 255], off);
        }
      }
    }
    const glassSource: GeneralImageAsset = { id: 'source', name: 'lockers.png', role: 'source', ...encodeGeneralImagePixels(W, H, srcBytes)! };
    const glassMask: GeneralImageAsset = { id: 'mask', name: 'Panes', role: 'mask', ...encodeGeneralImagePixels(W, H, maskBytes)! };
    const cleanPixels = encodeGeneralImagePixels(W, H, cleanBytes)!;
    const streakyPixels = encodeGeneralImagePixels(W, H, streakyBytes)!;

    let plannerTurn = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-glass',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 10, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: 'def edit(images, context): return {"pixels": images["source"], "summary": "glass_recess", "measurements": {}}',
              explanation: 'Run deterministic glass_recess first.',
              requirementIds: ['req-1'],
            });
          }
          return generalImageTestTurn(request, {
            kind: 'image-edit',
            sourceAssetId: 'source',
            maskAssetId: 'mask',
            prompt: 'LOCAL EDIT: Make locker glass look realistic.',
            explanation: 'Try image service after revise.',
            requirementIds: ['req-1'],
          });
        }
        return generalImageTestTurn(request, review(request, 'revise', ['minor']));
      }),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: cleanPixels, report: { summary: 'Recessed panes cleanly on device.', measurements: {} } })),
      imageEdit: vi.fn(async () => ({ pixels: streakyPixels, summary: 'Image edit with diagonal glare.', measurements: {}, chargedMicros: 10, costStatus: 'actual' as const })),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      now: () => 0,
      createTaskId: () => 'task-glass-streak',
      deliveryPolicy: { relaxedAccept: true },
    });
    await controller.start({
      goal: 'Make what you see through the locker glass look real.',
      assets: [glassSource, glassMask],
      areaEdit: true,
      areaOrigin: 'person',
      binding: { documentId: 'doc-glass', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 100,
      maxModelCostMicros: 10_000_000,
    });
    const snap = controller.getSnapshot();
    expect(snap.terminalReason).not.toBe('relaxed-accepted');
    expect(snap.selectedCandidateId).toBe('candidate-1');
    expect(snap.delivery?.candidateId).toBe('candidate-1');
    controller.dispose();
  });

  it('delivers a gated on-device glass_recess candidate with only a local border-rim finding over a streak-flagged image-service candidate', async () => {
    const W = 80;
    const H = 80;
    const srcBytes = new Uint8Array(W * H * 4);
    for (let i = 0; i < W * H; i += 1) srcBytes.set([70, 75, 80, 255], i * 4);
    const maskBytes = new Uint8Array(W * H * 4);
    const panes = [
      { x: 4, y: 4, w: 32, h: 32 },
      { x: 44, y: 4, w: 32, h: 32 },
      { x: 4, y: 44, w: 32, h: 32 },
      { x: 44, y: 44, w: 32, h: 32 },
    ];
    for (const p of panes) {
      for (let y = p.y; y < p.y + p.h; y += 1) {
        for (let x = p.x; x < p.x + p.w; x += 1) {
          const off = (y * W + x) * 4;
          srcBytes.set([140, 144, 150, 255], off);
          maskBytes.set([255, 255, 255, 255], off);
        }
      }
    }
    const cleanBytes = new Uint8Array(srcBytes);
    const streakyBytes = new Uint8Array(srcBytes);
    for (const p of panes) {
      for (let y = p.y; y < p.y + p.h; y += 1) {
        for (let x = p.x; x < p.x + p.w; x += 1) {
          const off = (y * W + x) * 4;
          cleanBytes.set([112, 116, 122, 255], off);
          const u = (x - p.x) / p.w;
          const v = (y - p.y) / p.h;
          const onDiag = Math.abs(u - v) < 0.22;
          streakyBytes.set(onDiag ? [225, 228, 232, 255] : [140, 144, 150, 255], off);
        }
      }
    }
    const glassSource: GeneralImageAsset = { id: 'source', name: 'lockers.png', role: 'source', ...encodeGeneralImagePixels(W, H, srcBytes)! };
    const glassMask: GeneralImageAsset = { id: 'mask', name: 'Panes', role: 'mask', ...encodeGeneralImagePixels(W, H, maskBytes)! };
    const cleanPixels = encodeGeneralImagePixels(W, H, cleanBytes)!;
    const streakyPixels = encodeGeneralImagePixels(W, H, streakyBytes)!;

    let plannerTurn = 0;
    let criticTurn = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'w-glass-rim',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'routine',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 10, executionRevision: 'gemini-image-jpeg-full-frame-auto-v4' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(request, {
              kind: 'experiment',
              program: 'def edit(images, context): return {"pixels": images["source"], "summary": "glass_recess", "measurements": {}}',
              explanation: 'Run deterministic glass_recess first.',
              requirementIds: ['req-1'],
            });
          }
          return generalImageTestTurn(request, {
            kind: 'image-edit',
            sourceAssetId: 'source',
            maskAssetId: 'mask',
            prompt: 'LOCAL EDIT: Make locker glass look realistic.',
            explanation: 'Try image service after border-rim revise.',
            requirementIds: ['req-1'],
          });
        }
        criticTurn += 1;
        const views = request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId);
        if (criticTurn === 1) {
          // Candidate 1 (glass_recess): critic cites an introduced major border-rim finding only.
          return generalImageTestTurn(request, {
            kind: 'critique',
            verdict: 'revise',
            summary: 'Inset grey border rims along the pane edges.',
            issues: ['Inset grey border rims along the pane edges.'],
            qualityEvidence: {
              version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA,
              viewSetDigest: request.qualityEvidence!.viewSetDigest,
              findings: [{
                requirementId: 'req-1',
                viewIds: views.slice(0, 2),
                bbox: { x: 0.05, y: 0.05, width: 0.4, height: 0.4 },
                category: 'matte-edge',
                sourceObservation: 'Clean painted door frame.',
                candidateObservation: 'Added interior darkening, but introduced repetitive per-pane vertical edge smudges and bright frosty border rims inside the glass openings.',
                origin: 'introduced',
                disposition: 'defect',
                severity: 'major',
                confidence: 'high',
                suggestedIntervention: 'local-compositing',
              }],
            },
          });
        }
        // Candidate 2 (image-edit): streak-flagged with a minor finding.
        return generalImageTestTurn(request, review(request, 'revise', ['minor']));
      }),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: cleanPixels, report: { summary: 'Recessed panes on device.', measurements: {} } })),
      imageEdit: vi.fn(async () => ({ pixels: streakyPixels, summary: 'Image edit with repeated diagonal streaks.', measurements: {}, chargedMicros: 10, costStatus: 'actual' as const })),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      now: () => 0,
      createTaskId: () => 'task-glass-rim-vs-streak',
      deliveryPolicy: { gate: () => PASS, relaxedAccept: true },
    });
    await controller.start({
      goal: 'Make what you see through the locker glass look real.',
      assets: [glassSource, glassMask],
      areaEdit: true,
      areaOrigin: 'person',
      binding: { documentId: 'doc-glass-rim', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 100,
      maxModelCostMicros: 10_000_000,
    });
    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('partial');
    expect(snap.selectedCandidateId).toBe('candidate-1');
    expect(snap.delivery).toMatchObject({
      candidateId: 'candidate-1',
      basis: 'best-effort',
      gate: { pass: true },
    });
    expect(snap.delivery?.rank.length).toBeGreaterThan(0);
    controller.dispose();
  });
});
