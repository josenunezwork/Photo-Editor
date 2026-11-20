import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageModelRequest, type GeneralImagePace, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController, generalImageRegionCloseUpRects, type GeneralImageTaskControllerOptions } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { GENERAL_IMAGE_BUDGET_DELIVERY_COPY, GENERAL_IMAGE_DEADLINE_RESERVE_COPY, GENERAL_IMAGE_DEADLINE_RESERVE_MS } from './generalImageDeadlineReserve';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
const edit: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): return images', explanation: 'One local result' };
const finding = (severity: GeneralImageQualityFinding['severity'], viewIds: readonly string[], x = 0): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds, bbox: { x, y: 0, width: 0.25, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Soft edge.', origin: 'introduced', disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing' });
/** A revise verdict whose findings cite the host quality views, so the host retains it as quality evidence. */
const revise = (request: GeneralImageModelRequest, severities: readonly GeneralImageQualityFinding['severity'][]): GeneralImageProposal => {
  const views = request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId).slice(0, 2);
  return { kind: 'critique', verdict: 'revise', summary: 'Edge remains', issues: ['Edge remains'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: severities.map((severity, index) => finding(severity, views, index * 0.25)) } };
};
const UNCERTAIN = 'The edge cannot be judged.';
const uncertain = (request: GeneralImageModelRequest): GeneralImageProposal => ({ kind: 'critique', verdict: 'uncertain', uncertainReason: 'insufficient-evidence', summary: UNCERTAIN, issues: ['Edge evidence is insufficient.'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } });
type Script = Readonly<{ options?: GeneralImageTaskControllerOptions; maxImageCostMicros?: number; pace?: GeneralImagePace; status?: Record<string, unknown>; regions?: boolean; planner: (request: GeneralImageModelRequest, index: number, signal: AbortSignal) => GeneralImageProposal | Promise<GeneralImageProposal>; critic: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal; onEdit?: (index: number) => void; onCritic?: (index: number) => void }>;

function setup(script: Script, clock = { at: 0 }) {
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = []; let edits = 0;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true }, ...script.status })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async (request, signal) => {
      if (request.role === 'planner') { planners.push(request); return generalImageTestTurn(request, await script.planner(request, planners.length, signal)); }
      critics.push(request); script.onCritic?.(critics.length); return generalImageTestTurn(request, script.critic(request, critics.length));
    }),
    experiment: vi.fn(async () => { edits += 1; script.onEdit?.(edits); return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([60 + edits, 20, 30, 255, 40, 50, 60, 255]))!, report: { summary: 'Edited', measurements: {} } }; }),
    cancel: vi.fn(async () => undefined), ...(script.regions ? { region: vi.fn() } : {}),
    imageEdit: vi.fn(async () => { edits += 1; script.onEdit?.(edits); return { pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([60 + edits, 20, 30, 255, 40, 50, 60, 255]))!, summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const }; }),
  };
  const canvas = { capture: vi.fn(), publish: vi.fn<GeneralImageCanvasPort['publish']>(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) };
  const controller = createGeneralImageTaskController(worker, canvas, { now: () => clock.at, maxFruitlessOnDeviceExperiments: null, maxStalledReviseRounds: null, ...script.options });
  if (script.pace) controller.setPace(script.pace);
  // Every stop the view reports names its cause.
  const unexplained: string[] = [];
  controller.subscribe(() => { const view = controller.getSnapshot(); if (['ready', 'partial', 'unsupported', 'failed', 'published', 'stopped', 'expired', 'needs-input'].includes(view.phase) ? !view.terminalReason : ['planning', 'experimenting', 'reviewing'].includes(view.phase) && view.terminalReason) unexplained.push(view.phase); });
  const start = () => controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: script.maxImageCostMicros ?? 100, maxModelCostMicros: 10_000_000 });
  return { worker, canvas, controller, planners, critics, start, unexplained };
}
async function run(script: Script, clock = { at: 0 }) {
  const f = setup(script, clock);
  await f.start();
  return f;
}

describe('uncertain verdicts in an autonomous task', () => {
  it('turns the first uncertain verdict into one repair turn and delivers the minor-only result on the second', async () => {
    const f = await run({ pace: 'until-complete', planner: () => edit, critic: (request, index) => index === 1 ? revise(request, ['minor']) : uncertain(request) });
    expect(f.planners).toHaveLength(3); expect(f.critics).toHaveLength(3);
    expect(f.planners[2]!.routing).toEqual({ route: 'repair', reason: 'candidate-revision' });
    expect(f.planners[2]!.feedback).toContain('Edge evidence is insufficient.');
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', summary: UNCERTAIN, terminalReason: 'uncertain-stopped' });
    expect(f.controller.getSnapshot().tasks.at(-1)).toMatchObject({ outcome: 'partial', terminalReason: 'uncertain-stopped' }); expect(f.unexplained).toEqual([]);
    expect(f.controller.getSnapshot().candidates.map(candidate => candidate.review)).toEqual(['revise', 'unreviewed', 'unreviewed']);
    f.controller.dispose();
  });
  // Before the budget-delivery clause this task reached its last critic call and stopped uncertain; now the minor-only result is
  // delivered once fewer model calls remain than one more cycle needs (planner plus a two-call review).
  it('delivers the minor-only result instead of a cycle the remaining model calls cannot review', async () => {
    const turns = GENERAL_IMAGE_LIMITS.maxModelCalls / 2;
    const f = await run({ pace: 'until-complete', maxImageCostMicros: 10_000, planner: () => edit, critic: (request, index) => index === 1 ? revise(request, ['minor']) : index < turns ? revise(request, ['major']) : uncertain(request) });
    expect(f.planners).toHaveLength(turns - 1); expect(f.critics).toHaveLength(turns - 1);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_BUDGET_DELIVERY_COPY.minor, terminalReason: 'budget-minor', modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls - 2 });
    f.controller.dispose();
  });
  // An uncertain verdict with no open finding is now a deliverable result (it ranks after every minor-only revise), so the stop is partial.
  it('keeps the terminal uncertain stop when the pace reviews each candidate', async () => {
    const f = await run({ pace: 'until-accepted', planner: () => edit, critic: uncertain });
    expect(f.planners).toHaveLength(1);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', terminalReason: 'uncertain-stopped' });
    f.controller.dispose();
  });
});

describe('ordinary task planner surface', () => {
  const methodRegionPreparation = { version: 'general-image-method-region-preparation-v2', ready: true, executionRevision: 'sam-text-region-preparation-v2', models: [{ modelId: 'sam', checkpointSha256: 'a'.repeat(64), executionRevision: 'sam-revision' }] };
  const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Stopping.', unmet: [] };
  const plan = (methodRequirements: Extract<GeneralImageProposal, { kind: 'plan' }>['methodRequirements']): GeneralImageProposal => ({ kind: 'plan', requirements: ['Warmer tone'], summary: 'Warm it.', methodRequirements });
  it('advertises no method authoring or preparation to an ordinary task', async () => {
    const f = await run({ status: { methodRegionPreparation }, planner: (_request, index) => index === 1 ? plan([]) : finish, critic: uncertain });
    expect(f.planners).toHaveLength(2);
    for (const request of f.planners) { expect(request.remainingMethodCreations).toBe(0); expect(request).not.toHaveProperty('methodRegionPreparation'); }
    f.controller.dispose();
  });
  it('restores the method surface once the plan carries a method obligation', async () => {
    const f = await run({ status: { methodRegionPreparation }, planner: (_request, index) => index === 1 ? plan([{ kind: 'method-tested', visualRequirementIndexes: [0] }]) : finish, critic: uncertain });
    expect(f.planners[0]!.remainingMethodCreations).toBe(0);
    expect(f.planners[1]!.remainingMethodCreations).toBeGreaterThan(0);
    expect(f.planners[1]!.methodRegionPreparation).toEqual(methodRegionPreparation);
    f.controller.dispose();
  });
});

describe('remaining-time signal', () => {
  const bareRevise: GeneralImageProposal = { kind: 'critique', verdict: 'revise', summary: 'Edge remains', issues: ['Edge remains'] };
  const reviseWithoutFindings = (request: GeneralImageModelRequest) => ({ ...bareRevise, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } }) as GeneralImageProposal;
  it('tells the planner the time left and a measured cycle estimate', async () => {
    const clock = { at: 0 };
    const f = await run({ planner: (_request, index) => index < 3 ? edit : { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, critic: reviseWithoutFindings, onEdit: index => { clock.at += index * 50_000; } }, clock);
    expect(f.planners.map(request => [request.remainingTaskMs, request.cycleEstimateMs])).toEqual([[GENERAL_IMAGE_LIMITS.taskTimeoutMs, 240_000], [GENERAL_IMAGE_LIMITS.taskTimeoutMs - 50_000, 240_000], [GENERAL_IMAGE_LIMITS.taskTimeoutMs - 150_000, 75_000]]);
    f.controller.dispose();
  });
  it('narrows to polishing the reviewed result when another cycle cannot fit before the reserve', async () => {
    const clock = { at: 0 };
    const f = await run({ regions: true, planner: (_request, index) => index === 1 ? edit : { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, critic: reviseWithoutFindings, onCritic: () => { clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS - 200_000; } }, clock);
    expect(f.planners[0]).toMatchObject({ planAllowed: true, remainingRegionOperations: 8 });
    expect(f.planners[1]).toMatchObject({ planAllowed: false, remainingRegionOperations: 0, remainingMethodCreations: 0, remainingTaskMs: GENERAL_IMAGE_DEADLINE_RESERVE_MS + 200_000 });
    f.controller.dispose();
  });
  it('keeps the full surface while another cycle still fits', async () => {
    const clock = { at: 0 };
    const f = await run({ regions: true, planner: (_request, index) => index === 1 ? edit : { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, critic: reviseWithoutFindings, onCritic: () => { clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS - 240_000; } }, clock);
    expect(f.planners[1]).toMatchObject({ planAllowed: true, remainingRegionOperations: 8 });
    f.controller.dispose();
  });
});

describe('delivering the best result near the deadline', () => {
  const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] };
  it('delivers the best minor-only result instead of an image edit that no longer fits a cycle', async () => {
    const clock = { at: 0 };
    const f = await run({ planner: (_request, index) => { if (index === 3) clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS - 50_000; return edit; },
      critic: (request, index) => revise(request, index === 1 ? ['minor'] : ['minor', 'minor', 'minor']), onEdit: () => { clock.at += 100_000; } }, clock);
    expect(f.planners).toHaveLength(3); expect(f.worker.experiment).toHaveBeenCalledTimes(2);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_DEADLINE_RESERVE_COPY.minor, terminalReason: 'deadline-minor' }); expect(f.unexplained).toEqual([]);
    f.controller.dispose();
  });
  it('still dispatches while a cycle fits, even with a minor-only result in hand', async () => {
    const f = await run({ planner: (_request, index) => index < 3 ? edit : finish, critic: request => revise(request, ['minor']) });
    expect(f.worker.experiment).toHaveBeenCalledTimes(2); expect(f.planners).toHaveLength(3);
    f.controller.dispose();
  });
  it('ends a hard expiry that holds a minor-only result as partial with that result selected', async () => {
    vi.useFakeTimers();
    try {
      const f = setup({ planner: (_request, index, signal) => index === 1 ? edit : new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })), critic: request => revise(request, ['minor']) });
      const pending = f.start();
      await vi.waitFor(() => expect(f.planners).toHaveLength(2));
      await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      await pending;
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', canContinue: true, terminalReason: 'deadline-minor' }); expect(f.unexplained).toEqual([]);
      f.controller.dispose();
    } finally { vi.useRealTimers(); }
  });
  it('takes the identity check that settles after the hard deadline', async () => {
    vi.useFakeTimers();
    try {
      let settle: (value: { pass: boolean; failures: string[]; measured: string[] }) => void = () => undefined;
      const gate = vi.fn(() => new Promise<{ pass: boolean; failures: string[]; measured: string[] }>(resolve => { settle = resolve; }));
      const f = setup({ options: { deliveryPolicy: { gate } }, planner: (_request, index, signal) => index === 1 ? edit : new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })), critic: request => { const proposal = revise(request, ['major']) as Extract<GeneralImageProposal, { kind: 'critique' }>; return { ...proposal, qualityEvidence: { ...proposal.qualityEvidence!, findings: proposal.qualityEvidence!.findings.map(item => ({ ...item, origin: 'inherited' as const })) } }; } });
      const pending = f.start();
      await vi.waitFor(() => expect(f.planners).toHaveLength(2));
      await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      await pending;
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'deadline-none', selectedCandidateId: null });
      settle({ pass: true, failures: [], measured: ['de_p95'] });
      await vi.advanceTimersByTimeAsync(0);
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', delivery: { candidateId: 'candidate-1', basis: 'best-effort' } });
      f.controller.dispose();
    } finally { vi.useRealTimers(); }
  });
  it('keeps the result delivered at the hard deadline, and only that result', async () => {
    vi.useFakeTimers();
    try {
      const clock = { at: 0 };
      const f = setup({ planner: (_request, index, signal) => index <= 2 ? edit : new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })), critic: (request, index) => revise(request, index === 1 ? ['minor'] : ['major']) }, clock);
      const pending = f.start();
      await vi.waitFor(() => expect(f.planners).toHaveLength(3));
      await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      await pending;
      clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs + 60_000;
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1', terminalReason: 'deadline-minor' });
      f.controller.selectCandidate('candidate-2');
      await expect(f.controller.keep('human')).resolves.toEqual({ status: 'invalid' });
      f.controller.selectCandidate('candidate-1');
      await expect(f.controller.keep('human')).resolves.toMatchObject({ status: 'published' });
      expect(f.canvas.publish).toHaveBeenCalledTimes(1);
      expect(f.canvas.publish.mock.calls[0]![0].signal.aborted).toBe(false);
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'published', terminalReason: 'deadline-minor' });
      f.controller.dispose();
    } finally { vi.useRealTimers(); }
  });
  it('leaves an accepted idle task exactly as it settled when the task time runs out', async () => {
    const accept = (request: GeneralImageModelRequest): GeneralImageProposal => ({ kind: 'critique', verdict: 'accept', summary: 'Done', issues: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } });
    for (const pace of ['until-accepted', 'until-complete'] as const) {
      vi.useFakeTimers();
      try {
        const f = setup({ pace, planner: () => edit, critic: accept });
        await f.start();
        const settled = f.controller.getSnapshot();
        // An autonomous pace keeps working past the acceptance until too few model calls remain for another cycle, then delivers it.
        expect(settled).toMatchObject(pace === 'until-accepted' ? { phase: 'ready', terminalReason: 'accepted' } : { phase: 'ready', terminalReason: 'accepted', summary: GENERAL_IMAGE_BUDGET_DELIVERY_COPY.accepted, incumbentCandidateId: expect.any(String) });
        await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs + 10);
        expect(f.controller.getSnapshot()).toEqual(settled);
        f.controller.dispose();
      } finally { vi.useRealTimers(); }
    }
  });
  it('expires, rather than delivers, a settled task whose late correction finds the time spent', async () => {
    const accept = (request: GeneralImageModelRequest): GeneralImageProposal => ({ kind: 'critique', verdict: 'accept', summary: 'Done', issues: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } });
    const clock = { at: 0 };
    const f = await run({ planner: () => edit, critic: accept }, clock);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' });
    clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs;
    await f.controller.correct('Make it warmer.');
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'expired', terminalReason: 'expired' });
    expect(f.planners).toHaveLength(1);
    f.controller.dispose();
  });
  it('keeps the plain expiry when nothing reviewed can be delivered', async () => {
    vi.useFakeTimers();
    try {
      const f = setup({ planner: (_request, _index, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })), critic: uncertain });
      const pending = f.start();
      await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs);
      await pending;
      expect(f.controller.getSnapshot()).toMatchObject({ phase: 'expired', selectedCandidateId: null, terminalReason: 'expired' });
      expect(f.controller.getSnapshot().tasks.at(-1)).toMatchObject({ outcome: 'expired', terminalReason: 'expired' }); expect(f.unexplained).toEqual([]);
      f.controller.dispose();
    } finally { vi.useRealTimers(); }
  });
  it('pins the best minor-only result against candidate eviction', async () => {
    const f = await run({ planner: (_request, index) => index <= GENERAL_IMAGE_LIMITS.maxCandidates + 1 ? edit : finish, critic: (request, index) => revise(request, index === 1 ? ['minor'] : ['major']) });
    const ids = f.controller.getSnapshot().candidates.map(candidate => candidate.id);
    expect(ids).toHaveLength(GENERAL_IMAGE_LIMITS.maxCandidates);
    expect(ids).toContain('candidate-1'); expect(ids).not.toContain('candidate-2');
    f.controller.dispose();
  });
});

describe('front-loaded evidence', () => {
  it('gives a first critic review with no prior findings native crops of the actual change', async () => {
    const f = await run({ planner: (_request, index) => index === 1 ? edit : { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }, critic: request => revise(request, ['major']) });
    expect(f.critics[0]!.previews.filter(preview => preview.crop).map(preview => [preview.role, preview.crop!.x, preview.crop!.width])).toEqual([['source', 0, 2], ['candidate', 0, 2]]);
    expect(f.controller.getSnapshot().inspections).toBe(0);
    f.controller.dispose();
  });
  it('tiles a region close-up as one padded native rect, or two halves of at most 512 px', () => {
    expect(generalImageRegionCloseUpRects({ x: 100, y: 100, width: 200, height: 100 }, 1000, 1000)).toEqual([{ x: 80, y: 90, width: 240, height: 120 }]);
    const halves = generalImageRegionCloseUpRects({ x: 0, y: 0, width: 1000, height: 300 }, 1200, 400);
    expect(halves).toHaveLength(2); expect(halves.every(rect => rect.width <= 512 && rect.height <= 512 && rect.x >= 0 && rect.x + rect.width <= 1200 && rect.y + rect.height <= 400)).toBe(true);
    expect(generalImageRegionCloseUpRects({ x: 0, y: 0, width: 0, height: 4 }, 10, 10)).toEqual([]);
  });
});

describe('terminal reasons', () => {
  it('names the cause of every stop and clears it when work resumes', async () => {
    const accept = (request: GeneralImageModelRequest): GeneralImageProposal => ({ kind: 'critique', verdict: 'accept', summary: 'Done', issues: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } });
    const accepted = await run({ planner: () => edit, critic: accept });
    expect(accepted.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted' }); expect(accepted.unexplained).toEqual([]); accepted.controller.dispose();
    const finished = await run({ planner: () => ({ kind: 'finish', outcome: 'unsupported', summary: 'Not possible.', unmet: ['all'] }), critic: accept });
    expect(finished.controller.getSnapshot()).toMatchObject({ phase: 'unsupported', terminalReason: 'planner-unsupported' }); finished.controller.dispose();
    const asked = await run({ planner: () => ({ kind: 'question', question: 'Which side?', options: [] }), critic: accept });
    expect(asked.controller.getSnapshot()).toMatchObject({ phase: 'needs-input', terminalReason: 'needs-input' });
    await asked.controller.answer('The left side.');
    expect(asked.controller.getSnapshot()).toMatchObject({ phase: 'needs-input', terminalReason: 'needs-input' }); expect(asked.planners).toHaveLength(2); expect(asked.unexplained).toEqual([]); asked.controller.dispose();
    const capped = await run({ planner: () => edit, critic: request => ({ kind: 'inspect', views: [{ assetId: request.previews.find(preview => preview.role === 'candidate')!.assetId, rect: { x: 0, y: 0, width: 1, height: 1 } }] }) });
    expect(capped.controller.getSnapshot().terminalReason).not.toBeNull(); expect(capped.unexplained).toEqual([]); capped.controller.dispose();
  });
});
