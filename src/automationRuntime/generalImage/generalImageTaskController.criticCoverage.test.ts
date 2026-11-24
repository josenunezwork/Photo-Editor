import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { validateGeneralImageQualityEvidence } from '@/lib/automation/generalImage/qualityEvidenceProtocol';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { generalImageMinorFindingDelivery } from './generalImageDeadlineReserve';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageModelRequest, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import * as boundedVerification from '@/lib/automation/generalImage/boundedVerification';
import { createGeneralImageTaskController, type GeneralImageTaskControllerOptions } from './generalImageTaskController';

// Unreadable coverage pixels are simulated by the atlas returning no result, which the controller's coverage reader passes through.
const atlas = vi.hoisted(() => ({ unreadable: false }));
vi.mock('./generalImageChangeAtlas', async importOriginal => {
  const actual = await importOriginal<typeof import('./generalImageChangeAtlas')>();
  return { ...actual, generalImageCriticCoverage: (...args: Parameters<typeof actual.generalImageCriticCoverage>) => atlas.unreadable ? null : actual.generalImageCriticCoverage(...args) };
});

// A 96x96 grey source; each image edit paints one new 6x6 white blob, so every candidate differs from the source and the last one.
const SIZE = 96;
const grey = () => { const bytes = new Uint8Array(SIZE * SIZE * 4); for (let i = 0; i < bytes.length; i += 4) { bytes[i] = bytes[i + 1] = bytes[i + 2] = 100; bytes[i + 3] = 255; } return bytes; };
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(SIZE, SIZE, grey())! };
const blob = (call: number) => { const bytes = grey(); for (let y = 60; y < 66; y++) for (let x = 10 + call * 12; x < 16 + call * 12; x++) bytes.fill(250, (y * SIZE + x) * 4, (y * SIZE + x) * 4 + 3); return encodeGeneralImagePixels(SIZE, SIZE, bytes)!; };
const STRONG = 'Host collateral check flagged possible damage outside the requested change: changed area of 36 px outside the region the edit was allowed to touch at x 10-16, y 60-66. Compare source and candidate crops there before accepting.';
const EVIDENCE = 'Host collateral evidence (weak signals for inspection, not proof of damage): a new near-white blob appeared (36 px; 1 in all) at x 10-16, y 60-66. Look at source and candidate crops there and judge each on sight.';

/** `quality` adds the localized quality-evidence capability (the critic returns no findings); `criticAt` moves the clock when the critic answers. */
async function run(summary: string, options: GeneralImageTaskControllerOptions = {}, extra: Readonly<{ quality?: boolean; criticAt?: number }> = {}) {
  const critics: GeneralImageModelRequest[] = []; let calls = 0, clock = 1_000;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, ...(extra.quality ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } } : {}) })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') return generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Clean the halo', sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
      critics.push(request);
      if (request.verification) return generalImageTestTurn(request, {
        kind: 'verification', checks: boundedVerification.generalImageVerificationRubric(request).map(({ id }) => ({
          id, result: 'fail', observation: 'A pale edge remains near the edit.', defect: null, alternateOperation: null,
        })),
      });
      if (extra.criticAt !== undefined) clock = extra.criticAt;
      return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [], ...(request.qualityEvidence ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence.viewSetDigest, findings: [] } } : {}) });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(async () => ({ pixels: blob(calls++), summary, measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })), cancel: vi.fn(async () => undefined),
  };
  const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { now: () => clock, createTaskId: () => 'task-1', ...options }));
  await controller.start({ goal: 'Clean the halo', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
  return { controller, critics, worker };
}
const crops = (request: GeneralImageModelRequest) => request.previews.filter(preview => preview.crop).map(preview => [preview.role, preview.crop!.x, preview.crop!.y, preview.crop!.width, preview.crop!.height]);

describe('critic coverage for generative candidates', () => {
  it('retains unqualified verifier findings as advice without changing the legacy verdict', async () => {
    const f = await run('External image-edit candidate received.', { boundedVerifier: true });
    expect(f.critics.map(turn => turn.verification?.scope)).toEqual(['all', undefined]);
    expect(f.critics[0]).toMatchObject({ remainingInspections: 0, imageServicesAllowed: false });
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted', candidates: [
      { review: 'accepted', verificationNotes: ['A pale edge remains near the edit.'] },
    ] });
    expect(f.worker.imageEdit).toHaveBeenCalledOnce();
    f.controller.dispose();
  });
  it('keeps a draft selectable while a qualified defect blocks the ordinary accept', async () => {
    const gate = vi.spyOn(boundedVerification, 'generalImageVerificationFindings')
      .mockImplementation(checks => ({ gating: checks.slice(0, 1), advisory: checks.slice(1) }));
    try {
      const f = await run('External image-edit candidate received.', { boundedVerifier: true });
      expect(f.controller.getSnapshot()).toMatchObject({
        phase: 'partial', selectedCandidateId: 'candidate-1',
        candidates: [{ review: 'revise', reviewSummary: 'A pale edge remains near the edit.' }],
      });
      expect(f.worker.imageEdit).toHaveBeenCalledOnce();
      f.controller.dispose();
    } finally {
      gate.mockRestore();
    }
  });
  it('skips uncalibrated bounded-verifier scopes on the calibrated Sol critic route so fall-throughs keep their full call budget', async () => {
    const calibratedPolicy = {
      ...GENERAL_IMAGE_TEST_POLICY,
      plannerProvider: 'codex-cli' as const,
      plannerAdapterRevision: 'codex-cli-exec-json-v1' as const,
      routine: { model: boundedVerification.GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, maxCostMicrosPerCall: 1_000 },
      repair: { model: boundedVerification.GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, maxCostMicrosPerCall: 1_000 },
      critic: { model: boundedVerification.GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, maxCostMicrosPerCall: 1_000 },
      'expert-critic': { model: boundedVerification.GENERAL_IMAGE_CALIBRATED_VERIFIER_MODEL, maxCostMicrosPerCall: 1_000 },
    };
    const replyTurn = (request: GeneralImageModelRequest, proposal: import('@/lib/automation/generalImage/types').GeneralImageProposal) => ({
      proposal,
      receipt: {
        taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId,
        provider: 'codex-cli' as const, route: request.routing.route,
        model: calibratedPolicy[request.routing.route].model, reservedMicros: 1_000,
        usage: { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 0 },
      },
    });
    const runGoal = async (goal: string) => {
      const critics: GeneralImageModelRequest[] = [];
      let calls = 0;
      const worker: GeneralImageWorkerPort = {
        status: vi.fn(async () => ({
          version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'codex-cli',
          model: calibratedPolicy.routine.model, providerReady: true, modelRouting: calibratedPolicy,
          imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' },
          generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        })),
        propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
          if (request.role === 'planner') return replyTurn(request, { kind: 'image-edit', prompt: goal, sourceAssetId: 'source', maskAssetId: null, explanation: 'One image result' });
          critics.push(request);
          if (request.verification) return replyTurn(request, {
            kind: 'verification', checks: boundedVerification.generalImageVerificationRubric(request).map(({ id }) => ({
              id, result: 'pass', observation: 'Verified.', defect: null, alternateOperation: null,
            })),
          });
          return replyTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Checked', issues: [] });
        }),
        experiment: vi.fn(),
        imageEdit: vi.fn(async () => ({ pixels: blob(calls++), summary: 'External image-edit candidate received.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const })),
        cancel: vi.fn(async () => undefined),
      };
      const controller = withSimulatedWholePhotoClick(createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
        now: () => 1_000, createTaskId: () => 'task-cal', boundedVerifier: true,
      }));
      await controller.start({ goal, assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
      const snap = controller.getSnapshot();
      controller.dispose();
      return { critics, snap };
    };
    const composite = await runGoal('Ground the locker base with a subtle contact shadow on the concrete.');
    expect(composite.critics.map(turn => turn.verification?.scope)).toEqual([undefined]);
    expect(composite.snap.modelCalls).toBe(2);

    const glass = await runGoal('Make what you see through the locker glass look real. Keep the people and room unchanged.');
    expect(glass.critics.map(turn => turn.verification?.scope)).toEqual(['all', undefined]);
    expect(glass.snap.modelCalls).toBe(3);
  });
  it("attaches change-atlas pairs and forwards the collateral facts only with 'atlas+rim'", async () => {
    const f = await run(`External image-edit candidate received. ${STRONG} ${EVIDENCE}`, { criticCoverage: 'atlas+rim' });
    const first = f.critics[0]!;
    expect(first.routing).toEqual({ route: 'expert-critic', reason: 'generative-review' });
    expect(first.feedback).toContain(STRONG); expect(first.feedback).toContain(EVIDENCE);
    expect(first.feedback).toMatch(/Change atlas \(1 changed region outside the other attached views\): the attached native source\|candidate pairs at x \d+-\d+, y \d+-\d+ show the strongest; give one finding per atlas pair/);
    // The atlas pair holds the changed blob at x 10-16, y 60-66, as a matched source and candidate crop.
    const pair = crops(first).filter(([, x, y, width, height]) => (x as number) <= 10 && (y as number) <= 60 && (x as number) + (width as number) >= 16 && (y as number) + (height as number) >= 66);
    expect(pair.map(([role]) => role).sort()).toEqual(['candidate', 'source']);
    f.controller.dispose();
  });
  it('withholds the first accept once while a strong box has no finding, stops after one paid draft, and honours the next accept after an explicit retry', async () => {
    const f = await run(`External image-edit candidate received. ${STRONG}`, { criticCoverage: 'atlas+rim' });
    expect(f.critics).toHaveLength(1); expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    const snapshot = f.controller.getSnapshot();
    expect(snapshot.candidates.map(candidate => candidate.review)).toEqual(['revise']);
    expect(snapshot).toMatchObject({ phase: 'partial', selectedCandidateId: 'candidate-1' });
    expect(snapshot.journal.some(entry => entry.summary === 'Accept withheld once: 1 flagged collateral box had no review finding.')).toBe(true);
    expect(snapshot.unmet.some(item => item.includes('Host collateral check: the review gave no finding at the flagged x 10-16, y 60-66.'))).toBe(true);
    f.controller.dispose();
  });
  it('records the withheld box as an open minor finding, so the revised candidate stays deliverable as a minor-only result', async () => {
    const f = await run(`External image-edit candidate received. ${STRONG}`, { criticCoverage: 'atlas+rim' }, { quality: true });
    const snapshot = f.controller.getSnapshot(), first = snapshot.candidates[0]!;
    expect(snapshot.candidates.map(candidate => candidate.review)).toEqual(['revise']);
    expect(first.qualityEvidence?.findings).toEqual([expect.objectContaining({ severity: 'minor', disposition: 'uncertain', bbox: { x: 10 / SIZE, y: 60 / SIZE, width: 6 / SIZE, height: 6 / SIZE } })]);
    expect(validateGeneralImageQualityEvidence(first.qualityEvidence!, first.qualityReviewContext!, snapshot.requirements)).toBe(true);
    expect(generalImageMinorFindingDelivery([first], snapshot.intentRevision)?.id).toBe('candidate-1');
    f.controller.dispose();
  });
  it('keeps the accept, with the box as an open minor finding, when no repair cycle fits before the deadline', async () => {
    // Outside the 250 s delivery reserve, but a further 240 s cycle no longer fits.
    const f = await run(`External image-edit candidate received. ${STRONG}`, { criticCoverage: 'atlas+rim' }, { quality: true, criticAt: 1_000 + GENERAL_IMAGE_LIMITS.taskTimeoutMs - 300_000 });
    expect(f.critics).toHaveLength(1); expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    const snapshot = f.controller.getSnapshot();
    expect(snapshot).toMatchObject({ phase: 'ready', terminalReason: 'accepted', incumbentCandidateId: 'candidate-1' });
    expect(snapshot.candidates[0]!.qualityEvidence?.findings).toEqual([expect.objectContaining({ severity: 'minor', disposition: 'uncertain' })]);
    expect(snapshot.journal.some(entry => entry.summary === 'Accept kept: 1 flagged collateral box had no review finding, and no repair cycle is left.')).toBe(true);
    expect(snapshot.journal.some(entry => entry.summary.startsWith('Accept withheld once'))).toBe(false);
    f.controller.dispose();
  });
  it('falls back to the coverage-off crops when the coverage pixels cannot be read', async () => {
    const summary = `External image-edit candidate received. ${STRONG}`;
    atlas.unreadable = true;
    try {
      const on = await run(summary, { criticCoverage: 'atlas+rim' }), off = await run(summary, { criticCoverage: 'off' });
      expect(crops(on.critics[0]!).length).toBe(0);
      expect(JSON.stringify(on.critics[0])).toBe(JSON.stringify(off.critics[0]));
      on.controller.dispose(); off.controller.dispose();
    } finally { atlas.unreadable = false; }
  });
  it('never withholds an accept for evidence-tier boxes', async () => {
    const f = await run(`External image-edit candidate received. ${EVIDENCE}`, { criticCoverage: 'atlas+rim' });
    expect(f.critics).toHaveLength(1); expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', terminalReason: 'accepted', incumbentCandidateId: 'candidate-1' });
    f.controller.dispose();
  });
  it("leaves the critic request byte-identical to today's with 'off' or no option", async () => {
    const summary = `External image-edit candidate received. ${STRONG}`;
    const off = await run(summary, { criticCoverage: 'off' }), absent = await run(summary);
    expect(off.critics).toHaveLength(1); expect(JSON.stringify(off.critics)).toBe(JSON.stringify(absent.critics));
    expect(off.critics[0]!.feedback).not.toContain('Host collateral'); expect(off.critics[0]!.feedback).not.toContain('Change atlas');
    expect(JSON.stringify(off.critics[0])).toMatchSnapshot();
    off.controller.dispose(); absent.controller.dispose();
  });
});
