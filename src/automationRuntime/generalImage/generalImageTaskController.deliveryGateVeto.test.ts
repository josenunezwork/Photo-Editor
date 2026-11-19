import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageDeliveryGateResult, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageWorkerPort, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION, type GeneralImageImageVariantOutcome } from '@/lib/automation/generalImage/imageVariantTypes';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';
import { GENERAL_IMAGE_DELIVERY_GATE_UNAVAILABLE_COPY, GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY, type GeneralImageDeliveryGateContext } from './generalImageWorkerDeliveryGate';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(2, 1, new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]))! };
const edit: GeneralImageProposal = { kind: 'image-edit', prompt: 'Improve appearance', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' };
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Stopping here.', unmet: [] };
const PASS: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['product-hue'] };
const FAIL: GeneralImageDeliveryGateResult = { pass: false, failures: ['product-hue'], measured: ['product-hue'] };
const resultPixels = (index: number) => encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 60 + index, 50, 60, 255]))!;
const review = (request: GeneralImageModelRequest, verdict: 'accept' | 'revise' | 'uncertain' = 'accept', severity?: GeneralImageQualityFinding['severity']): GeneralImageProposal => ({
  kind: 'critique', verdict, summary: 'Reviewed result.', issues: verdict === 'accept' ? [] : ['An inherited issue remains.'], ...(verdict === 'uncertain' ? { uncertainReason: 'ambiguous-result' as const } : {}),
  qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: severity ? [{ requirementId: 'req-1', viewIds: request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2), bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Rough edge.', origin: 'inherited', disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing' }] : [] },
});
const controllers: ReturnType<typeof createGeneralImageTaskController>[] = [];
afterEach(() => controllers.splice(0).forEach(controller => controller.dispose()));
type Gate = NonNullable<NonNullable<GeneralImageTaskControllerOptions['deliveryPolicy']>['gate']>;
function fixture(script: { goal?: string; gate?: Gate; flag?: boolean; mask?: boolean; critic?: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal; planner?: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal; relaxed?: boolean; variants?: boolean } = {}) {
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = [], contexts: GeneralImageDeliveryGateContext[] = [];
  let notifyCriticStarted!: () => void, notifyGateStarted!: () => void;
  const criticStarted = new Promise<void>(resolve => { notifyCriticStarted = resolve; });
  const gateStarted = new Promise<void>(resolve => { notifyGateStarted = resolve; });
  const passed = new WeakSet<GeneralImagePixels>(), deliveries: { candidate: GeneralImageCandidate; gate: GeneralImageDeliveryGateResult }[] = [];
  let edits = 0; const service = { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
  const outputs = new Map<string, GeneralImageWorkingOutputProof>();
  const gate: Gate = (candidate, context) => {
    if (context) contexts.push(context);
    notifyGateStarted();
    const result = (script.gate ?? (() => FAIL))(candidate, context);
    const record = (value: GeneralImageDeliveryGateResult) => { if (value.pass === true && Array.isArray(value.failures) && value.failures.length === 0 && Array.isArray(value.measured)) passed.add(candidate.pixels); return value; };
    return result instanceof Promise ? result.then(record) : record(result);
  };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 1 }, imageService: service, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true }, ...(script.variants ? { imageVariants: { version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, executionRevision: GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, ready: true, maxVariants: 3 as const, selection: GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, revocation: GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION } } : {}) })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') { planners.push(request); return generalImageTestTurn(request, (script.planner ?? (() => ({ ...edit, maskAssetId: script.mask ? 'mask' : null })))(request, planners.length)); }
      critics.push(request); notifyCriticStarted(); const turn = generalImageTestTurn(request, (script.critic ?? (request => review(request)))(request, critics.length));
      const proof = request.workingReview ? outputs.get(request.workingReview.outputId) : null;
      return proof ? { ...turn, workingAcceptedReview: { version: 'general-image-working-input-v1', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, acceptedReviewId: `${proof.outputId}-review`, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, reviewInputDigest: 'c'.repeat(64), routingPolicyId: request.routingPolicyId, model: turn.receipt.model, metRequirementIds: [], unmetRequirementIds: [] } } : turn;
    }),
    experiment: vi.fn(),
    imageEdit: vi.fn(async () => ({ pixels: resultPixels(++edits), summary: 'Edited.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })),
    cancel: vi.fn(async () => undefined),
  };
  if (script.variants) {
    worker.imageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['imageVariants']>>(async request => {
      const planner = planners.at(-1)!, sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!), serviceContextDigest = await digestGeneralImageImageServiceContext(service);
      const scopeDigest = await digestGeneralImageWorkingScope({ taskId: planner.taskId, intentEpoch: planner.intentEpoch, width: 2, height: 1, sourceSha256, protectionMaskSha256: null, serviceContextDigest, goal: planner.goal, userDirections: planner.userDirections, requirements: planner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })) });
      const outcomes: GeneralImageImageVariantOutcome[] = [];
      for (let ordinal = 0; ordinal < 2; ordinal++) {
        const pixels = resultPixels(ordinal + 1), outputId = `output-${ordinal}`;
        const proof: GeneralImageWorkingOutputProof = { version: 'general-image-working-input-v1', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId, kind: 'image-service', sourceSha256, protectionMaskSha256: null, scopeDigest, serviceContextDigest, width: 2, height: 1, candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: null };
        outputs.set(outputId, proof);
        outcomes.push({ kind: 'candidate', receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: 'batch', variantId: `variant-${ordinal}`, ordinal, reservedMicros: 10, retainedMicros: 10, dispatch: 'sent', dispatchedAt: 0, settledAt: 1 }, result: { pixels, workingOutput: proof, summary: 'Edited.', measurements: {}, chargedMicros: 10, costStatus: 'reported' } });
      }
      return { version: GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, taskId: request.taskId, intentEpoch: request.intentEpoch, requestId: request.requestId, batchId: 'batch', selection: GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, outcomes, reviewHolds: [...outputs.values()].map((p, i) => ({ variantId: `variant-${i}`, outputId: p.outputId, candidatePixelDigest: p.candidatePixelDigest, ceilingMicros: request.reviewCeilingMicros })), selectorHoldMicros: request.selectorCeilingMicros };
    });
    worker.selectImageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['selectImageVariants']>>(async request => ({ version: request.version, taskId: request.taskId, intentEpoch: request.intentEpoch, batchId: request.batchId, outcome: 'single-eligible', selectedVariantId: 'variant-1', receipt: null }));
    worker.finishImageVariants = vi.fn<NonNullable<GeneralImageWorkerPort['finishImageVariants']>>(async request => ({ ...request, finished: true }));
    worker.revokeImageVariants = vi.fn();
  }
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) }, { now: () => 0, createTaskId: () => 'task-1', deliveryPolicy: { gate, ...(script.flag === false ? {} : { gateVetoesAccept: true }), ...(script.relaxed ? { relaxedAccept: true } : {}) } });
  controllers.push(controller);
  controller.subscribe(() => {
    const view = controller.getSnapshot();
    if (view.delivery) deliveries.push({ candidate: view.candidates.find(c => c.id === view.delivery!.candidateId)!, gate: view.delivery.gate });
  });
  const invariant = () => { for (const { candidate, gate } of deliveries) { expect(passed.has(candidate.pixels)).toBe(true); expect(gate.pass).toBe(true); } };
  const start = controller.start({ goal: script.goal ?? 'Improve appearance', assets: script.mask ? [source, mask] : [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10000000 });
  return { controller, worker, start, planners, critics, contexts, invariant, criticStarted, gateStarted };
}

describe('opt-in host identity veto across delivery paths', () => {
  it('vetoes a drifted accept before accounting and delivers the next passing candidate', async () => {
    const f = fixture({ gate: c => c.id === 'candidate-1' ? FAIL : PASS }); await f.start;
    const view = f.controller.getSnapshot();
    expect(view.candidates[0]).toMatchObject({ review: 'revise', reviewSummary: GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY, metRequirementIds: [] });
    expect(view.journal.filter(e => e.summary === GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY)).toHaveLength(1);
    expect(f.planners).toHaveLength(2); expect(f.planners[1]!.feedback).toContain('product-hue');
    expect(view).toMatchObject({ delivery: { candidateId: 'candidate-2', basis: 'accepted', gate: PASS } }); f.invariant();
  });
  it('says the check could not run, not that identity changed, when the gate throws', async () => {
    const f = fixture({ gate: () => { throw new Error('worker 502'); } }); await f.start;
    const first = f.controller.getSnapshot().candidates[0]!;
    expect(first).toMatchObject({ review: 'revise', reviewSummary: GENERAL_IMAGE_DELIVERY_GATE_UNAVAILABLE_COPY, metRequirementIds: [] });
    expect(f.controller.getSnapshot().delivery?.basis).not.toBe('accepted');
  });
  it('never delivers a drifted accept when the repair budget stops the task', async () => {
    const f = fixture(); await f.start;
    expect(f.controller.getSnapshot()).toMatchObject({ terminalReason: 'repair-limit', delivery: null }); f.invariant();
  });
  it('filters failing minor-only candidates and still delivers a passing minor candidate', async () => {
    for (const passing of [false, true]) {
      const f = fixture({ gate: () => passing ? PASS : FAIL, critic: request => review(request, 'revise', 'minor') }); await f.start;
      if (passing) expect(f.controller.getSnapshot().delivery).toMatchObject({ basis: 'minor', gate: PASS });
      else expect(f.controller.getSnapshot().delivery).toBeNull(); f.invariant();
    }
  });
  it('excludes gate failures from best effort and relaxed accept', async () => {
    const f = fixture({ critic: (request, index) => review(request, index === 1 ? 'revise' : 'uncertain', 'major') }); await f.start;
    expect(f.controller.getSnapshot().delivery).toBeNull(); f.invariant();
    const relaxed = fixture({ relaxed: true, critic: request => review(request, 'revise', 'minor') }); await relaxed.start;
    expect(relaxed.controller.getSnapshot().delivery).toBeNull(); relaxed.invariant();
  });
  it.each(['reject', 'invalid', 'contradictory'] as const)('fails closed for a %s gate', async kind => {
    const f = fixture({ gate: () => kind === 'reject' ? Promise.reject(Error('transport')) : (kind === 'invalid' ? { pass: true } : { pass: true, failures: ['drift'], measured: [] }) as GeneralImageDeliveryGateResult });
    await f.start; expect(f.controller.getSnapshot().delivery).toBeNull(); f.invariant();
  });
  it('awaits an asynchronous gate before accepting and treats pending at Stop as failure', async () => {
    let resolve!: (value: GeneralImageDeliveryGateResult) => void;
    const promise = new Promise<GeneralImageDeliveryGateResult>(done => { resolve = done; });
    const f = fixture({ gate: () => promise });
    await Promise.all([f.gateStarted, f.criticStarted]);
    expect(f.contexts).toHaveLength(1); expect(f.critics).toHaveLength(1); expect(f.controller.getSnapshot().candidates[0]!.review).toBe('pending');
    expect(f.controller.getSnapshot().delivery).toBeNull(); resolve(PASS); await f.start;
    expect(f.controller.getSnapshot().delivery).toMatchObject({ basis: 'accepted', gate: PASS }); f.invariant();
    let settle!: (value: GeneralImageDeliveryGateResult) => void;
    const stopped = fixture({ gate: () => new Promise(done => { settle = done; }) });
    await Promise.all([stopped.gateStarted, stopped.criticStarted]);
    expect(stopped.contexts).toHaveLength(1); stopped.controller.stop();
    expect(stopped.controller.getSnapshot().delivery).toBeNull(); settle(FAIL); await stopped.start;
    expect(stopped.controller.getSnapshot().delivery).toBeNull(); stopped.invariant();
  });
  it('binds task, source, effective mask and a signal that only disposal aborts', async () => {
    for (const withMask of [false, true]) {
      const f = fixture({ mask: withMask, gate: () => PASS }); await f.start;
      const context = f.contexts[0]!;
      expect(context).toMatchObject({ taskId: 'task-1', intentEpoch: 0, source });
      expect(context.target).toEqual(withMask ? mask : null);
      f.controller.stop(); expect(context.signal.aborted).toBe(false);
      f.controller.dispose(); expect(context.signal.aborted).toBe(true); f.invariant();
    }
  });
  it('does not accept an old-direction review when steering occurs during the gate wait', async () => {
    let resolve!: (value: GeneralImageDeliveryGateResult) => void;
    const f = fixture({ planner: (_r, index) => index === 1 ? edit : finish, gate: () => new Promise(done => { resolve = done; }) });
    await Promise.all([f.gateStarted, f.criticStarted]);
    expect(f.contexts).toHaveLength(1); expect(f.controller.steer('Keep the color and change only the background.')).toBe('queued');
    resolve(PASS); await f.start;
    expect(f.controller.getSnapshot().candidates[0]!.review).not.toBe('accepted');
    expect(f.planners.at(-1)!.intentEpoch).toBe(1); expect(f.controller.getSnapshot().delivery?.basis).not.toBe('accepted'); f.invariant();
  });
  it('keeps runner semantics with the flag off: the first critic accept is delivered', async () => {
    const f = fixture({ flag: false, gate: () => FAIL }); await f.start;
    expect(f.controller.getSnapshot()).toMatchObject({ delivery: { candidateId: 'candidate-1', basis: 'accepted', gate: { pass: true } } });
    expect(f.planners).toHaveLength(1);
  });
  it('delivers best effort when no variant in the batch is accepted', async () => {
    const f = fixture({ variants: true, gate: () => PASS, critic: request => review(request, 'revise', 'major'), planner: () => ({ kind: 'image-edit-variants', sourceAssetId: 'source', maskAssetId: null, variants: [{ prompt: 'First edit', explanation: 'First option' }, { prompt: 'Second edit', explanation: 'Second option' }], explanation: 'Compare two options' }) });
    await f.start;
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'variants-partial', delivery: { basis: 'best-effort', stopReason: 'variants-partial', gate: PASS } });
    expect(f.worker.selectImageVariants).not.toHaveBeenCalled();
    expect(f.controller.getSnapshot().selectedCandidateId).toBe(f.controller.getSnapshot().delivery!.candidateId); f.invariant();
  });
  it('vetoes a drifted accepted variant and delivers the passing variant', async () => {
    const f = fixture({ variants: true, gate: c => c.id === 'candidate-1' ? FAIL : PASS, planner: () => ({ kind: 'image-edit-variants', sourceAssetId: 'source', maskAssetId: null, variants: [{ prompt: 'First edit', explanation: 'First option' }, { prompt: 'Second edit', explanation: 'Second option' }], explanation: 'Compare two options' }) });
    await f.start;
    expect(f.worker.imageVariants).toHaveBeenCalledOnce(); expect(f.critics).toHaveLength(2);
    expect(f.controller.getSnapshot().candidates[0]).toMatchObject({ review: 'revise', metRequirementIds: [], reviewSummary: GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY });
    expect(f.controller.getSnapshot().delivery).toMatchObject({ candidateId: 'candidate-2', basis: 'accepted', gate: PASS }); f.invariant();
  });
  it('passes plain identity-gate reasons to the planner even when the critic already returned revise', async () => {
    const SKIN_FAIL: GeneralImageDeliveryGateResult = { pass: false, failures: ['person-identity', 'skin tone shifted', 'edges smeared into the subject'], measured: ['person-identity'] };
    const f = fixture({
      relaxed: true,
      gate: c => c.id === 'candidate-1' ? SKIN_FAIL : PASS,
      critic: (request, index) => review(request, index === 1 ? 'revise' : 'accept', index === 1 ? 'minor' : undefined),
    });
    await f.start;
    expect(f.planners).toHaveLength(2);
    expect(f.planners[1]!.feedback).toContain('skin tone shifted');
    expect(f.planners[1]!.feedback).toContain('edges smeared into the subject');
    expect(f.controller.getSnapshot().delivery).toMatchObject({ candidateId: 'candidate-2', basis: 'accepted', gate: PASS });
    f.invariant();
  });
  it('holds the candidate for human attention when people are expected but detection returned none, keeping human Keep available', async () => {
    const EMPTY_DETECTION: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: [] };
    const f = fixture({
      goal: 'Match the two workers to the warehouse lighting',
      gate: () => EMPTY_DETECTION,
      critic: request => review(request, 'accept'),
    });
    await f.start;
    const view = f.controller.getSnapshot();
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('people-unchecked');
    expect(view.selectedCandidateId).toBe('candidate-1');
    expect(view.delivery).toBeNull();
    expect(view.summary.toLowerCase()).toContain('people could not be checked');
    expect(view.candidates[0]).toMatchObject({ review: 'revise', hardChecks: 'passed' });
    expect(f.planners).toHaveLength(1);
    // Explicit human Keep stays available with the warning.
    const pub = await f.controller.keep('human');
    expect(pub.status).toBe('published');
  });
});
