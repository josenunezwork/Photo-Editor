import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageModelRequest, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, type GeneralImageQualityFinding } from '@/lib/automation/generalImage/qualityEvidenceTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));
import { GENERAL_IMAGE_DEADLINE_RESERVE_MS, generalImageMinorFindingDelivery } from './generalImageDeadlineReserve';
import { GENERAL_IMAGE_BEST_EFFORT_COPY } from './generalImageBestEffortDelivery';
const source: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...encodeGeneralImagePixels(2, 1, new Uint8Array([10,20,30,255,40,50,60,255]))! };
const result = encodeGeneralImagePixels(2, 1, new Uint8Array([20,20,30,255,40,50,60,255]))!;
const look = (x: number): GeneralImageProposal => ({ kind: 'inspect', views: [{ assetId: 'source', rect: { x, y: 0, width: 1, height: 1 } }] });
const critique = (verdict: 'accept' | 'revise'): GeneralImageProposal => ({ kind: 'critique', verdict, summary: verdict === 'accept' ? 'Checked' : 'Seam remains', issues: verdict === 'accept' ? [] : ['Seam remains'] });
type Script = Readonly<{ quality?: boolean;  planner: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal; critic: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal; onEdit?: () => void }>;
async function run(script: Script, clock = { at: 0 }) {
  const planners: GeneralImageModelRequest[] = [], critics: GeneralImageModelRequest[] = []; let edits = 0;
  const worker: GeneralImageWorkerPort = {
    status: vi.fn(async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready' as const, provider: 'openai', model: 'planner', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: { provider: 'image', model: 'generation', maxCostMicrosPerCall: 10, executionRevision: 'fixed' }, generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true }, ...(script.quality ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true } } : {}) })),
    propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
      if (request.role === 'planner') { planners.push(request); return generalImageTestTurn(request, script.planner(request, planners.length)); }
      critics.push(request); return generalImageTestTurn(request, script.critic(request, critics.length));
    }),
    experiment: vi.fn(async () => { script.onEdit?.(); edits += 1; return { kind: 'candidate' as const, pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([20 + edits,20,30,255,40,50,60,255]))!, report: { summary: 'Edited', measurements: {} } }; }),
    imageEdit: vi.fn(async () => { script.onEdit?.(); edits += 1; return { pixels: encodeGeneralImagePixels(2, 1, new Uint8Array([20 + edits,20,30,255,40,50,60,255]))!, summary: 'Edited', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const }; }), cancel: vi.fn(async () => undefined),
  };
  // Downscaled whole-image previews leave every native crop as new detail; quality review binds only real previews.
  const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, { now: () => clock.at, ...(script.quality ? {} : { createPreview: async (_pixels, assetId, role) => ({ assetId, role, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }) }) });
  await controller.start({ goal: 'Improve appearance', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 100, maxModelCostMicros: 10_000_000 });
  return { worker, controller, planners, critics };
}
const edit: GeneralImageProposal = { kind: 'experiment', program: 'def edit(images, context): return images', explanation: 'One local result' };
describe('bounded close-ups per review and per post-critique planner turn', () => {
  it('stops advertising critic close-ups after two in one review, then takes the verdict', async () => {
    const f = await run({ planner: () => edit, critic: (request, index) => request.remainingInspections > 0 ? look(index - 1) : critique('accept') });
    expect(f.critics.map(request => request.remainingInspections > 0)).toEqual([true, true, false]);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', inspections: 2 }); f.controller.dispose();
  });
  it('gives the planner turn after a critique at most two close-ups before it must act', async () => {
    let looks = 0;
    const f = await run({ planner: (request, index) => index > 1 && request.remainingInspections > 0 && looks < 4 ? look(looks++ % 2) : edit, critic: (_request, index) => critique(index === 1 ? 'revise' : 'accept') });
    expect(f.planners[0]!.remainingInspections).toBeGreaterThan(GENERAL_IMAGE_LIMITS.maxInspections - 2);
    expect(f.planners.slice(1).map(request => request.remainingInspections)).toEqual([2, 1, 0]);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', inspections: 2 }); f.controller.dispose();
  });
});
describe('prior critique findings as automatic evidence', () => {
  it('attaches the prior finding as source/candidate crops to the next critic while keeping the repair planner overview-first', async () => {
    const f = await run({ quality: true, planner: () => edit, critic: (request, index) => {
      if (index > 1) return { ...critique('accept'), qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] } };
      const views = request.qualityEvidence!.views.filter(view => view.kind === 'individual-full').map(view => view.viewId);
      return { ...critique('revise'), qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [{ requirementId: 'req-1', viewIds: views.slice(0, 2), bbox: { x: 0, y: 0, width: 0.5, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean edge.', candidateObservation: 'Jagged edge.', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'local-compositing' }] } };
    } });
    const crops = (request: GeneralImageModelRequest) => request.previews.filter(preview => preview.crop).map(preview => [preview.role, preview.crop!.x, preview.crop!.width]);
    expect(crops(f.planners[0]!)).toEqual([]); expect(crops(f.critics[0]!)).toEqual([]);
    expect(crops(f.planners[1]!)).toEqual([]);
    expect(crops(f.critics[1]!)).toEqual([['source', 0, 2], ['candidate', 0, 2]]);
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready', inspections: 0 }); f.controller.dispose();
  });
});
describe('deadline reserve', () => {
  it('finishes the current review without close-ups and starts no new candidate inside the reserve', async () => {
    const clock = { at: 0 };
    const f = await run({ planner: () => edit, critic: () => critique('revise'), onEdit: () => { clock.at = GENERAL_IMAGE_LIMITS.taskTimeoutMs - GENERAL_IMAGE_DEADLINE_RESERVE_MS + 1; } }, clock);
    expect(f.critics).toHaveLength(1); expect(f.critics[0]!.remainingInspections).toBe(0);
    expect(f.worker.experiment).toHaveBeenCalledOnce(); expect(f.planners).toHaveLength(1);
    // Best-effort delivery (default on): the revise verdict localized nothing, so no minor-only result exists, but the checked
    // candidate is still handed over inside the reserve under the 'deadline-none' reason.
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'deadline-none', summary: GENERAL_IMAGE_BEST_EFFORT_COPY.deadline, delivery: { basis: 'best-effort' } }); f.controller.dispose();
  });
  it('keeps planning outside the reserve', async () => {
    const f = await run({ planner: () => edit, critic: (_request, index) => critique(index === 1 ? 'revise' : 'accept') });
    expect(f.worker.experiment).toHaveBeenCalledTimes(2); expect(f.controller.getSnapshot()).toMatchObject({ phase: 'ready' }); f.controller.dispose();
  });
  const finding = (severity: GeneralImageQualityFinding['severity'], disposition: GeneralImageQualityFinding['disposition'] = 'defect'): GeneralImageQualityFinding => ({ requirementId: 'req-1', viewIds: ['a', 'b'], bbox: { x: 0.1, y: 0.1, width: 0.1, height: 0.1 }, category: 'contact', sourceObservation: 'seen', candidateObservation: 'seen', origin: 'introduced', disposition, severity, confidence: 'high', suggestedIntervention: 'local-compositing' });
  const candidate = (id: string, review: GeneralImageCandidate['review'], findings?: readonly GeneralImageQualityFinding[], extra: Partial<GeneralImageCandidate> = {}): GeneralImageCandidate => ({ id, pixels: result, summary: '', measurement: {} as GeneralImageCandidate['measurement'], hardChecks: 'passed', review, reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [], ...(findings ? { qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: 'd'.repeat(64), findings } } : {}), ...extra });
  it('delivers the latest revise result whose open findings are all minor, never a rejected, major or unlocalized one', () => {
    const minor = candidate('candidate-2', 'revise', [finding('minor'), finding('major', 'nonissue')]);
    expect(generalImageMinorFindingDelivery([candidate('candidate-1', 'revise', [finding('minor')]), minor, candidate('candidate-3', 'revise', [finding('minor'), finding('major', 'uncertain')])], 0)).toBe(minor);
    for (const other of [candidate('c', 'rejected', [finding('minor')]), candidate('c', 'revise'), candidate('c', 'revise', [finding('none', 'nonissue')]), candidate('c', 'revise', [finding('minor')], { hardChecks: 'failed' }), candidate('c', 'revise', [finding('minor')], { reviewRevision: 1 })]) expect(generalImageMinorFindingDelivery([other], 0)).toBeNull();
  });
});

describe('paid-draft uncertain recovery (T3 and T5 traces)', () => {
  // 600x2 (> 512 px) so real overview previews are genuinely downsampled and 100% native crops add real uncovered detail.
  const wideBytes = new Uint8Array(600 * 2 * 4);
  for (let i = 0; i < 600 * 2; i += 1) wideBytes.set([200, 190, 185, 255], i * 4);
  const wideSource: GeneralImageAsset = { id: 'source', name: 'mailbox.jpg', role: 'source', ...encodeGeneralImagePixels(600, 2, wideBytes)! };
  const wideResult = (delta: number) => {
    const out = new Uint8Array(wideBytes);
    for (let i = 0; i < 600 * 2; i += 1) out[i * 4] = Math.max(0, 200 - delta);
    return encodeGeneralImagePixels(600, 2, out)!;
  };
  const paidEdit: GeneralImageProposal = {
    kind: 'image-edit',
    sourceAssetId: 'source',
    maskAssetId: null,
    prompt: 'Remove the red promotional text. Keep the mailbox exactly as it is.',
    explanation: 'Bounded paid edit to remove red promotional overlay text.',
  };
  const refineLocal: GeneralImageProposal = {
    kind: 'experiment',
    program: 'def edit(images, context):\n    return refine_overlay_residue(images["previous-candidate"], images[context["sourceAssetId"]], images["source"][..., 0] > 0)',
    explanation: 'Refine remaining faint trace on device.',
  };
  const inspectBox = (x: number): GeneralImageProposal => ({ kind: 'inspect', views: [{ assetId: 'source', rect: { x, y: 0, width: 100, height: 2 } }] });

  async function runMailboxTrace(config: Readonly<{
    planner: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal;
    critic: (request: GeneralImageModelRequest, index: number) => GeneralImageProposal;
    batchEnabled?: boolean;
  }>) {
    const planners: GeneralImageModelRequest[] = [];
    const critics: GeneralImageModelRequest[] = [];
    let editIndex = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn(async () => ({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker-t3-t5',
        runtime: 'ready' as const,
        provider: 'openai',
        model: 'planner',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 10, executionRevision: 'gemini-v4' },
        generativeReview: { version: 'general-image-generative-review-v1' as const, executionRevision: 'direct-expert-generative-review-v1' as const, ready: true },
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      })),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          planners.push(request);
          return generalImageTestTurn(request, config.planner(request, planners.length));
        }
        critics.push(request);
        return generalImageTestTurn(request, config.critic(request, critics.length));
      }),
      experiment: vi.fn(async () => {
        editIndex += 1;
        return { kind: 'candidate' as const, pixels: wideResult(editIndex * 10), report: { summary: 'Refined overlay residue on device.', measurements: {} } };
      }),
      ...(config.batchEnabled ? { experimentBatch: vi.fn<NonNullable<GeneralImageWorkerPort['experimentBatch']>>() } : {}),
      imageEdit: vi.fn(async () => {
        editIndex += 1;
        return { pixels: wideResult(editIndex * 10), summary: 'Removed red promotional text.', measurements: {}, chargedMicros: 10, costStatus: 'reported' as const };
      }),
      cancel: vi.fn(async () => undefined),
    };
    const controller = createGeneralImageTaskController(worker, { capture: vi.fn(), publish: vi.fn() }, {
      now: () => 0,
      createTaskId: () => 'task-mailbox-uncertain',
    });
    await controller.start({
      goal: config.batchEnabled ? 'Make it look natural after cleaning up the promotional text.' : 'Remove the red promotional text. Keep the mailbox exactly as it is.',
      assets: config.batchEnabled ? [wideSource, { ...wideSource, id: 'mask', name: 'Editable area', role: 'mask' }] : [wideSource],
      binding: { documentId: 'doc-mb', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 100,
      maxModelCostMicros: 10_000_000,
    });
    return { worker, controller, planners, critics };
  }

  it('T3 trace: grants ONE extra inspection turn limited to the uncovered strip when uncertain cites missing coverage, then accepts cleanly', async () => {
    const f = await runMailboxTrace({
      planner: () => paidEdit,
      critic: (request, index) => {
        if (index === 1) return inspectBox(0);
        if (index === 2) return inspectBox(100);
        if (index === 3) {
          // Critic exhausted its 2 normal inspections and cited an uninspected left side panel.
          return {
            kind: 'critique',
            verdict: 'uncertain',
            uncertainReason: 'insufficient-evidence',
            summary: 'Source comparison does not establish a consistent visual outcome.',
            issues: ['The gray left side panel at x=312, y=224 through x=400, y=593 lacks full paired 2× coverage. No inspections remain in this review.'],
            qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
          };
        }
        if (index === 4) {
          // Extra turn granted (remainingInspections === 1): inspect the uncovered strip x=200.
          return inspectBox(200);
        }
        return {
          kind: 'critique',
          verdict: 'accept',
          summary: 'All red promotional text is cleanly removed and every mailbox panel is intact.',
          issues: [],
          metRequirementIds: ['req-1'],
          unmetRequirementIds: [],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        };
      },
    });
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(f.worker.experiment).not.toHaveBeenCalled();
    expect(f.critics.map(c => c.remainingInspections)).toEqual([2, 1, 0, 1, 0]);
    expect(f.critics[3]!.feedback).toContain('Extra inspection granted (1 turn only, uncovered area only)');
    expect(view).toMatchObject({ phase: 'ready', terminalReason: 'accepted', selectedCandidateId: 'candidate-1', inspections: 3 });
  });

  it('T3 guard: never delivers ready without required 100% coverage and rejects already-covered crops on the extra turn', async () => {
    const f = await runMailboxTrace({
      planner: () => paidEdit,
      critic: (request, index) => {
        if (index === 1) return inspectBox(0);
        if (index === 2) return inspectBox(100);
        if (index === 3) {
          return {
            kind: 'critique',
            verdict: 'uncertain',
            uncertainReason: 'insufficient-evidence',
            summary: 'You removed the visible red text, but the close-ups left the finish on the mailbox’s left side unverified.',
            issues: ['The cleaned left side panel at x=264, y=512, width=66, height=274 lacks a matched 2× crop to verify its finish.'],
            qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
          };
        }
        if (index === 4) {
          // Attempting to re-inspect an already-covered area (x=0) on the extra turn is refused as redundant -> forced final verdict.
          return inspectBox(0);
        }
        return {
          kind: 'critique',
          verdict: 'uncertain',
          uncertainReason: 'insufficient-evidence',
          summary: 'Overlay-text acceptance requires a 2× zoomed crop covering each cleaned flat panel.',
          issues: ['The cleaned left side panel still lacks 2× coverage.'],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        };
      },
    });
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    expect(f.critics.map(c => c.remainingInspections)).toEqual([2, 1, 0, 1, 0]);
    expect(view.phase).toBe('partial');
    expect(view.terminalReason).toBe('uncertain-stopped');
    expect(view.phase).not.toBe('ready');
    expect(view.inspections).toBe(2);
  });

  it.each([{ batchEnabled: false }, { batchEnabled: true }])('keeps paid-draft uncertain recovery to one on-device repair (batch enabled: $batchEnabled)', async ({ batchEnabled }) => {
    const f = await runMailboxTrace({
      batchEnabled,
      planner: (_request, index) => index === 1 ? { ...paidEdit, maskAssetId: batchEnabled ? 'mask' : null } : refineLocal,
      critic: (request, index) => {
        if (index === 1) return inspectBox(0);
        if (index === 2) return inspectBox(100);
        if (index === 3) {
          // Paid draft uncertain citing a faint gray patch/residue (not missing inspection coverage) -> triggers 1 on-device repair turn.
          return {
            kind: 'critique',
            verdict: 'uncertain',
            uncertainReason: 'ambiguous-result',
            summary: 'Faint gray ghosting may remain on the left side panel.',
            issues: ['A faint gray patch is visible on the side panel just left of the front trim.'],
            qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
          };
        }
        if (index === 4) {
          // Expert escalation for ambiguous-result still returns uncertain citing faint gray patch.
          return {
            kind: 'critique',
            verdict: 'uncertain',
            uncertainReason: 'ambiguous-result',
            summary: 'Faint gray ghosting may remain on the left side panel.',
            issues: ['A faint gray patch is visible on the side panel just left of the front trim.'],
            qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
          };
        }
        return {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Refined the faint side-panel residue cleanly on device.',
          issues: [],
          metRequirementIds: ['req-1'],
          unmetRequirementIds: [],
          qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: request.qualityEvidence!.viewSetDigest, findings: [] },
        };
      },
    });
    const view = f.controller.getSnapshot();
    f.controller.dispose();

    // Paid image service was called ONLY once; the recovery turn forced imageServicesAllowed=false and ran refine_overlay_residue on device.
    expect(f.worker.imageEdit).toHaveBeenCalledTimes(1);
    expect(f.worker.experiment).toHaveBeenCalledTimes(1);
    expect(f.planners).toHaveLength(2);
    if (batchEnabled) expect(f.planners[0]!.multiPlan?.trigger).toBe('hard-intent');
    expect(f.planners[1]!.multiPlan).toBeUndefined();
    expect(f.planners[1]!.imageServicesAllowed).toBe(false);
    expect(f.planners[1]!.feedback).toContain(batchEnabled ? 'one bounded on-device repair' : 'refine_overlay_residue');
    expect(view).toMatchObject({ phase: 'ready', terminalReason: 'accepted', selectedCandidateId: 'candidate-2' });
  });
});
