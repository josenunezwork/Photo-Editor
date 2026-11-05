import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import { validateGeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityBox, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';

// A 600x400 source; each image edit darkens the right half a little more, so every candidate differs from the source and the last one.
const W = 600, H = 400;
const image = (value: number) => { const bytes = new Uint8Array(W * H * 4).fill(255); for (let i = 0; i < bytes.length; i += 4) bytes[i] = (i / 4) % W < 300 ? 40 : value; return encodeGeneralImagePixels(W, H, bytes)!; };
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...image(200) };
// The plan's inventory in the COMPOSITE_TELL_INVENTORY_GUIDANCE wording: a pale halo and a contact problem, in source pixels.
const INVENTORY = 'Inventory: pale halo along the left rim [60, 40, 30, 120]; missing contact shadow under the base [300, 340, 180, 40]. Then fix them one at a time.';
const HALO: GeneralImageQualityBox = { x: 0.1, y: 0.1, width: 0.05, height: 0.3 };
const A: GeneralImageQualityBox = { x: 0.02, y: 0.05, width: 0.05, height: 0.05 };
const B: GeneralImageQualityBox = { x: 0.85, y: 0.6, width: 0.1, height: 0.1 };

type Cited = Readonly<{ bbox: GeneralImageQualityBox; disposition?: GeneralImageQualityFinding['disposition']; severity?: GeneralImageQualityFinding['severity']; category?: GeneralImageQualityFinding['category'] }>;
type Review = Readonly<{ verdict: 'accept' | 'revise' | 'reject'; findings: readonly Cited[] }>;
const finding = (cited: Cited, viewIds: readonly string[]): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds, bbox: cited.bbox, category: cited.category ?? 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: cited.disposition === 'nonissue' ? 'Clean edge.' : 'Pale rim.', origin: 'introduced', disposition: cited.disposition ?? 'defect', severity: cited.disposition === 'nonissue' ? 'none' : cited.severity ?? 'major', confidence: 'high', suggestedIntervention: cited.disposition === 'nonissue' ? 'none' : 'bounded-image-repair' });

/** A plan (with `summary`), then image edits until `reviews` runs out, then finish; the critic answers `reviews[n]` for candidate n+1. */
async function run(reviews: readonly Review[], options: GeneralImageTaskControllerOptions = {}, extra: Readonly<{ summary?: string; criticAt?: number }> = {}) {
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = []; let edits = 0, clock = 1_000;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') {
        planners.push(request);
        if (planners.length === 1) return generalImageTestTurn(request, { kind: 'plan', requirements: ['Clean the composite'], summary: extra.summary ?? INVENTORY });
        const edit: GeneralImageProposal = { kind: 'image-edit', prompt: 'Clean the halo', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' };
        return generalImageTestTurn(request, edits < reviews.length ? edit : { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] });
      }
      critics.push(request);
      if (extra.criticAt !== undefined) clock = extra.criticAt;
      const review = reviews[critics.length - 1] ?? { verdict: 'accept', findings: [] };
      const viewIds = request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId).slice(0, 2);
      return generalImageTestTurn(request, { kind: 'critique', verdict: review.verdict, summary: 'Checked', issues: review.verdict === 'accept' ? [] : ['Rims remain'], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: review.findings.map(cited => finding(cited, viewIds)) } });
    }),
    experiment: vi.fn(), cancel: vi.fn(async () => undefined),
    imageEdit: vi.fn(async () => ({ pixels: image(200 - 20 * ++edits), summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })),
  };
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { now: () => clock, createTaskId: () => 'task-1', ...options });
  await controller.start({ goal: 'Clean the composite', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
  return { controller, planners, critics, worker };
}
const boxesOf = (request: GeneralImageModelRequest | undefined) => (request?.priorOpenFindings ?? []).map(entry => entry.bbox);

describe("tell ledger ('carry')", () => {
  it('carries a two-item plan inventory to the next planner as feedback text only, never as priorOpenFindings', async () => {
    const f = await run([{ verdict: 'revise', findings: [] }], { tellLedger: 'carry' });
    expect(f.planners[0]).not.toHaveProperty('priorOpenFindings');
    const second = f.planners[1]!;
    expect(second).not.toHaveProperty('priorOpenFindings'); expect(f.critics[0]).not.toHaveProperty('priorOpenFindings');
    expect(second.feedback).toContain("Open composite tells (normalized source boxes). From the plan inventory (the plan's own guesses, no review has cited them): [x 0.100, y 0.100, w 0.050, h 0.300] major matte-edge; [x 0.500, y 0.850, w 0.300, h 0.100] major contact. Address one tell class per step");
    f.controller.dispose();
  });
  it('gives planner and critic a review-cited item as priorOpenFindings, but a plan-inventory item only as planner text', async () => {
    const f = await run([{ verdict: 'revise', findings: [{ bbox: A }] }, { verdict: 'accept', findings: [] }], { tellLedger: 'carry' });
    const planner = f.planners[2]!, critic = f.critics[1]!;
    expect(boxesOf(planner)).toEqual([A]); expect(boxesOf(critic)).toEqual([A]);
    expect(planner.feedback).toContain("From the plan inventory (the plan's own guesses, no review has cited them): [x 0.100, y 0.100, w 0.050, h 0.300] major matte-edge; [x 0.500, y 0.850, w 0.300, h 0.100] major contact. Cited by earlier reviews: [x 0.020, y 0.050, w 0.050, h 0.050] major matte-edge.");
    // The worker admits a planner request that carries priorOpenFindings.
    expect(parseGeneralImageModelRequest(JSON.parse(JSON.stringify(planner)))?.priorOpenFindings).toHaveLength(1);
    f.controller.dispose();
  });
  it('gives the third critic every open finding: A from candidate 1 as well as B from candidate 2', async () => {
    const reviews: Review[] = [{ verdict: 'revise', findings: [{ bbox: A }] }, { verdict: 'revise', findings: [{ bbox: B }] }, { verdict: 'accept', findings: [{ bbox: A, disposition: 'nonissue' }, { bbox: B, disposition: 'nonissue' }] }];
    const on = await run(reviews, { tellLedger: 'carry' }, { summary: 'inventory: none' });
    expect(boxesOf(on.critics[2])).toEqual([B, A]);
    // Without the ledger only the last reviewed candidate's B reaches the critic: the measured drop.
    const off = await run(reviews, {}, { summary: 'inventory: none' });
    expect(boxesOf(off.critics[2])).toEqual([B]);
    on.controller.dispose(); off.controller.dispose();
  });
  it('keeps an item open when a rejected review calls it a nonissue', async () => {
    const f = await run([{ verdict: 'revise', findings: [{ bbox: A }] }, { verdict: 'reject', findings: [{ bbox: A, disposition: 'nonissue' }] }, { verdict: 'accept', findings: [] }], { tellLedger: 'carry' }, { summary: 'inventory: none' });
    expect(boxesOf(f.critics[2])).toEqual([A]);
    f.controller.dispose();
  });
  it('closes an item on a revise review that calls it a nonissue', async () => {
    const f = await run([{ verdict: 'revise', findings: [{ bbox: A }] }, { verdict: 'revise', findings: [{ bbox: A, disposition: 'nonissue' }, { bbox: B }] }, { verdict: 'accept', findings: [] }], { tellLedger: 'carry' }, { summary: 'inventory: none' });
    expect(boxesOf(f.critics[2])).toEqual([B]);
    f.controller.dispose();
  });
});

describe("tell ledger 'off'", () => {
  it('leaves planner and critic requests identical to the baseline recorded before the ledger existed', async () => {
    const reviews: Review[] = [{ verdict: 'revise', findings: [{ bbox: A }] }, { verdict: 'revise', findings: [{ bbox: B }] }, { verdict: 'accept', findings: [] }];
    const absent = await run(reviews), off = await run(reviews, { tellLedger: 'off' });
    expect(JSON.stringify(off.planners)).toBe(JSON.stringify(absent.planners)); expect(JSON.stringify(off.critics)).toBe(JSON.stringify(absent.critics));
    expect(JSON.stringify({ planners: absent.planners.map(({ feedback, priorOpenFindings }) => ({ feedback, priorOpenFindings })), critics: absent.critics.map(({ feedback, priorOpenFindings }) => ({ feedback, priorOpenFindings })) })).toMatchSnapshot();
    expect(JSON.stringify([...absent.planners, ...absent.critics])).toMatchSnapshot();
    absent.controller.dispose(); off.controller.dispose();
  });
});

describe("tell ledger 'carry+continue'", () => {
  const accept: Review = { verdict: 'accept', findings: [{ bbox: HALO, severity: 'major' }] };
  it('turns the first accept that still localizes a ledger box as a major defect into revise, once per task', async () => {
    const f = await run([accept, accept, accept], { tellLedger: 'carry+continue' });
    const snapshot = f.controller.getSnapshot();
    expect(snapshot.candidates.map(candidate => candidate.review)).toEqual(['revise', 'accepted']);
    expect(snapshot.journal.filter(entry => entry.summary.startsWith('Accept withheld once: an open composite tell'))).toHaveLength(1);
    expect(f.planners.at(-1)!.feedback).toContain('Open-tell ledger: the review still finds a major matte-edge defect at');
    f.controller.dispose();
  });
  it("never downgrades with 'carry', or for a minor defect", async () => {
    const carry = await run([accept], { tellLedger: 'carry' });
    expect(carry.controller.getSnapshot().candidates.map(candidate => candidate.review)).toEqual(['accepted']);
    const minor = await run([{ verdict: 'accept', findings: [{ bbox: HALO, severity: 'minor' }] }], { tellLedger: 'carry+continue' });
    expect(minor.controller.getSnapshot().candidates.map(candidate => candidate.review)).toEqual(['accepted']);
    carry.controller.dispose(); minor.controller.dispose();
  });
  it('keeps the accept when no repair cycle is affordable', async () => {
    const f = await run([accept, accept], { tellLedger: 'carry+continue' }, { criticAt: 1_000 + GENERAL_IMAGE_LIMITS.taskTimeoutMs - 300_000 });
    const snapshot = f.controller.getSnapshot();
    expect(snapshot.candidates.map(candidate => candidate.review)).toEqual(['accepted']);
    expect(snapshot.journal.some(entry => entry.summary === 'Accept kept: an open composite tell is still a major defect, and no repair cycle is left.')).toBe(true);
    // The kept accept records the unrepaired tell on the retained review as an open minor finding, as coverage does.
    expect(snapshot.candidates[0]!.qualityEvidence?.findings).toEqual([expect.objectContaining({ severity: 'major', disposition: 'defect' }), expect.objectContaining({ severity: 'minor', disposition: 'uncertain', category: 'matte-edge', bbox: { x: 60 / W, y: 40 / H, width: 30 / W, height: 120 / H } })]);
    expect(validateGeneralImageQualityEvidence(snapshot.candidates[0]!.qualityEvidence!, snapshot.candidates[0]!.qualityReviewContext!, snapshot.requirements)).toBe(true);
    f.controller.dispose();
  });
});
