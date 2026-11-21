import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePace, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { GENERAL_IMAGE_BUDGET_DELIVERY_COPY, GENERAL_IMAGE_DEADLINE_RESERVE_COPY } from './generalImageDeadlineReserve';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
const edit: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): return images', explanation: 'One local result' };
const experiment: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): return images', explanation: 'One local result' };
const plan: GeneralImageProposal = { kind: 'plan', requirements: ['Improve appearance'], summary: 'Improve it.' };
const PLANNER_STOP = 'No accepted improvement within the attempts.';
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: PLANNER_STOP, unmet: [] };
type Origin = GeneralImageQualityFinding['origin'];
const finding = (severity: GeneralImageQualityFinding['severity'], viewIds: readonly string[], origin: Origin, x = 0): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds, bbox: { x, y: 0, width: 0.25, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Soft edge.', origin, disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing' });
const views = (request: GeneralImageModelRequest) => request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId).slice(0, 2);
const revise = (request: GeneralImageModelRequest, severities: readonly GeneralImageQualityFinding['severity'][], origin: Origin = 'introduced'): GeneralImageProposal => ({ kind: 'critique', verdict: 'revise', summary: 'Edge remains', issues: ['Edge remains'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: severities.map((severity, index) => finding(severity, views(request), origin, index * 0.25)) } });
const accept = (request: GeneralImageModelRequest): GeneralImageProposal => ({ kind: 'critique', verdict: 'accept', summary: 'Done', issues: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } });
const ambiguous = (request: GeneralImageModelRequest): GeneralImageProposal => ({ kind: 'critique', verdict: 'uncertain', uncertainReason: 'ambiguous-result', summary: 'Ambiguous.', issues: ['Ambiguous edge.'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } });
const malformed = (request: GeneralImageModelRequest) => new GeneralImageModelTurnError('invalid-json', generalImageTestTurn(request, finish).receipt);

/** A script step may throw a model turn error; `calls` is the task model-call count including this call. */
type Step = (request: GeneralImageModelRequest, index: number, calls: number) => GeneralImageProposal;
type Script = Readonly<{ pace?: GeneralImagePace; planner: Step; critic: Step; onEdit?: (index: number) => void; onStatus?: (index: number) => void }>;

function setup(script: Script, clock = { at: 0 }) {
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = [], plannerCalls: number[] = []; let edits = 0, statuses = 0;
  let calls = () => 0;
  const pixels = (value: number) => encodeGeneralImagePixels(2, 1, new Uint8Array([value, 20, 30, 255, 40, 50, 60, 255]))!;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => { script.onStatus?.(++statuses); return { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } }; }),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') { planners.push(request); plannerCalls.push(calls()); return generalImageTestTurn(request, script.planner(request, planners.length, calls())); }
      critics.push(request); return generalImageTestTurn(request, script.critic(request, critics.length, calls()));
    }),
    experiment: vi.fn(async () => { edits += 1; script.onEdit?.(edits); return { kind: 'candidate' as const, pixels: pixels(60 + edits), report: { summary: 'Local result', measurements: {} } }; }),
    cancel: vi.fn(async () => undefined),
    imageEdit: vi.fn(async () => { edits += 1; script.onEdit?.(edits); return { pixels: pixels(60 + edits), summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const }; }),
  };
  const canvas = { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) };
  const controller = createGeneralImageTaskController(worker, canvas, { now: () => clock.at, maxFruitlessOnDeviceExperiments: null, maxStalledReviseRounds: null });
  calls = () => controller.getSnapshot().modelCalls;
  if (script.pace) controller.setPace(script.pace);
  const start = () => controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 10_000, maxModelCostMicros: 10_000_000 });
  return { worker, controller, planners, plannerCalls, critics, start };
}
async function run(script: Script, clock = { at: 0 }) { const f = setup(script, clock); await f.start(); return f; }

describe('delivering the best minor-only result when the planner or the budget ends the task', () => {
  it('selects the inherited-minor result over a later introduced-minor one when the planner finishes partial (s07 W17 c4 over c5)', async () => {
    const f = await run({ planner: (_request, index) => index <= 2 ? edit : finish, critic: (request, index) => revise(request, ['minor'], index === 1 ? 'inherited' : 'introduced') });
    expect(f.worker.experiment).toHaveBeenCalledTimes(2);
    const view = f.controller.getSnapshot();
    expect(view).toMatchObject({ phase: 'partial', terminalReason: 'budget-minor', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_BUDGET_DELIVERY_COPY.minor });
    expect(view.unmet).toContain(PLANNER_STOP);
    expect(view.tasks.at(-1)).toMatchObject({ outcome: 'partial', terminalReason: 'budget-minor' });
    await expect(f.controller.keep('human')).resolves.toMatchObject({ status: 'published' });
    f.controller.dispose();
  });
  it('delivers the minor-only result when the model-call limit ends a review mid-loop', async () => {
    // A plan turn makes the count odd, so the last local result is reviewed with two calls left; an ambiguous verdict escalates to the
    // expert critic, whose malformed answer needs a repair call the task no longer has.
    const f = await run({
      planner: (_request, index) => index === 1 ? plan : experiment,
      critic: (request, index, calls) => {
        if (calls === GENERAL_IMAGE_LIMITS.maxModelCalls) throw malformed(request);
        if (calls === GENERAL_IMAGE_LIMITS.maxModelCalls - 1) return ambiguous(request);
        return revise(request, index === 1 ? ['minor'] : ['major']);
      },
    });
    expect(f.plannerCalls.at(-1)).toBe(GENERAL_IMAGE_LIMITS.maxModelCalls - 2);
    const view = f.controller.getSnapshot();
    expect(view.modelCalls).toBe(GENERAL_IMAGE_LIMITS.maxModelCalls);
    expect(view).toMatchObject({ phase: 'partial', terminalReason: 'budget-minor', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_BUDGET_DELIVERY_COPY.minor });
    expect(view.selectedCandidateId).not.toBeNull();
    expect(view.tasks.at(-1)).toMatchObject({ outcome: 'partial', terminalReason: 'budget-minor' });
    f.controller.dispose();
  });
  it('still chooses an accepted incumbent first', async () => {
    const f = await run({ pace: 'until-complete', planner: (_request, index) => index <= 2 ? edit : finish, critic: (request, index) => index === 1 ? accept(request) : revise(request, ['minor'], 'inherited') });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'planner-complete', selectedCandidateId: 'candidate-1', incumbentCandidateId: 'candidate-1', summary: PLANNER_STOP });
    f.controller.dispose();
  });
  it('leaves a partial finish with nothing deliverable as it was', async () => {
    const f = await run({ planner: (_request, index) => index === 1 ? edit : finish, critic: request => revise(request, ['major']) });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'planner-complete', summary: PLANNER_STOP });
    f.controller.dispose();
  });
});

describe('budget delivery before another cycle', () => {
  const max = GENERAL_IMAGE_LIMITS.maxModelCalls;
  it('delivers at 22 of 24 calls when a deliverable exists', async () => {
    const f = await run({ planner: () => edit, critic: (request, index) => revise(request, index === 1 ? ['minor'] : ['major']) });
    expect(f.plannerCalls.at(-1)).toBe(max - 3);
    expect(f.controller.getSnapshot()).toMatchObject({ modelCalls: max - 2, phase: 'partial', terminalReason: 'budget-minor', selectedCandidateId: 'candidate-1' });
    f.controller.dispose();
  });
  it('keeps planning at 22 of 24 calls when nothing is deliverable', async () => {
    const f = await run({ planner: () => edit, critic: request => revise(request, ['major']) });
    expect(f.plannerCalls).toContain(max - 1);
    expect(f.controller.getSnapshot().terminalReason).not.toBe('budget-minor');
    f.controller.dispose();
  });
  it('keeps planning at 21 of 24 calls with a deliverable, then delivers', async () => {
    const f = await run({ planner: (_request, index) => index === 1 ? plan : edit, critic: (request, index) => revise(request, index === 1 ? ['minor'] : ['major']) });
    expect(f.plannerCalls.at(-1)).toBe(max - 2);
    expect(f.controller.getSnapshot()).toMatchObject({ modelCalls: max - 1, phase: 'partial', terminalReason: 'budget-minor', selectedCandidateId: 'candidate-1' });
    f.controller.dispose();
  });
});

describe('cycle estimate from the s06 W17 timings', () => {
  it('admits the next cycle with 449 s left after cycles of 126, 415 and 134 s', async () => {
    const clock = { at: 0 }; const cycles = [126_000, 415_000, 134_000];
    const f = await run({
      planner: (_request, index) => index <= 4 ? edit : finish, critic: request => revise(request, ['minor']),
      // Worker checks before the first cycle take the slack, so the fourth planner turn starts with 449 s left.
      onStatus: index => { if (index === 1) clock.at += GENERAL_IMAGE_LIMITS.taskTimeoutMs - 449_000 - cycles.reduce((sum, cycle) => sum + cycle, 0); },
      onEdit: index => { clock.at += cycles[index - 1] ?? 0; },
    }, clock);
    expect(f.planners[3]).toMatchObject({ remainingTaskMs: 449_000, cycleEstimateMs: 134_000 });
    expect(f.worker.experiment).toHaveBeenCalledTimes(4);
    expect(f.controller.getSnapshot().summary).not.toBe(GENERAL_IMAGE_DEADLINE_RESERVE_COPY.minor);
    f.controller.dispose();
  });
});
