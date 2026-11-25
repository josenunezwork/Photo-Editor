import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCandidate,
  type GeneralImageDeliveryGateResult,
  type GeneralImageModelRequest,
  type GeneralImagePixels,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';
import { GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY } from './generalImageBestEffortDelivery';
import { GENERAL_IMAGE_DEADLINE_RESERVE_MS } from './generalImageDeadlineReserve';

const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));

const source: GeneralImageAsset = {
  id: 'source',
  name: 'warehouse-lockers-composite.webp',
  role: 'source',
  ...encodeGeneralImagePixels(4, 2, new Uint8Array([
    40, 44, 48, 255, 50, 54, 58, 255, 60, 64, 68, 255, 70, 74, 78, 255,
    80, 84, 88, 255, 90, 94, 98, 255, 100, 104, 108, 255, 110, 114, 118, 255,
  ]))!,
};

const PASS: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['person-identity'] };
const FAIL_PERSON: GeneralImageDeliveryGateResult = { pass: false, failures: ['person-identity'], measured: ['person-identity'] };

const FLOOR_DEFECT = 'A hard diagonal line remains under the base without a soft contact shadow.';

const editProposal = (step: number): GeneralImageProposal => ({
  kind: 'experiment',
  program: `def edit(images, context):\n    return images  # step ${step}`,
  explanation: `Local attempt ${step}`,
  requirementIds: ['req-1'],
});

const finishPartial: GeneralImageProposal = {
  kind: 'finish',
  outcome: 'partial',
  summary: 'Stopping with best partial result.',
  unmet: ['Floor contact remains weak.'],
};

function introducedMajorRevise(request: GeneralImageModelRequest, summary = 'Border artifacts remain.'): GeneralImageProposal {
  const views = request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
  const findings: GeneralImageQualityFinding[] = [{
    requirementId: 'req-1',
    viewIds: views,
    bbox: { x: 0.0, y: 0.0, width: 0.8, height: 0.8 },
    category: 'contact',
    sourceObservation: 'Source scene.',
    candidateObservation: summary,
    origin: 'introduced',
    disposition: 'defect',
    severity: 'major',
    confidence: 'high',
    suggestedIntervention: 'bounded-image-repair',
  }];
  return {
    kind: 'critique',
    verdict: 'revise',
    summary,
    issues: [summary],
    metRequirementIds: [],
    unmetRequirementIds: ['req-1'],
    qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings },
  };
}

function stepPixels(step: number) {
  const bytes = new Uint8Array(4 * 2 * 4);
  for (let i = 0; i < 8; i += 1) {
    bytes.set([Math.min(255, 40 + step * 17 + i), 50, 60, 255], i * 4);
  }
  return encodeGeneralImagePixels(4, 2, bytes)!;
}

interface FixtureConfig {
  readonly goal?: string;
  readonly source?: GeneralImageAsset;
  readonly experimentPixels?: (index: number) => GeneralImagePixels;
  readonly preservationReview?: true;
  readonly planner: (request: GeneralImageModelRequest, index: number, signal: AbortSignal) => Promise<GeneralImageProposal> | GeneralImageProposal;
  readonly critic?: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal;
  readonly gate: (candidate: GeneralImageCandidate) => GeneralImageDeliveryGateResult;
  readonly onEdit?: (index: number) => void;
  readonly repairCalls?: number;
  readonly bestEffort?: boolean;
  readonly clock?: { at: number };
  readonly options?: Partial<GeneralImageTaskControllerOptions>;
}

function buildFixture(cfg: FixtureConfig) {
  let plannerIndex = 0;
  let criticIndex = 0;
  let editIndex = 0;
  const policy = { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: cfg.repairCalls ?? 10 };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({
      version: GENERAL_IMAGE_PROTOCOL,
      workerId: 'worker-gate-safety',
      runtime: 'ready' as const,
      provider: 'openai',
      model: 'planner',
      providerReady: true,
      modelRouting: policy,
      ...(cfg.preservationReview ? { preservationReview: true as const } : {}),
      imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' },
      generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
      qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
    })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async (request, signal) => {
      if (request.role === 'planner') {
        const proposal = await cfg.planner(request, ++plannerIndex, signal);
        return generalImageTestTurn(request, proposal);
      }
      const proposal = (cfg.critic ?? (req => introducedMajorRevise(req)))(request, ++criticIndex);
      return generalImageTestTurn(request, proposal);
    }),
    experiment: vi.fn(async () => {
      editIndex += 1;
      cfg.onEdit?.(editIndex);
      return { kind: 'candidate' as const, pixels: cfg.experimentPixels?.(editIndex) ?? stepPixels(editIndex), report: { summary: `Edit ${editIndex}`, measurements: {} } };
    }),
    imageEdit: vi.fn(async () => {
      editIndex += 1;
      cfg.onEdit?.(editIndex);
      return { pixels: stepPixels(editIndex), summary: `Paid edit ${editIndex}`, measurements: {}, chargedMicros: 10, costStatus: 'reported' as const };
    }),
    cancel: vi.fn(async () => undefined),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
    now: () => cfg.clock?.at ?? 0,
    createTaskId: () => 'task-gate-safety',
    deliveryPolicy: {
      bestEffort: cfg.bestEffort ?? true,
      gateVetoesAccept: true,
      gate: cfg.gate,
    },
    ...cfg.options,
  });
  const start = () => controller.start({
    goal: cfg.goal ?? (cfg.preservationReview ? 'Ground the lockers on the floor. Keep the people unchanged.' : 'Match warehouse lighting and ground the lockers without altering the people.'),
    assets: [cfg.source ?? source],
    binding: { documentId: 'doc-gate', revision: 1, generation: 1 },
    sourceKey: null,
    sharePreviews: true,
    maxImageCostMicros: 100,
    maxModelCostMicros: 10_000_000,
  });
  return { controller, worker, start };
}

describe('preservation review settlement', () => {
  it('shows the measured recolor concern at native scale and sends an apparent accept back for review', async () => {
    const size = 384;
    const paint = [202, 171, 128, 255];
    const blue = [30, 60, 108, 255];
    const original = new Uint8Array(size * size * 4);
    const result = original.slice();
    for (let i = 0; i < original.length; i += 4) {
      original.set(paint, i);
      result.set(blue, i);
    }
    const fleck = { x: 33, y: 282 };
    for (let y = fleck.y; y < fleck.y + 5; y++) {
      for (let x = fleck.x; x < fleck.x + 4; x++) result.set(paint, (y * size + x) * 4);
    }
    const planner = vi.fn((_request: GeneralImageModelRequest, index: number): GeneralImageProposal => index === 1 ? editProposal(1) : {
      kind: 'round-forecast', decision: 'stop', reason: 'No repair within this task’s limits.',
    });
    const { controller, worker, start } = buildFixture({
      goal: 'Make the cabinet dark blue.',
      source: { ...source, ...encodeGeneralImagePixels(size, size, original)! },
      experimentPixels: () => encodeGeneralImagePixels(size, size, result)!,
      gate: () => PASS, planner, preservationReview: true,
      critic: request => ({
        kind: 'critique', verdict: 'accept', summary: 'Even recolor.', issues: [],
        metRequirementIds: ['req-1'], unmetRequirementIds: [],
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        preservationChecks: [{ id: 'finish', result: 'pass', observation: 'The color looks even.' }],
      }),
    });
    try {
      await start();
      const critic = vi.mocked(worker.propose).mock.calls.find(([request]) => request.role === 'critic')?.[0];
      const crop = critic?.previews.find(preview => preview.role === 'candidate' && preview.crop)?.crop;
      expect(crop).toBeDefined();
      expect(crop!.x).toBeLessThanOrEqual(fleck.x);
      expect(crop!.y).toBeLessThanOrEqual(fleck.y);
      expect(crop!.x + crop!.width).toBeGreaterThan(fleck.x);
      expect(crop!.y + crop!.height).toBeGreaterThan(fleck.y);
      expect(planner.mock.calls[1]?.[0].roundForecast?.openFindingIds).toContain('check-finish');
      expect(controller.getSnapshot()).toMatchObject({
        phase: 'partial', selectedCandidateId: 'candidate-1',
        candidates: [{ review: 'revise', hardChecks: 'passed' }],
      });
    } finally {
      controller.dispose();
    }
  });
  it('gives the named check to the existing forecast and keeps a checked draft available on stop', async () => {
    const planner = vi.fn((_request: GeneralImageModelRequest, index: number): GeneralImageProposal => index === 1 ? editProposal(1) : {
      kind: 'round-forecast', decision: 'stop', reason: 'Could not reach believable floor contact within the available attempts.',
    });
    const { controller, worker, start } = buildFixture({
      gate: () => PASS, planner, preservationReview: true,
      critic: request => ({
        ...introducedMajorRevise(request, FLOOR_DEFECT), kind: 'critique', verdict: 'revise', summary: FLOOR_DEFECT,
        issues: [FLOOR_DEFECT], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        preservationChecks: [{ id: 'floor-shadow', result: 'fail', observation: FLOOR_DEFECT }],
      }),
      options: {
        preservationCrops: Array.from({ length: 5 }, (_, index) => ({ x: index % 4, y: Math.floor(index / 4), width: 1, height: 1, label: `Detail ${index + 1}` })),
        deliveryPolicy: { bestEffort: true, gateVetoesAccept: true, relaxedAccept: true, gate: () => PASS },
      },
    });
    try {
      await start();
      const critic = vi.mocked(worker.propose).mock.calls.find(([request]) => request.role === 'critic')?.[0];
      expect(critic?.previews.filter(preview => preview.crop)).toHaveLength(10);
      expect(critic?.feedback).toContain('Detail 5: x 0, y 1, 1 × 1 px.');
      expect(parseGeneralImageModelRequest(critic)).not.toBeNull();
      expect(planner.mock.calls[1]?.[0].roundForecast?.openFindingIds).toContain('check-floor-shadow');
      expect(worker.imageEdit).not.toHaveBeenCalled();
      expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', delivery: { basis: 'best-effort' } });
      expect(controller.getSnapshot().summary).toContain(FLOOR_DEFECT);
    } finally {
      controller.dispose();
    }
  });

  it('closes a forecast finding only when the repaired draft passes the same check', async () => {
    const planner = vi.fn((_request: GeneralImageModelRequest, index: number): GeneralImageProposal => index === 1 ? editProposal(1) : {
      kind: 'round-forecast', decision: 'continue', reason: 'Match the base shadow to the room.',
      additionalRounds: 1, findingIds: ['check-floor-shadow'], action: {
        kind: 'experiment', program: 'def edit(images, context):\n    return images', explanation: 'Soften the floor contact shadow.',
      },
    });
    const { controller, worker, start } = buildFixture({
      gate: () => PASS, planner, preservationReview: true,
      critic: (request, index) => ({
        kind: 'critique', verdict: index === 1 ? 'revise' : 'accept', summary: index === 1 ? FLOOR_DEFECT : 'The base has a continuous shadow.',
        issues: index === 1 ? [FLOOR_DEFECT] : [], metRequirementIds: index === 1 ? [] : ['req-1'], unmetRequirementIds: index === 1 ? ['req-1'] : [],
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        preservationChecks: [{ id: 'floor-shadow', result: index === 1 ? 'fail' : 'pass', observation: index === 1 ? FLOOR_DEFECT : 'The shadow feathers into the concrete.' }],
      }),
    });
    try {
      await start();
      expect(worker.experiment).toHaveBeenCalledTimes(2);
      expect(worker.imageEdit).not.toHaveBeenCalled();
      expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', selectedCandidateId: 'candidate-2', roundTrajectory: { forecasts: [
        expect.objectContaining({ decision: 'continue', outcome: 'kept', closed: ['check-floor-shadow'] }),
      ] } });
    } finally {
      controller.dispose();
    }
  });
});

describe('terminal delivery gate safety by construction', () => {
  it('repair-call cap after inconclusive reviews: selects best gate-passing candidate instead of gate-failed latest', async () => {
    // Candidates 1..2 pass gate (with introduced major findings so bestEffortPick is null); candidate 3 fails person-identity and triggers stall.
    const f = buildFixture({
      repairCalls: 2,
      planner: (_req, idx) => editProposal(idx),
      gate: candidate => candidate.id === 'candidate-3' ? FAIL_PERSON : PASS,
    });
    await f.start();
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('repair-limit');
    expect(view.candidates.map(c => c.id)).toEqual(['candidate-1', 'candidate-2', 'candidate-3']);
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.selectedCandidateId).not.toBe('candidate-3');
    expect(view.delivery).toMatchObject({ candidateId: 'candidate-1', basis: 'best-effort', stopReason: 'repair-limit', gate: { pass: true } });
  });

  it('repair-call cap after repair-turn deadlines: never leaves a gate-failed latest candidate selected', async () => {
    const f = buildFixture({
      planner: (_req, idx) => {
        if (idx <= 2) return editProposal(idx);
        throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:deadline', 'turn-deadline');
      },
      gate: candidate => candidate.id === 'candidate-2' ? FAIL_PERSON : PASS,
    });
    await f.start();
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('repair-limit');
    expect(view.selectedCandidateId).toBe('candidate-1');
  });

  it('paid-draft stop: never leaves a gate-failed paid candidate selected', async () => {
    const f = buildFixture({
      planner: (_req, idx) => idx === 1
        ? editProposal(idx)
        : {
            kind: 'image-edit',
            sourceAssetId: 'source',
            maskAssetId: null,
            prompt: 'LOCAL EDIT: Match warehouse lighting.',
            explanation: 'Paid image edit attempt.',
            requirementIds: ['req-1'],
          },
      gate: candidate => candidate.id === 'candidate-2' ? FAIL_PERSON : PASS,
    });
    await f.start();
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('planner-complete');
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.delivery).toBeNull();
  });

  it('deadline-stop: never leaves a gate-failed latest candidate selected when reserve triggers', async () => {
    const clock = { at: 0 };
    const f = buildFixture({
      clock,
      planner: (_req, idx) => editProposal(idx),
      onEdit: idx => {
        if (idx === 2) clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS + 1;
      },
      gate: candidate => candidate.id === 'candidate-2' ? FAIL_PERSON : PASS,
    });
    await f.start();
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('deadline-none');
    expect(view.selectedCandidateId).toBe('candidate-1');
  });

  it('planner-complete (finish partial): selects best gate-passing candidate instead of gate-failed latest', async () => {
    const f = buildFixture({
      planner: (_req, idx) => idx <= 2 ? editProposal(idx) : finishPartial,
      gate: candidate => candidate.id === 'candidate-2' ? FAIL_PERSON : PASS,
    });
    await f.start();
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('planner-complete');
    expect(view.selectedCandidateId).toBe('candidate-1');
  });

  it('cancelled (stop): never leaves a gate-failed latest candidate selected even when bestEffort is off', async () => {
    let releaseTurn3!: () => void;
    const turn3Started = new Promise<void>(resolve => { releaseTurn3 = resolve; });
    const f = buildFixture({
      bestEffort: false,
      planner: (_req, idx, signal) => {
        if (idx <= 2) return editProposal(idx);
        releaseTurn3();
        return new Promise<GeneralImageProposal>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
        });
      },
      gate: candidate => candidate.id === 'candidate-2' ? FAIL_PERSON : PASS,
    });
    const running = f.start();
    await turn3Started;
    f.controller.stop();
    await running;
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(view.phase).toBe('stopped');
    expect(view.terminalReason).toBe('stopped');
    expect(view.selectedCandidateId).toBe('candidate-1');
  });

  it('budget (repair-limit): selects best gate-passing candidate instead of gate-failed latest', async () => {
    const f = buildFixture({
      repairCalls: 1,
      planner: (_req, idx) => editProposal(idx),
      gate: candidate => candidate.id === 'candidate-2' ? FAIL_PERSON : PASS,
    });
    await f.start();
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('repair-limit');
    expect(view.selectedCandidateId).toBe('candidate-1');
  });

  it('delivers nothing with a plain reason when every candidate fails the delivery gate across every terminal path', async () => {
    // 1. Repair-call cap after inconclusive reviews
    {
      const f = buildFixture({ planner: (_req, idx) => editProposal(idx), gate: () => FAIL_PERSON });
      await f.start();
      const view = f.controller.getSnapshot();
      f.controller.dispose();
      expect(view.phase).toBe('partial');
      expect(view.terminalReason).toBe('repair-limit');
      expect(view.selectedCandidateId).toBeNull();
      expect(view.delivery).toBeNull();
      expect(view.unmet).toContain(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    }
    // 2. Planner-complete
    {
      const f = buildFixture({ planner: (_req, idx) => idx === 1 ? editProposal(idx) : finishPartial, gate: () => FAIL_PERSON });
      await f.start();
      const view = f.controller.getSnapshot();
      f.controller.dispose();
      expect(view.phase).toBe('partial');
      expect(view.terminalReason).toBe('planner-complete');
      expect(view.selectedCandidateId).toBeNull();
      expect(view.delivery).toBeNull();
      expect(view.unmet).toContain(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    }
    // 3. Budget (repair-limit)
    {
      const f = buildFixture({ repairCalls: 1, planner: (_req, idx) => editProposal(idx), gate: () => FAIL_PERSON });
      await f.start();
      const view = f.controller.getSnapshot();
      f.controller.dispose();
      expect(view.phase).toBe('partial');
      expect(view.terminalReason).toBe('repair-limit');
      expect(view.selectedCandidateId).toBeNull();
      expect(view.delivery).toBeNull();
      expect(view.unmet).toContain(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    }
    // 4. Deadline-stop
    {
      const clock = { at: 0 };
      const f = buildFixture({
        clock,
        planner: (_req, idx) => editProposal(idx),
        onEdit: () => { clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS + 1; },
        gate: () => FAIL_PERSON,
      });
      await f.start();
      const view = f.controller.getSnapshot();
      f.controller.dispose();
      expect(view.phase).toBe('partial');
      expect(view.terminalReason).toBe('deadline-none');
      expect(view.selectedCandidateId).toBeNull();
      expect(view.delivery).toBeNull();
      expect(view.unmet).toContain(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    }
    // 5. Cancelled (stop)
    {
      let releaseTurn2!: () => void;
      const turn2Started = new Promise<void>(resolve => { releaseTurn2 = resolve; });
      const f = buildFixture({
        planner: (_req, idx, signal) => {
          if (idx === 1) return editProposal(idx);
          releaseTurn2();
          return new Promise<GeneralImageProposal>((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
          });
        },
        gate: () => FAIL_PERSON,
      });
      const running = f.start();
      await turn2Started;
      f.controller.stop();
      await running;
      const view = f.controller.getSnapshot();
      f.controller.dispose();
      expect(view.phase).toBe('stopped');
      expect(view.selectedCandidateId).toBeNull();
      expect(view.delivery).toBeNull();
      expect(view.unmet).toContain(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    }
    // 6. Repeated sandbox refusals (all candidates failed gate)
    {
      let expCalls = 0;
      const f = buildFixture({
        planner: (_req, idx) => editProposal(idx),
        gate: () => FAIL_PERSON,
      });
      vi.mocked(f.worker.experiment).mockImplementation(async () => {
        expCalls += 1;
        if (expCalls === 1) return { kind: 'candidate' as const, pixels: stepPixels(1), report: { summary: 'Edit 1', measurements: {} } };
        return { kind: 'refused' as const, diagnostic: { stage: 'compile' as const, code: 'resource-limit' as const, exceptionClass: null, programLine: null } };
      });
      await f.start();
      const view = f.controller.getSnapshot();
      f.controller.dispose();
      expect(view.phase).toBe('partial');
      expect(view.terminalReason).toBe('repair-limit');
      expect(view.selectedCandidateId).toBeNull();
      expect(view.delivery).toBeNull();
      expect(view.unmet).toContain(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    }
    // 7. Post-candidate repair-turn deadlines (all candidates failed gate)
    {
      const f = buildFixture({
        planner: (_req, idx) => {
          if (idx === 1 || idx === 3) return editProposal(idx);
          throw new GeneralImageModelTurnError('provider-refused', null, 'agy-cli:process:deadline', 'turn-deadline');
        },
        gate: () => FAIL_PERSON,
      });
      await f.start();
      const view = f.controller.getSnapshot();
      f.controller.dispose();
      expect(view.phase).toBe('partial');
      expect(view.terminalReason).toBe('repair-limit');
      expect(view.selectedCandidateId).toBeNull();
      expect(view.delivery).toBeNull();
      expect(view.unmet).toContain(GENERAL_IMAGE_NO_GATE_PASSING_CANDIDATE_COPY);
    }
  });

  it('uses the single running best for previous-candidate, attempt ledger rank, and repeated sandbox refusal settlement', async () => {
    const plannerRequests: GeneralImageModelRequest[] = [];
    const seenPreviousPixels: Array<string | undefined> = [];
    let expCalls = 0;
    const f = buildFixture({
      planner: (req, idx) => {
        plannerRequests.push(req);
        return editProposal(idx);
      },
      gate: candidate => candidate.id === 'candidate-2' ? FAIL_PERSON : PASS,
    });
    vi.mocked(f.worker.experiment).mockImplementation(async req => {
      expCalls += 1;
      seenPreviousPixels.push(req.assets.find(asset => asset.id === 'previous-candidate')?.rgbaBase64);
      if (expCalls <= 2) return { kind: 'candidate' as const, pixels: stepPixels(expCalls), report: { summary: `Edit ${expCalls}`, measurements: {} } };
      return { kind: 'refused' as const, diagnostic: { stage: 'compile' as const, code: 'resource-limit' as const, exceptionClass: null, programLine: null } };
    });
    await f.start();
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    // After candidate-1 (gate PASS) and candidate-2 (gate FAIL), turn 3's ledger AND experiment previous-candidate both point to candidate-1.
    expect(plannerRequests[2]?.feedback).toContain('Attempt ledger (best=candidate-1;');
    expect(plannerRequests[2]?.feedback).toContain('candidate-1 [BEST #1]');
    expect(plannerRequests[2]?.feedback).toContain('candidate-2 [GATE-FAIL]');
    expect(plannerRequests[2]?.journal.some(entry => entry.candidateId === 'candidate-1' && entry.summary.includes('[BEST #1]'))).toBe(true);
    expect(seenPreviousPixels[2]).toBe(stepPixels(1).rgbaBase64);
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('repair-limit');
    expect(view.selectedCandidateId).toBe('candidate-1');
  });
});
