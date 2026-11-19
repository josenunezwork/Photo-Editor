import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImagePace, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { GENERAL_IMAGE_BUDGET_DELIVERY_COPY } from './generalImageDeadlineReserve';

/**
 * An until-complete (autonomous) run has no user to answer a clarification. The first planner question is answered by the host in the
 * next planner request; a second ends the task like a planner finish, delivering the best minor-only result. Interactive paces still
 * surface needs-input. Fixture shape follows generalImageTaskController.minorDelivery.test.ts.
 */

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
const edit: GeneralImageProposal = { kind: 'image-edit', prompt: 'Improve appearance', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' };
const PLANNER_STOP = 'No accepted improvement within the attempts.';
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: PLANNER_STOP, unmet: [] };
type Origin = GeneralImageQualityFinding['origin'];
const finding = (severity: GeneralImageQualityFinding['severity'], viewIds: readonly string[], origin: Origin, x = 0): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds, bbox: { x, y: 0, width: 0.25, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Soft edge.', origin, disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing' });
const views = (request: GeneralImageModelRequest) => request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId).slice(0, 2);
const revise = (request: GeneralImageModelRequest, severities: readonly GeneralImageQualityFinding['severity'][], origin: Origin = 'introduced'): GeneralImageProposal => ({ kind: 'critique', verdict: 'revise', summary: 'Edge remains', issues: ['Edge remains'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: severities.map((severity, index) => finding(severity, views(request), origin, index * 0.25)) } });

/** A script step may throw a model turn error; `calls` is the task model-call count including this call. */
type Step = (request: GeneralImageModelRequest, index: number, calls: number) => GeneralImageProposal;
type Script = Readonly<{ pace?: GeneralImagePace; planner: Step; critic: Step; onEdit?: (index: number) => void; onStatus?: (index: number) => void }>;

function setup(script: Script, clock = { at: 0 }) {
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = [], plannerCalls: number[] = []; let edits = 0, experiments = 0, statuses = 0;
  let calls = () => 0;
  const pixels = (value: number) => encodeGeneralImagePixels(2, 1, new Uint8Array([value, 20, 30, 255, 40, 50, 60, 255]))!;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => { script.onStatus?.(++statuses); return { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } }; }),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') { planners.push(request); plannerCalls.push(calls()); return generalImageTestTurn(request, script.planner(request, planners.length, calls())); }
      critics.push(request); return generalImageTestTurn(request, script.critic(request, critics.length, calls()));
    }),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: pixels(100 + ++experiments), report: { summary: 'Local result', measurements: {} } })),
    cancel: vi.fn(async () => undefined),
    imageEdit: vi.fn(async () => { edits += 1; script.onEdit?.(edits); return { pixels: pixels(60 + edits), summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const }; }),
  };
  const canvas = { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) };
  const controller = createGeneralImageTaskController(worker, canvas, { now: () => clock.at });
  calls = () => controller.getSnapshot().modelCalls;
  if (script.pace) controller.setPace(script.pace);
  const start = () => controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 10_000, maxModelCostMicros: 10_000_000 });
  return { worker, controller, planners, plannerCalls, critics, start };
}
async function run(script: Script, clock = { at: 0 }) { const f = setup(script, clock); await f.start(); return f; }

const HOST_ANSWER = 'No user is available during this autonomous run.';
const question = (text: string): GeneralImageProposal => ({ kind: 'question', question: text, options: ['Trim', 'Bodywork'] });
const Q1 = 'Is the pale strip trim or bodywork?';
const Q2 = 'Should the bumper change too?';
const minorCritic: Step = request => revise(request, ['minor']);

describe('a planner question under the autonomous until-complete pace', () => {
  it('answers the first question in the next planner request and keeps planning to a candidate', async () => {
    const f = await run({ pace: 'until-complete', planner: (_request, index) => index === 1 ? question(Q1) : index === 2 ? edit : finish, critic: minorCritic });
    expect(f.planners[0]!.feedback).not.toContain(HOST_ANSWER);
    expect(f.planners[1]!.feedback).toContain(HOST_ANSWER);
    expect(f.planners[1]!.feedback).toContain(Q1);
    // The host answer costs no model call of its own: the question turn is followed directly by the next planner turn.
    expect(f.plannerCalls[1]).toBe(f.plannerCalls[0]! + 1);
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    const view = f.controller.getSnapshot();
    expect(view.candidates).toHaveLength(1);
    expect(view.phase).not.toBe('needs-input');
    expect(view.terminalReason).not.toBe('needs-input');
    expect(view.question).toBeNull();
    expect(view.journal.some(entry => entry.stage === 'question' && entry.summary === Q1)).toBe(true);
    f.controller.dispose();
  });

  it('ends on a second question by delivering the best minor-only candidate, never needs-input', async () => {
    const f = await run({ pace: 'until-complete', planner: (_request, index) => index === 1 ? edit : index === 2 ? question(Q1) : index === 3 ? question(Q2) : edit, critic: minorCritic });
    expect(f.planners).toHaveLength(3);
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(f.planners[2]!.feedback).toContain(HOST_ANSWER);
    const view = f.controller.getSnapshot();
    expect(view).toMatchObject({ phase: 'partial', terminalReason: 'budget-minor', selectedCandidateId: 'candidate-1', summary: GENERAL_IMAGE_BUDGET_DELIVERY_COPY.minor, question: null });
    expect(view.unmet).toContain(Q2);
    expect(view.tasks.at(-1)).toMatchObject({ outcome: 'partial', terminalReason: 'budget-minor' });
    f.controller.dispose();
  });

  it('ends partial on a second question when no candidate exists', async () => {
    const f = await run({ pace: 'until-complete', planner: (_request, index) => index === 1 ? question(Q1) : question(Q2), critic: minorCritic });
    expect(f.planners).toHaveLength(2);
    const view = f.controller.getSnapshot();
    expect(view).toMatchObject({ phase: 'partial', terminalReason: 'planner-complete', question: null });
    expect(view.unmet).toContain(Q2);
    f.controller.dispose();
  });
});

describe('a planner question under an interactive pace', () => {
  it.each<GeneralImagePace>(['until-accepted', 'each-candidate'])('still surfaces needs-input under %s', async pace => {
    const f = await run({ pace, planner: () => question(Q1), critic: minorCritic });
    expect(f.planners).toHaveLength(1);
    const view = f.controller.getSnapshot();
    expect(view).toMatchObject({ phase: 'needs-input', terminalReason: 'needs-input', question: { text: Q1, options: ['Trim', 'Bodywork'] } });
    f.controller.dispose();
  });
});
