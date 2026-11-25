import type { GeneralImageFrameTransform } from '@/lib/automation/generalImage/framing';
import { planGeneralImageFrame } from '@/lib/automation/generalImage/framingRaster';
import { GENERAL_IMAGE_OVERLAY_STRUCTURE_CHANGED } from '@/lib/automation/generalImage/deliveryGateCopy';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageDeliveryGateResult, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageWorkerPort, type GeneralImagePixels } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels, decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { digestGeneralImageImageServiceContext } from '@/lib/automation/generalImage/imageServiceContext';
import { digestGeneralImageWorkingScope } from '@/lib/automation/generalImage/workingInputProtocol';
import type { GeneralImageWorkingOutputProof } from '@/lib/automation/generalImage/workingInputTypes';
import { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, type GeneralImageRepairActivationRequest } from '@/lib/automation/generalImage/repairInputTypes';
import { GENERAL_IMAGE_IMAGE_VARIANTS_SCHEMA, GENERAL_IMAGE_IMAGE_VARIANTS_REVISION, GENERAL_IMAGE_IMAGE_VARIANTS_SELECTION, GENERAL_IMAGE_IMAGE_VARIANTS_REVOCATION, type GeneralImageImageVariantOutcome } from '@/lib/automation/generalImage/imageVariantTypes';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';
import { attachGeneralImageDeliveryGatePeopleMeta, GENERAL_IMAGE_DELIVERY_GATE_UNAVAILABLE_COPY, GENERAL_IMAGE_DELIVERY_GATE_VETO_COPY, GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY, type GeneralImageDeliveryGateContext } from './generalImageWorkerDeliveryGate';

const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255]))! };
const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(2, 1, new Uint8Array([0, 0, 0, 0, 255, 255, 255, 255]))! };
const edit: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): return images', explanation: 'One local result' };
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Stopping here.', unmet: [] };
const PASS: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: ['product-hue'] };
const FAIL: GeneralImageDeliveryGateResult = { pass: false, failures: ['product-hue'], measured: ['product-hue'] };
const resultPixels = (index: number) => encodeGeneralImagePixels(2, 1, new Uint8Array([10, 20, 30, 255, 60 + index * 30, 50, 60, 255]))!;
const review = (request: GeneralImageModelRequest, verdict: 'accept' | 'revise' | 'uncertain' = 'accept', severity?: GeneralImageQualityFinding['severity']): GeneralImageProposal => ({
  kind: 'critique', verdict, summary: 'Reviewed result.', issues: verdict === 'accept' ? [] : ['An inherited issue remains.'], ...(verdict === 'uncertain' ? { uncertainReason: 'ambiguous-result' as const } : {}),
  qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: severity ? [{ requirementId: 'req-1', viewIds: request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2), bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Rough edge.', origin: 'inherited', disposition: 'defect', severity, confidence: 'high', suggestedIntervention: 'local-compositing' }] : [] },
});
const controllers: ReturnType<typeof createGeneralImageTaskController>[] = [];
afterEach(() => controllers.splice(0).forEach(controller => controller.dispose()));
type Gate = NonNullable<NonNullable<GeneralImageTaskControllerOptions['deliveryPolicy']>['gate']>;
function fixture(script: { source?: GeneralImageAsset; result?: GeneralImagePixels; frame?: GeneralImageFrameTransform; onRetainedFrame?: GeneralImageTaskControllerOptions['onRetainedFrame']; goal?: string; gate?: Gate; flag?: boolean; mask?: boolean; critic?: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal; planner?: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal; relaxed?: boolean; variants?: boolean } = {}) {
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
      if (request.role === 'planner') { planners.push(request); return generalImageTestTurn(request, (script.planner ?? (() => edit))(request, planners.length)); }
      critics.push(request); notifyCriticStarted(); const turn = generalImageTestTurn(request, (script.critic ?? (request => review(request)))(request, critics.length));
      const proof = request.workingReview ? outputs.get(request.workingReview.outputId) : null;
      return proof ? { ...turn, workingAcceptedReview: { version: 'general-image-working-input-v1', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, acceptedReviewId: `${proof.outputId}-review`, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, reviewInputDigest: 'c'.repeat(64), routingPolicyId: request.routingPolicyId, model: turn.receipt.model, metRequirementIds: [], unmetRequirementIds: [] } } : turn;
    }),
    experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: script.result ?? resultPixels(++edits), ...(script.frame ? { frame: script.frame } : {}), report: { summary: 'Edited.', measurements: {} } })),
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
  const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) }, { now: () => 0, createTaskId: () => 'task-1', onRetainedFrame: script.onRetainedFrame, deliveryPolicy: { gate, ...(script.flag === false ? {} : { gateVetoesAccept: true }), ...(script.relaxed ? { relaxedAccept: true } : {}) } }));
  controllers.push(controller);
  controller.subscribe(() => {
    const view = controller.getSnapshot();
    if (view.delivery) deliveries.push({ candidate: view.candidates.find(c => c.id === view.delivery!.candidateId)!, gate: view.delivery.gate });
  });
  const invariant = () => { for (const { candidate, gate } of deliveries) { expect(passed.has(candidate.pixels)).toBe(true); expect(gate.pass).toBe(true); } };
  const start = controller.start({ goal: script.goal ?? 'Improve appearance', assets: script.mask ? [source, mask] : [script.source ?? source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10000000 });
  return { controller, worker, start, planners, critics, contexts, invariant, criticStarted, gateStarted };
}

function overlayFixturePixels() {
  const w = 96, h = 64;
  return (seam: number, overlay: boolean) => {
    const bytes = new Uint8Array(w * h * 4).fill(255);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const offset = (y * w + x) * 4;
        bytes.fill(x === seam ? 32 : 183, offset, offset + 3);
        if (overlay && y >= 10 && y < 17 && x >= 12 && x < 35) bytes.set([209, 62, 51], offset);
      }
    }
    return encodeGeneralImagePixels(w, h, bytes)!;
  };
}

describe('opt-in host identity veto across delivery paths', () => {
  it('admits a resized result only for its typed command and carries the checked frame into Keep', async () => {
    const frameSize = { width: 3, height: 2 };
    const operation = { kind: 'crop' as const, centerX: 0.5, centerY: 0.5, zoom: 1, rotation: 0 };
    const transform = planGeneralImageFrame({ width: source.width, height: source.height }, frameSize, operation, null)!;
    const pixels = encodeGeneralImagePixels(3, 2, new Uint8Array(24).fill(255))!;
    const gate = vi.fn(() => PASS);
    const onRetainedFrame = vi.fn<NonNullable<GeneralImageTaskControllerOptions['onRetainedFrame']>>();
    const framed = fixture({ result: pixels, frame: transform, goal: 'Crop the photo to 3 × 2 px.', gate, onRetainedFrame,
      planner: (_request, index) => index === 1 ? { ...edit, program: 'frame-photo:' + JSON.stringify(operation) } : finish });
    await framed.start;
    const candidate = framed.controller.getSnapshot().candidates[0];
    expect(candidate).toMatchObject({ frame: transform, pixels, hardChecks: 'passed' });
    expect(gate).toHaveBeenCalledOnce();
    expect(onRetainedFrame).toHaveBeenCalledExactlyOnceWith(candidate!.pixels, { transform, subjectMask: null, requestedSize: frameSize });
    await expect(framed.controller.keep('human')).resolves.toMatchObject({ status: 'published' });

    const forged = fixture({ result: pixels, frame: transform, onRetainedFrame, goal: 'Crop the photo to 3 × 2 px.',
      planner: (_request, index) => index === 1 ? edit : finish });
    await forged.start;
    expect(forged.controller.getSnapshot().candidates).toEqual([]);
    expect(onRetainedFrame).toHaveBeenCalledOnce();
    await expect(forged.controller.keep('human')).resolves.toMatchObject({ status: 'invalid' });
  });

  it('withholds a moved door during overlay removal even with the advisory identity gate', async () => {
    const make = overlayFixturePixels();
    const f = fixture({
      source: { ...source, ...make(62, true) },
      result: make(68, false),
      goal: 'Remove red promotional text and keep the mailbox unchanged.',
      flag: false, gate: () => PASS,
      planner: (_request, index) => index === 1 ? edit : finish,
    });
    await f.start;
    expect(f.controller.getSnapshot()).toMatchObject({
      candidates: [{ hardChecks: 'failed', review: 'rejected', reviewSummary: GENERAL_IMAGE_OVERLAY_STRUCTURE_CHANGED }],
      delivery: null, selectedCandidateId: null,
    });
    expect(f.critics).toHaveLength(0);
    expect(await f.controller.keep()).toMatchObject({ status: 'invalid' });
  });

  it('admits a clean neutral margin caption removal while still withholding moved seams', async () => {
    const w = 120, h = 80;
    const makeNeutral = (caption: boolean, seam: number) => {
      const bytes = new Uint8Array(w * h * 4).fill(255);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const offset = (y * w + x) * 4;
          if (x >= 56 && x < 110 && y >= 10 && y < 70) {
            bytes.fill(x === seam ? 32 : 183, offset, offset + 3);
          }
          if (caption && y >= 14 && y < 40 && x >= 10 && x < 42 && ((x - 10) % 4 < 2 || (y - 14) % 6 < 2)) {
            bytes.fill(118, offset, offset + 3);
          }
        }
      }
      return encodeGeneralImagePixels(w, h, bytes)!;
    };
    const goal = 'Remove only the upper-left gray caption. Keep the locker unchanged.';
    const clean = fixture({
      source: { ...source, ...makeNeutral(true, 76) },
      result: makeNeutral(false, 76),
      goal,
      flag: false, gate: () => PASS,
      planner: (_request, index) => index === 1 ? edit : finish,
    });
    await clean.start;
    expect(clean.controller.getSnapshot()).toMatchObject({
      candidates: [{ hardChecks: 'passed', review: 'accepted' }],
      delivery: { candidateId: 'candidate-1', basis: 'accepted' },
    });

    const damaged = fixture({
      source: { ...source, ...makeNeutral(true, 76) },
      result: makeNeutral(false, 82),
      goal,
      flag: false, gate: () => PASS,
      planner: (_request, index) => index === 1 ? edit : finish,
    });
    await damaged.start;
    expect(damaged.controller.getSnapshot()).toMatchObject({
      candidates: [{ hardChecks: 'failed', review: 'rejected', reviewSummary: GENERAL_IMAGE_OVERLAY_STRUCTURE_CHANGED }],
      delivery: null, selectedCandidateId: null,
    });
  });

  it('sends the result of a backdrop replacement and caption removal to the ordinary identity gate', async () => {
    const make = overlayFixturePixels();
    const gate = vi.fn(() => PASS);
    const f = fixture({
      source: { ...source, ...make(62, true) },
      result: make(68, false),
      goal: 'Show the subject on pure white. Remove the red promotional caption and surrounding panel.',
      gate,
      planner: (_request, index) => index === 1 ? edit : finish,
    });
    await f.start;
    expect(gate).toHaveBeenCalled();
    expect(f.controller.getSnapshot()).toMatchObject({
      candidates: [{ hardChecks: 'passed', review: 'accepted' }],
      delivery: { candidateId: 'candidate-1', gate: PASS },
    });
    f.invariant();
  });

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
  it('refuses an autonomous multi-variant paid batch when the person did not opt into 3 options', async () => {
    const f = fixture({ variants: true, gate: () => PASS, critic: request => review(request, 'revise', 'major'), planner: (_r, index) => index === 1 ? ({ kind: 'image-edit-variants', sourceAssetId: 'source', maskAssetId: null, variants: [{ prompt: 'First edit', explanation: 'First option' }, { prompt: 'Second edit', explanation: 'Second option' }], explanation: 'Compare two options' }) : finish });
    await f.start;
    expect(f.worker.imageVariants).not.toHaveBeenCalled();
    expect(f.worker.selectImageVariants).not.toHaveBeenCalled();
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
  it('never falsely holds any of the ten ordinary shop requests based on request words alone', async () => {
    const EMPTY_DETECTION: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: [] };
    const shopRequests = [
      'Whiten the background around the Iron Man mug',
      'Brighten this model train',
      'Sharpen the watch face',
      'Remove glare from the portrait frame',
      'Center the child safety seat',
      'Clean up the Old Man Mountain bicycle rack',
      'Improve lighting on this coffee machine',
      'Crop this ceramic bowl for the catalog',
      'Reduce glare on the blue water bottle',
      'Remove the background from the cordless drill',
    ];
    for (const goal of shopRequests) {
      const f = fixture({ goal, gate: () => EMPTY_DETECTION, critic: request => review(request, 'accept') });
      await f.start;
      const view = f.controller.getSnapshot();
      expect(view.terminalReason, `shop request "${goal}" must not be falsely held`).toBe('accepted');
      expect(view.delivery, `shop request "${goal}" must deliver`).toMatchObject({ candidateId: 'candidate-1', basis: 'accepted' });
    }
  });

  const makeUncheckedSourcePersonGate = (): Gate => () =>
    attachGeneralImageDeliveryGatePeopleMeta(
      { pass: false, failures: ['person-identity', 'people could not be checked'], measured: [] },
      { sourceDetectedPerson: true, peopleUnchecked: true },
    );

  const expectHeldUncheckedPeople = async (
    controller: ReturnType<typeof createGeneralImageTaskController>,
    expectedCandidateId?: string,
  ) => {
    const view = controller.getSnapshot();
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('people-unchecked');
    expect(view.delivery).toBeNull();
    if (expectedCandidateId) expect(view.selectedCandidateId).toBe(expectedCandidateId);
    else expect(view.selectedCandidateId).not.toBeNull();
    expect(view.summary).toBe(GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY);
    const selected = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
    expect(selected?.reviewSummary).toBe(GENERAL_IMAGE_PEOPLE_UNCHECKED_COPY);
    const pub = await controller.keep('human');
    expect(pub.status).toBe('published');
  };

  it('holds ordinary acceptance with the real worker unchecked-people response and keeps human Keep available', async () => {
    const f = fixture({
      goal: 'Improve the light on the workers',
      gate: makeUncheckedSourcePersonGate(),
      critic: request => review(request, 'accept'),
    });
    await f.start;
    expect(f.planners).toHaveLength(1);
    await expectHeldUncheckedPeople(f.controller, 'candidate-1');
  });

  it('holds repair acceptance with the real worker unchecked-people response and keeps human Keep available', async () => {
    const f = fixture({
      goal: 'Improve the light on the workers',
      gate: makeUncheckedSourcePersonGate(),
      critic: (request, index) => review(request, index === 1 ? 'revise' : 'accept', index === 1 ? 'major' : undefined),
    });
    await f.start;
    await expectHeldUncheckedPeople(f.controller, 'candidate-2');
  });

  it('refuses autonomous multi-variant spend even with an unchecked-people gate', async () => {
    const f = fixture({
      goal: 'Improve the light on the workers',
      variants: true,
      gate: makeUncheckedSourcePersonGate(),
      planner: (_r, index) => index === 1 ? ({
        kind: 'image-edit-variants',
        sourceAssetId: 'source',
        maskAssetId: null,
        variants: [{ prompt: 'Option 1', explanation: 'First' }, { prompt: 'Option 2', explanation: 'Second' }],
        explanation: 'Compare two options',
      }) : finish,
      critic: request => review(request, 'accept'),
    });
    await f.start;
    expect(f.worker.imageVariants).not.toHaveBeenCalled();
  });

  it('holds minor delivery with the real worker unchecked-people response instead of filtering the candidate out at repair-limit', async () => {
    const f = fixture({
      goal: 'Improve the light on the workers',
      gate: makeUncheckedSourcePersonGate(),
      critic: request => review(request, 'revise', 'minor'),
    });
    await f.start;
    await expectHeldUncheckedPeople(f.controller);
  });

  it('holds relaxed accept with the real worker unchecked-people response instead of dropping the candidate at repair-limit', async () => {
    const f = fixture({
      goal: 'Improve the light on the workers',
      relaxed: true,
      gate: makeUncheckedSourcePersonGate(),
      critic: request => review(request, 'revise', 'minor'),
    });
    await f.start;
    expect(f.planners.map(request => request.routing.route)).toEqual(['routine', 'repair']);
    await expectHeldUncheckedPeople(f.controller, 'candidate-2');
  });

  it('still fails closed on minor delivery when a real product failure accompanies unchecked people', async () => {
    const f = fixture({
      goal: 'Improve the light on the workers',
      gate: () => attachGeneralImageDeliveryGatePeopleMeta(
        { pass: false, failures: ['product-hue', 'person-identity', 'people could not be checked'], measured: ['product-hue'] },
        { sourceDetectedPerson: true, peopleUnchecked: true },
      ),
      critic: request => review(request, 'revise', 'minor'),
    });
    await f.start;
    const view = f.controller.getSnapshot();
    expect(view.terminalReason).toBe('repair-limit');
    expect(view.delivery).toBeNull();
  });

  it('holds when the plan targeted a region whose segmentation tool class output resolved to a person and person-identity was unmeasured', async () => {
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(source)!);
    const alphaBytes = new Uint8Array([0, 255]);
    const maskSha256 = await sha256Bytes(alphaBytes);
    const region = {
      id: 'region-1',
      taskId: 'task-1',
      intentEpoch: 0,
      sourceAssetId: 'source',
      sourceSha256,
      maskSha256,
      width: 2,
      height: 1,
      version: 1,
      bounds: { x: 1, y: 0, width: 1, height: 1 },
      coverage: 0.5,
      parentIds: [],
      overlayPreviewId: null,
      provenance: 'model' as const,
      modelId: 'sam3.1-multiplex',
      checkpointSha256: 'a'.repeat(64),
      score: 0.95,
      scoreKind: 'detector-confidence' as const,
      alpha8Base64: Buffer.from(alphaBytes).toString('base64'),
    };
    const EMPTY_DETECTION: GeneralImageDeliveryGateResult = { pass: true, failures: [], measured: [] };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 1 },
        imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          const step = request.regions?.length ? 2 : 1;
          return generalImageTestTurn(
            request,
            step === 1
              ? { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'person', exemplarBox: null } }, explanation: 'Locate subject.' }
              : { kind: 'image-edit', prompt: 'Balance lighting', sourceAssetId: 'source', maskAssetId: null, targetRegionId: 'region-1', explanation: 'Adjust lighting on region.' },
          );
        }
        return generalImageTestTurn(request, review(request, 'accept'));
      }),
      region: vi.fn(async () => ({ regions: [region], outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false } })),
      experiment: vi.fn(),
      imageEdit: vi.fn(async () => ({ pixels: resultPixels(1), summary: 'Edited.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(
      worker,
      { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'h1', layerId: 'l1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) },
      { now: () => 0, createTaskId: () => 'task-1', deliveryPolicy: { gate: () => EMPTY_DETECTION, gateVetoesAccept: true } },
    );
    controllers.push(controller);
    // Goal deliberately contains NO person words — only the segmentation tool's class output ('person') triggers expectation.
    await controller.start({ goal: 'Balance the lighting', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10000000 });
    const view = controller.getSnapshot();
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('people-unchecked');
    expect(view.delivery).toBeNull();
  });

  it('forwards the union of maskRegionIds as the deliveryGate target for Python experiments without bounding hardChecks', async () => {
    const wideSource: GeneralImageAsset = {
      id: 'source',
      name: 'locker.png',
      role: 'source',
      ...encodeGeneralImagePixels(4, 1, new Uint8Array([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255, 100, 110, 120, 255]))!,
    };
    const wideRecolored = encodeGeneralImagePixels(
      4,
      1,
      // Pixels 0 and 1 are inside maskRegionIds; pixel 2 simulates a 1-px Python dilation/feather outside maskRegionIds.
      new Uint8Array([20, 40, 110, 255, 25, 45, 115, 255, 72, 82, 95, 255, 100, 110, 120, 255]),
    )!;
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(wideSource)!);
    const alpha1 = new Uint8Array([255, 0, 0, 0]);
    const alpha2 = new Uint8Array([0, 255, 0, 0]);
    const region1 = {
      id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256,
      maskSha256: await sha256Bytes(alpha1), width: 4, height: 1, provenance: 'model' as const,
      bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.25, version: 1, parentIds: [] as string[],
      overlayPreviewId: null, modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64),
      score: 0.95, scoreKind: 'detector-confidence' as const, alpha8Base64: Buffer.from(alpha1).toString('base64'),
    };
    const region2 = {
      id: 'region-2', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256,
      maskSha256: await sha256Bytes(alpha2), width: 4, height: 1, provenance: 'model' as const,
      bounds: { x: 1, y: 0, width: 1, height: 1 }, coverage: 0.25, version: 1, parentIds: [] as string[],
      overlayPreviewId: null, modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64),
      score: 0.93, scoreKind: 'detector-confidence' as const, alpha8Base64: Buffer.from(alpha2).toString('base64'),
    };
    const contexts: GeneralImageDeliveryGateContext[] = [];
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
        provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 1 },
        imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          const step = request.regions?.length ? 2 : 1;
          return generalImageTestTurn(
            request,
            step === 1
              ? { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'locker', exemplarBox: null } }, explanation: 'Locate locker panels.' }
              : { kind: 'experiment', program: 'def edit(images, context): return images', maskRegionIds: ['region-1', 'region-2'], explanation: 'Recolor locker using maskRegionIds.' },
          );
        }
        return generalImageTestTurn(request, review(request, 'accept'));
      }),
      region: vi.fn(async () => ({ regions: [region1, region2], outcome: { kind: 'instances' as const, matchedCount: 2, returnedCount: 2, hasMore: false } })),
      experiment: vi.fn(async () => ({ kind: 'candidate' as const, pixels: wideRecolored, report: { summary: 'Recolored locker.', measurements: {} } })),
      imageEdit: vi.fn(),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(
      worker,
      { capture: vi.fn(), publish: vi.fn(async () => ({ status: 'published' as const, historyEntryId: 'h1', layerId: 'l1', form: 'replacement' as const, binding: { documentId: 'doc', revision: 2, generation: 1 }, sourceKey: null })) },
      {
        now: () => 0,
        createTaskId: () => 'task-1',
        deliveryPolicy: {
          gate: (_candidate, context) => {
            if (context) contexts.push(context);
            return context?.target ? PASS : FAIL;
          },
          gateVetoesAccept: true,
        },
      },
    );
    controllers.push(controller);
    await controller.start({ goal: 'Make this locker dark blue.', assets: [wideSource], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 10000000 });
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.target).not.toBeNull();
    const targetBytes = decodeGeneralImagePixels(contexts[0]!.target!)!;
    expect([targetBytes[3], targetBytes[7], targetBytes[11], targetBytes[15]]).toEqual([255, 255, 0, 0]);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', delivery: { candidateId: 'candidate-1', basis: 'accepted', gate: PASS } });
  });

  it.each(['maskRegionIds', 'targetRegionId'] as const)('forwards the parent target region mask to deliveryGate on finding-scoped REPAIR image edits (%s parent)', async parentMode => {
    const width = 64;
    const makeRow = (paint: (x: number) => readonly [number, number, number, number]) => {
      const bytes = new Uint8Array(width * 4);
      for (let x = 0; x < width; x += 1) bytes.set(paint(x), x * 4);
      return encodeGeneralImagePixels(width, 1, bytes)!;
    };
    const wideSource: GeneralImageAsset = {
      id: 'source', name: 'locker.png', role: 'source',
      ...makeRow(x => x < 50 ? [150, 150, 150, 255] : [255, 255, 255, 255]),
    };
    // Candidate 1 recolors pixels 0..49 dark blue (locker body).
    const firstRecolor = makeRow(x => x < 50 ? [26, 52, 89, 255] : [255, 255, 255, 255]);
    // Candidate 2 (REPAIR image-edit) restores silver handles at x=25..28 inside the narrowed finding box while keeping pixels 0..49 dark blue.
    const repairedHandles = makeRow(x => x >= 25 && x <= 28 ? [160, 160, 160, 255] : x < 50 ? [26, 52, 89, 255] : [255, 255, 255, 255]);
    const alpha = new Uint8Array(width);
    alpha.fill(255, 0, 50);
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(wideSource)!);
    const service = { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
    const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
    const region = {
      id: 'region-locker', taskId: 'task-repair-gate', intentEpoch: 0, sourceAssetId: 'source', sourceSha256,
      maskSha256: await sha256Bytes(alpha), width, height: 1, provenance: 'model' as const,
      bounds: { x: 0, y: 0, width: 50, height: 1 }, coverage: 50 / width, version: 1, parentIds: [] as string[],
      overlayPreviewId: null, modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64),
      score: 0.95, scoreKind: 'detector-confidence' as const, alpha8Base64: Buffer.from(alpha).toString('base64'),
    };
    const regionEffectiveMaskRgba = new Uint8Array(width * 4);
    for (let x = 0; x < 50; x += 1) regionEffectiveMaskRgba[x * 4 + 3] = 255;
    const regionEffectiveMaskSha256 = await sha256Bytes(regionEffectiveMaskRgba);
    const outputs = new Map<string, GeneralImageWorkingOutputProof>();
    const contexts: GeneralImageDeliveryGateContext[] = [];
    let plannerTurn = 0;
    let criticTurn = 0;
    let lastPlanner!: GeneralImageModelRequest;
    const makeProof = async (outputId: string, kind: 'python' | 'image-service', pixels: GeneralImagePixels, effectiveMaskSha256: string | null) => {
      const scopeDigest = await digestGeneralImageWorkingScope({
        taskId: lastPlanner.taskId, intentEpoch: lastPlanner.intentEpoch, width, height: 1, sourceSha256,
        protectionMaskSha256: null, serviceContextDigest, goal: lastPlanner.goal, userDirections: lastPlanner.userDirections,
        requirements: lastPlanner.requirements.map(({ id, text, proof }) => ({ id, text, ...(proof ? { proof } : {}) })),
      });
      const proof: GeneralImageWorkingOutputProof = {
        version: 'general-image-working-input-v1', taskId: lastPlanner.taskId, intentEpoch: lastPlanner.intentEpoch,
        outputId, kind, sourceSha256, protectionMaskSha256: null, scopeDigest, serviceContextDigest, width, height: 1,
        candidatePixelDigest: await sha256Bytes(decodeGeneralImagePixels(pixels)!), candidatePngDigest: 'b'.repeat(64),
        effectiveMaskSha256,
      };
      outputs.set(outputId, proof);
      return proof;
    };
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const,
        provider: 'openai', model: 'planner', providerReady: true,
        modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 4 },
        imageService: service,
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
        repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
        regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), scoreModes: [{ promptKind: 'text' as const, scoreKind: 'detector-confidence' as const }] }],
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          lastPlanner = request;
          plannerTurn += 1;
          if (plannerTurn === 1) {
            return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'text', text: 'locker', exemplarBox: null } }, explanation: 'Locate locker.' });
          }
          if (plannerTurn === 2) {
            return generalImageTestTurn(
              request,
              parentMode === 'maskRegionIds'
                ? { kind: 'experiment', program: 'def edit(images, context): return images', maskRegionIds: ['region-locker'], explanation: 'Recolor locker.' }
                : { kind: 'experiment', program: 'def edit(images, context): return images', targetRegionId: 'region-locker', explanation: 'Recolor locker.' },
            );
          }
          if (plannerTurn === 3) {
            return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Restore silver handles', sourceAssetId: 'REPAIR', maskAssetId: null, explanation: 'Repair tinted handles.' });
          }
          return generalImageTestTurn(request, finish);
        }
        criticTurn += 1;
        if (criticTurn === 1) {
          const proof = outputs.get(request.workingReview!.outputId)!;
          const views = request.qualityEvidence!.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
          const turn = generalImageTestTurn(request, {
            kind: 'critique', verdict: 'revise', summary: 'Recolored locker but tinted handles.', issues: ['Silver handles tinted navy.'],
            qualityEvidence: {
              version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest,
              findings: [{
                requirementId: 'req-1', viewIds: views, bbox: { x: 25 / width, y: 0, width: 4 / width, height: 1 },
                category: 'lighting', sourceObservation: 'Silver handles.', candidateObservation: 'Navy handles.',
                origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair',
              }],
            },
          });
          return {
            ...turn,
            workingRepairReview: {
              version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair' as const, verdict: 'revise' as const,
              taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: 'rev-1', reviewSequence: 1,
              scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest,
              effectiveMaskSha256: proof.effectiveMaskSha256, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId,
              route: turn.receipt.route === 'expert-critic' ? 'expert-critic' as const : 'critic' as const, model: turn.receipt.model,
              summary: 'Recolored locker but tinted handles.', issues: ['Silver handles tinted navy.'], metRequirementIds: [], unmetRequirementIds: [],
            },
          };
        }
        return generalImageTestTurn(request, review(request, 'accept'));
      }),
      region: vi.fn(async () => ({ regions: [region], outcome: { kind: 'instances' as const, matchedCount: 1, returnedCount: 1, hasMore: false } })),
      experiment: vi.fn(async () => ({
        kind: 'candidate' as const, pixels: firstRecolor,
        workingOutput: await makeProof('output-1', 'python', firstRecolor, parentMode === 'targetRegionId' ? regionEffectiveMaskSha256 : null),
        report: { summary: 'Recolored locker.', measurements: {} },
      })),
      activateRepairInput: vi.fn(async (request: GeneralImageRepairActivationRequest) => ({
        ...request, activationId: 'repair-act-1',
        candidatePixelDigest: outputs.get(request.outputId)!.candidatePixelDigest,
        candidatePngDigest: outputs.get(request.outputId)!.candidatePngDigest,
        expiresAt: Date.now() + 60_000,
      })),
      imageEdit: vi.fn(async () => ({
        pixels: repairedHandles, summary: 'Restored handles.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const,
      })),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(
      worker,
      { capture: vi.fn(), publish: vi.fn() },
      {
        now: () => 0,
        createTaskId: () => 'task-repair-gate',
        deliveryPolicy: {
          gate: (_candidate, context) => {
            if (context) contexts.push(context);
            if (!context?.target) return FAIL;
            const bytes = decodeGeneralImagePixels(context.target)!;
            // Delivery gate must receive the full locker region mask (x=0..49) so product-hue subtracts the recolored locker.
            const coversLocker = bytes[0 * 4 + 3] === 255 && bytes[26 * 4 + 3] === 255 && bytes[49 * 4 + 3] === 255;
            const preservesOutside = bytes[55 * 4 + 3] === 0 && bytes[63 * 4 + 3] === 0;
            return coversLocker && preservesOutside ? PASS : FAIL;
          },
          gateVetoesAccept: true,
        },
      },
    );
    controllers.push(controller);
    await controller.start({ goal: 'Make this locker dark blue.', assets: [wideSource], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
    expect(worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(contexts).toHaveLength(2);
    const repairGateTarget = decodeGeneralImagePixels(contexts[1]!.target!)!;
    expect(repairGateTarget[0 * 4 + 3]).toBe(255);
    expect(repairGateTarget[26 * 4 + 3]).toBe(255);
    expect(repairGateTarget[49 * 4 + 3]).toBe(255);
    expect(repairGateTarget[55 * 4 + 3]).toBe(0);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', delivery: { candidateId: 'candidate-2', basis: 'accepted', gate: PASS } });
  });
});
