import type { createGeneralImagePreview } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn, generalImageTestImplementation } from '@/test/generalImageModelFixture';
import { describe, expect, it, vi } from 'vitest';
import { createGeneralImagePreviewCrop } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest, parseGeneralImageProposalForRole } from '@/lib/automation/generalImage/protocol';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImagePixels,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { withSimulatedWholePhotoClick } from '@/test/generalImageWholePhotoTestHelper';
import { createGeneralImageTaskController as createRawGeneralImageTaskController } from './generalImageTaskController';
const createGeneralImageTaskController: typeof createRawGeneralImageTaskController = (...args) => withSimulatedWholePhotoClick(createRawGeneralImageTaskController(...args));

const { cropGate } = vi.hoisted(() => ({ cropGate: { next: null as (() => Promise<unknown> | null) | null } }));
vi.mock('@/lib/automation/generalImage/pixels', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/automation/generalImage/pixels')>();
  return {
    ...original,
    createGeneralImagePreviewCrop: vi.fn(async (...args: Parameters<typeof original.createGeneralImagePreviewCrop>) => {
      const pending = cropGate.next?.();
      if (pending) return (await pending) as Awaited<ReturnType<typeof original.createGeneralImagePreviewCrop>>;
      return original.createGeneralImagePreviewCrop(...args);
    }),
  };
});

function pixels(bytes: readonly number[], width = 1, height = 1): GeneralImagePixels {
  return { width, height, rgbaBase64: btoa(String.fromCharCode(...bytes)) };
}

function asset(id: string, role: GeneralImageAsset['role'], bytes = [10, 20, 30, 255]): GeneralImageAsset {
  return { id, name: `${id}.png`, role, ...pixels(bytes) };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(next => { resolve = next; });
  return { promise, resolve };
}

function fixture(options: {
  now?: () => number;
  createPreview?: typeof createGeneralImagePreview;
} = {}) {
  const source = asset('source', 'source');
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null }),
    propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn().mockResolvedValue({ binding: { documentId: 'doc-1', revision: 2, generation: 3 }, asset: source, sourceKey: null }),
    publish: vi.fn().mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sourceKey: null }),
  };
  let sequence = 0;
  const controller = createGeneralImageTaskController(worker, canvas, {
    now: options.now,
    createTaskId: () => `task-${++sequence}`,
    createPreview: options.createPreview ?? (async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' })),
  });
  return { controller, worker, canvas, source };
}

function input(source: GeneralImageAsset, options: { sharePreviews?: boolean; maxImageCostMicros?: number } = {}) {
  return {
    goal: 'Improve this photo while preserving the requested details.', assets: [source],
    binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sourceKey: null,
    sharePreviews: options.sharePreviews ?? true, maxImageCostMicros: options.maxImageCostMicros ?? 0, maxModelCostMicros: 5_000_000,
  } as const;
}

function experiment(program: string, requirementIds?: readonly string[]): GeneralImageProposal {
  return { kind: 'experiment', program, explanation: `Run ${program}.`, requirementIds };
}

function critique(verdict: 'accept' | 'revise' | 'reject', summary: string, issues: readonly string[] = [], metRequirementIds?: readonly string[]): GeneralImageProposal {
  return { kind: 'critique', verdict, summary, issues, metRequirementIds, unmetRequirementIds: verdict === 'accept' ? [] : ['req-1'] };
}

describe('general image repair continuity boundaries', () => {
  it('inspects an admitted region after its thumbnail ages out while reusing the native candidate view', async () => {
    const { controller, worker, source } = fixture();
    const base = { taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89', width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: '/w==' };
    const regions = Array.from({ length: 4 }, (_, index) => ({ ...base, id: `region-${index + 1}`, version: index + 1 }));
    const derived = { ...base, id: 'derived', version: 5, provenance: 'derived' as const, modelId: 'derived' as const, checkpointSha256: null, score: null, scoreKind: null, parentIds: ['region-1'] };
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] });
    worker.region = vi.fn().mockResolvedValueOnce({ regions, outcome: { kind: 'alternatives', matchedCount: 4, returnedCount: 4, hasMore: false } }).mockResolvedValueOnce({ regions: [derived], outcome: { kind: 'derived', matchedCount: 1, returnedCount: 1, hasMore: false } });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find subjects.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'region', operation: { kind: 'derive', operation: 'invert', regionIds: ['region-1'] }, explanation: 'Derive.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('candidate')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'Repair.', ['Refine edge.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'region-1', rect: { x: 0, y: 0, width: 1, height: 1 } }, { assetId: 'previous-candidate', rect: { x: 0, y: 0, width: 1, height: 1 } }] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });
    const crop = vi.mocked(createGeneralImagePreviewCrop);
    crop.mockClear();
    cropGate.next = async () => ({ assetId: 'crop', role: 'region', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' });
    try {
      await controller.start(input(source));
      expect(controller.getSnapshot().regionPreviews?.map(preview => preview.assetId)).toEqual(['derived']);
      expect(controller.getSnapshot().regions).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'region-1', overlayPreviewId: 'region-1' })]));
      expect(controller.getSnapshot().inspections).toBe(1);
      expect(crop.mock.calls.at(-1)?.slice(1)).toEqual(['region-1', 'region', { x: 0, y: 0, width: 1, height: 1 }]);
      const finalRequest = vi.mocked(worker.propose).mock.calls.at(-1)![0];
      expect(finalRequest.previews).toEqual(expect.arrayContaining([expect.objectContaining({ assetId: 'previous-candidate', role: 'candidate' })]));
    } finally { cropGate.next = null; }
  });

  it.each([true, false])('refuses an unregistered region inspection with sharing %s', async sharePreviews => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'unknown-region', rect: { x: 0, y: 0, width: 1, height: 1 } }] }));
    const crop = vi.mocked(createGeneralImagePreviewCrop);
    crop.mockClear();
    await controller.start(input(source, { sharePreviews }));
    expect(crop).not.toHaveBeenCalled();
    expect(controller.getSnapshot().inspections).toBe(0);
  });

  it('retains one critic issue through two inspections, an observation, and a refusal within fixed budgets', async () => {
    const { controller, worker, source } = fixture({ createPreview: async (_image, assetId, role) => ({ assetId, role, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }) });
    const wideSource = { ...source, ...pixels(Array.from({ length: 32 }, () => [10, 20, 30, 255]).flat(), 32, 1) };
    const issue = 'ISSUE_SENTINEL: preserve the fine grain exactly';
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('candidate-method')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'The candidate needs repair.', [issue])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'previous-candidate', rect: { x: 1, y: 0, width: 1, height: 1 } }] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'previous-candidate', rect: { x: 3, y: 0, width: 1, height: 1 } }] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('observation-method')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('refused-method')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No more bounded work.', unmet: ['repair'] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels(Array.from({ length: 32 }, () => [20, 20, 30, 255]).flat(), 32, 1), report: { summary: 'Candidate.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'observation', report: { summary: 'Measured locally.', measurements: { count: 4 } } })
      .mockResolvedValueOnce({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'NameError', programLine: 4 } });

    const before = Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs;
    await controller.start(input(wideSource));
    const planners = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner');
    const retained = planners.filter(request => request.feedback.includes(issue));
    expect(retained.length).toBeGreaterThanOrEqual(2);
    expect(retained.every(request => request.feedback.match(new RegExp(issue, 'g'))?.length === 1)).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: 7, experiments: 3, inspections: 2 });
    expect(controller.getSnapshot().deadlineAt).toBeGreaterThanOrEqual(before - 25);
    expect(controller.getSnapshot().unmet.filter(entry => entry.includes(issue))).toHaveLength(0);
    expect(controller.getSnapshot().journal.filter(entry => entry.summary.includes(issue))).toHaveLength(0);
  });

  it('replaces an old critic issue when a newer critique supplies the repair context', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('first')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'First review.', ['OLD_ISSUE_SENTINEL'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('second')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'Second review.', ['NEW_ISSUE_SENTINEL'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Needs another pass.', unmet: ['repair'] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'First.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 50, 60, 255]), report: { summary: 'Second.', measurements: {} } });

    await controller.start(input(source));
    const planners = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner');
    const latest = planners.at(-1)!;
    expect(latest.feedback).toContain('NEW_ISSUE_SENTINEL');
    expect(latest.feedback).not.toContain('OLD_ISSUE_SENTINEL');
  });

  it.each(['revise', 'reject'] as const)('reports the latest %s review for a noncurrent last candidate', async verdict => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('revised-only')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique(verdict, 'The only candidate needs another pass.', ['NONCURRENT_REFERENCE_SENTINEL'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Keep the revised candidate for review.', unmet: ['repair'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });

    await controller.start(input(source));
    const planner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(planner.role).toBe('planner');
    expect(planner.feedback).toContain('NONCURRENT_REFERENCE_SENTINEL');
    expect(planner.feedback).toContain(`noncurrent (candidate-1; ${verdict === 'reject' ? 'rejected' : verdict})`);
    expect(planner.feedback).not.toContain('accepted working result (candidate-1)');
  });

  it('keeps accepted A bytes as the working reference after revised B while identifying B code separately', async () => {
    const { controller, worker, source } = fixture();
    const a = pixels([40, 10, 20, 255]);
    const b = pixels([50, 10, 20, 255]);
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Make the color warmer.', 'Preserve the texture.'], summary: 'Split the repair into two requirements.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('code-A', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'A is the accepted working result.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('code-B', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'B needs repair.', ['B_ISSUE'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('code-C', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Hold A while C is assessed.', unmet: ['req-2'] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: a, report: { summary: 'A.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: b, report: { summary: 'B.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'observation', report: { summary: 'C measurement.', measurements: {} } });

    controller.setPace('until-complete');
    await controller.start(input(source));
    const cPayload = vi.mocked(worker.experiment).mock.calls[2]![0];
    expect(cPayload.program).toBe('code-C');
    expect(cPayload.assets.find(asset => asset.id === 'previous-candidate')?.rgbaBase64).toBe(a.rgbaBase64);
    const planner = vi.mocked(worker.propose).mock.calls.find(([request]) => request.role === 'planner' && request.feedback.includes('B_ISSUE'))?.[0];
    expect(planner).toMatchObject({ previousProgram: 'code-B' });
    expect(planner?.feedback).toContain('accepted working result');
    expect(planner?.feedback).toContain('Method differs from previousProgram.');
  });

  it('does not give an image-service reference a generated method correspondence', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true }, imageService: { executionRevision: 'fixture-image-v1', provider: 'image', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Warm the color.', 'Repair the logo.', 'Preserve the texture.'], summary: 'Split the service repair from the texture check.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('local-code', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Local work is accepted.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2', 'req-3'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Repair the logo.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the image service.', requirementIds: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'The service result is accepted.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: ['req-3'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Texture remains.', unmet: ['req-3'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 30, 20, 255]), report: { summary: 'Local.', measurements: {} } });
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ pixels: pixels([45, 30, 20, 255]), summary: 'Service result.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });

    controller.setPace('until-complete');
    await controller.start(input(source, { maxImageCostMicros: 10 }));
    await controller.proceed();
    const planner = vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'planner' && request.feedback.includes('accepted working result')).at(-1)?.[0];
    expect(planner?.feedback).toContain('accepted working result');
    expect(planner?.feedback).not.toContain('Method matches previousProgram.');
    expect(planner?.previousProgram).toBe('local-code');
  });

  it('keeps critic and execution payloads independent from repair history', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('private-code-A')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'Repair needed.', ['PRIVATE_CRITIC_ISSUE'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('private-code-B')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'A.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([45, 20, 30, 255]), report: { summary: 'B.', measurements: {} } });

    await controller.start(input(source));
    const criticPayloads = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'critic');
    expect(criticPayloads.every(request => !JSON.stringify(request).includes('PRIVATE_CRITIC_ISSUE'))).toBe(true);
    expect(criticPayloads.every(request => request.previousProgram === null)).toBe(true);
    const executionPayload = vi.mocked(worker.experiment).mock.calls[1]![0];
    expect(JSON.stringify(executionPayload)).not.toContain('PRIVATE_CRITIC_ISSUE');
    expect(JSON.stringify(executionPayload)).not.toContain('attempts');
  });

  it('retains the same-intent repair brief when Proceed resumes an accepted incumbent', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Warm the color.', 'Preserve the background.'], summary: 'Split the retained work from the remaining requirement.' }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('accepted-code', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'ACCEPTED_BRIEF_SENTINEL', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Pause before the remaining requirement.', unmet: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Still open.', unmet: ['req-2'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 20, 30, 255]), report: { summary: 'Accepted.', measurements: {} } });

    controller.setPace('until-complete');
    await controller.start(input(source));
    const before = controller.getSnapshot();
    expect(before.phase).toBe('partial');
    await controller.proceed();
    const nextPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(nextPlanner.role).toBe('planner');
    expect(nextPlanner.feedback).toContain('ACCEPTED_BRIEF_SENTINEL');
    expect(controller.getSnapshot().deadlineAt).toBe(before.deadlineAt);
    expect(controller.getSnapshot().modelCalls).toBe(before.modelCalls + 1);
  });

  it('drops stale planner preview context when steering arrives before dispatch', async () => {
    const sourcePreview = deferred<Awaited<ReturnType<typeof createGeneralImagePreview>>>();
    const createPreview = vi.fn<typeof createGeneralImagePreview>(async (image, assetId, role) => role === 'source' ? sourcePreview.promise : { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' });
    const { controller, worker, source } = fixture({
      createPreview,
    });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Direction received.', unmet: [] }));

    const started = controller.start(input(source));
    await vi.waitFor(() => expect(createPreview).toHaveBeenCalledWith(expect.anything(), 'source', 'source'));
    expect(controller.steer('Preserve the background exactly.')).toBe('queued');
    sourcePreview.resolve({ assetId: 'source', role: 'source', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' });
    await started;
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(vi.mocked(worker.propose).mock.calls[0]![0].userDirections).toEqual(['Preserve the background exactly.']);
    expect(vi.mocked(worker.propose).mock.calls[0]![0].feedback).not.toContain('stale');
  });

  it('keeps result-derived report and reference data private when sharing is off while retaining allowed context', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('private-code')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('pending-code')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The correction is recorded.', unmet: [] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'refused', diagnostic: { stage: 'compile', code: 'syntax-error', exceptionClass: 'SyntaxError', programLine: 2 } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 20, 30, 255]), report: { summary: 'OFF_RESULT_REPORT_SENTINEL', measurements: { privateCheck: 86420 } } });

    await controller.start(input(source, { sharePreviews: false }));
    await controller.correct('DIRECT_INTENT_SENTINEL');
    const nextPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(nextPlanner).toMatchObject({ role: 'planner', previousProgram: 'pending-code', shareEvidence: false, previews: [], userDirections: ['DIRECT_INTENT_SENTINEL'] });
    expect(nextPlanner.observations).toEqual(expect.arrayContaining([expect.objectContaining({ diagnostic: expect.objectContaining({ code: 'syntax-error', programLine: 2 }) })]));
    expect(JSON.stringify(nextPlanner)).not.toContain('OFF_RESULT_REPORT_SENTINEL');
    expect(JSON.stringify(nextPlanner)).not.toContain('86420');
    expect(nextPlanner.feedback).not.toContain('accepted working result');
    expect(nextPlanner.feedback).not.toContain('privateCheck');
  });

  it('does not expose a same-intent hard-check result brief when sharing is off', async () => {
    const { controller, worker, source } = fixture();
    const mask = asset('mask', 'mask', [0, 0, 0, 0]);
    const task = { ...input(source, { sharePreviews: false }), assets: [source, mask] };
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('outside-mask-code')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('follow-up-observation')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The private check is complete.', unmet: [] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'PRIVATE_RESULT_REPORT_SENTINEL', measurements: { privateChanged: 86420 } } })
      .mockResolvedValueOnce({ kind: 'observation', report: { summary: 'PRIVATE_OBSERVATION_SENTINEL', measurements: { privateObservation: 97531 } } });

    await controller.start(task);
    const planners = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner');
    expect(planners).toHaveLength(3);
    expect(planners.every(request => request.shareEvidence === false && request.previews.length === 0)).toBe(true);
    expect(planners.every(request => !JSON.stringify(request).includes('PRIVATE_RESULT_REPORT_SENTINEL'))).toBe(true);
    expect(planners.every(request => !JSON.stringify(request).includes('86420'))).toBe(true);
    expect(planners.every(request => !JSON.stringify(request).includes('PRIVATE_OBSERVATION_SENTINEL'))).toBe(true);
    expect(planners.every(request => !JSON.stringify(request).includes('97531'))).toBe(true);
    expect(planners.every(request => !request.feedback.includes('The result changed protected pixels outside the submitted mask.'))).toBe(true);
    expect(planners[1]?.previousProgram).toBe('outside-mask-code');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', experiments: 2, activeRequirementIds: [] });
    expect(controller.getSnapshot().candidates[0]).toMatchObject({ hardChecks: 'failed', review: 'rejected' });
    expect(controller.getSnapshot().attempts[0]?.verdict).toBe('rejected');
  });

  it('does not retain a stale observation when its result arrives after a new direction', async () => {
    const { controller, worker, source } = fixture();
    const observation = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('old-program')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The new direction is recorded.', unmet: [] }));
    vi.mocked(worker.experiment).mockImplementationOnce(() => observation.promise);

    const started = controller.start(input(source));
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.steer('NEW_DIRECTION_SENTINEL')).toBe('queued');
    observation.resolve({ kind: 'observation', report: { summary: 'STALE_OBSERVATION_SENTINEL', measurements: { staleMetric: 97531 } } });
    await started;

    const nextPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(nextPlanner).toMatchObject({ role: 'planner', userDirections: ['NEW_DIRECTION_SENTINEL'] });
    expect(JSON.stringify(nextPlanner)).not.toContain('STALE_OBSERVATION_SENTINEL');
    expect(JSON.stringify(nextPlanner)).not.toContain('97531');
  });

  it('retains the actual 4K critic issue in the next planner brief', async () => {
    const { controller, worker, source } = fixture();
    const summary = `CRITIC_RESULT_4K_SUMMARY_SENTINEL ${'s'.repeat(1_850)}`;
    const issueA = `CRITIC_RESULT_4K_ISSUE_A ${'a'.repeat(1_850)}`;
    const issueB = `${'b'.repeat(1_850)} CRITIC_RESULT_4K_END_SENTINEL`;
    const criticResult = critique('revise', summary, [issueA, issueB]);
    expect(parseGeneralImageProposalForRole(criticResult, 'critic')).not.toBeNull();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('long-repair-method')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, criticResult))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The bounded repair is recorded.', unmet: ['repair'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });

    await controller.start(input(source));

    const nextPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(nextPlanner.feedback).toContain('CRITIC_RESULT_4K_SUMMARY_SENTINEL');
    expect(nextPlanner.feedback).toContain('CRITIC_RESULT_4K_ISSUE_A');
    expect(nextPlanner.feedback).toContain('CRITIC_RESULT_4K_END_SENTINEL');
    expect(nextPlanner.feedback.length).toBeLessThanOrEqual(16_000);
  });

  it('keeps the critic tail parseable after long clarification, direction, and attempt context', async () => {
    const { controller, worker, source } = fixture();
    const question = `QUESTION_CONTEXT_SENTINEL ${'q'.repeat(3_960)}`;
    const answer = `ANSWER_CONTEXT_SENTINEL ${'a'.repeat(3_860)}`;
    const direction = `DIRECTION_CONTEXT_SENTINEL ${'d'.repeat(3_960)}`;
    const summary = `CRITIC_LONG_SUMMARY_SENTINEL ${'s'.repeat(1_820)}`;
    const issueA = `CRITIC_LONG_ISSUE_A ${'a'.repeat(1_820)}`;
    const issueB = `${'i'.repeat(1_820)} CRITIC_LONG_TAIL_SENTINEL`;
    const criticResult = critique('revise', summary, [issueA, issueB]);
    expect(parseGeneralImageProposalForRole(criticResult, 'critic')).not.toBeNull();
    const proposals: GeneralImageProposal[] = [
      { kind: 'question', question, options: ['Keep the texture.', 'Prioritize the subject.'] },
      ...Array.from({ length: 8 }, (_, index) => experiment(`bounded-method-${index + 1}`)),
      criticResult,
      { kind: 'finish', outcome: 'partial', summary: 'The bounded repair is recorded.', unmet: ['repair'] },
    ];
    vi.mocked(worker.propose).mockImplementation(generalImageTestImplementation(async () => proposals.shift()!));
    let experimentIndex = 0;
    vi.mocked(worker.experiment).mockImplementation(async (): Promise<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>> => {
      experimentIndex += 1;
      return experimentIndex < 8
        ? { kind: 'observation', report: { summary: `ATTEMPT_LEDGER_${experimentIndex}`, measurements: { sample: experimentIndex } } }
        : { kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } };
    });

    controller.setPace('each-candidate');
    await controller.start(input(source));
    expect(controller.getSnapshot().phase).toBe('needs-input');
    const answered = controller.answer(answer);
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic', experiments: 8 }));
    expect(controller.steer(direction)).toBe('queued');
    await controller.resume();
    await answered;

    const planner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(planner.role).toBe('planner');
    expect(planner.feedback.match(/experiment\/observation\/none attempted /g)?.length).toBe(7);
    expect(planner.feedback).toContain('QUESTION_CONTEXT_SENTINEL');
    expect(planner.feedback).toContain('CRITIC_LONG_TAIL_SENTINEL');
    const referenceIndex = planner.feedback.indexOf('“previous-candidate”');
    const briefIndex = planner.feedback.indexOf('CRITIC_LONG_SUMMARY_SENTINEL');
    const questionIndex = planner.feedback.indexOf('Previous clarification request:');
    expect(referenceIndex).toBeGreaterThanOrEqual(0);
    expect(briefIndex).toBeGreaterThan(referenceIndex);
    expect(questionIndex).toBeGreaterThan(briefIndex);
    expect(planner.feedback.length).toBeLessThanOrEqual(16_000);
    expect(parseGeneralImageModelRequest(planner)).not.toBeNull();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', experiments: 8, modelCalls: 11, inspections: 0, activeRequirementIds: [] });
    expect(controller.getSnapshot().modelCalls).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxModelCalls);
  });

  it('drops a deferred stale critic crop after steering and clears active requirements', async () => {
    const pendingCrop = deferred<unknown>();
    const cropStarted = deferred<void>();
    let requested = false;
    cropGate.next = () => {
      if (!requested) return null;
      cropStarted.resolve();
      return pendingCrop.promise;
    };
    try {
      const { controller, worker, source } = fixture({ createPreview: async (_image, assetId, role) => ({ assetId, role, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }) });
      const wideSource = { ...source, ...pixels(Array.from({ length: 4 }, () => [10, 20, 30, 255]).flat(), 4, 1) };
      vi.mocked(worker.propose)
        .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('crop-method')))
        .mockImplementationOnce(async request => { requested = true; return generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'candidate-1', rect: { x: 1, y: 0, width: 1, height: 1 } }] }); })
        .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The fresh direction is recorded.', unmet: [] }));
      vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels(Array.from({ length: 4 }, () => [20, 20, 30, 255]).flat(), 4, 1), report: { summary: 'Candidate.', measurements: {} } });

      controller.setPace('each-candidate');
      const started = controller.start(input(wideSource));
      await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
      await controller.resume();
      await cropStarted.promise;
      expect(controller.steer('FRESH_DIRECTION_AFTER_CROP')).toBe('queued');
      pendingCrop.resolve({ assetId: 'candidate-1', role: 'candidate', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==', crop: { x: 1, y: 0, width: 1, height: 1, sourceWidth: 4, sourceHeight: 1 } });
      await started;

      expect(worker.propose).toHaveBeenCalledTimes(3);
      const freshPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
      expect(freshPlanner).toMatchObject({ role: 'planner', userDirections: ['FRESH_DIRECTION_AFTER_CROP'] });
      expect(freshPlanner.previews.some(preview => preview.crop !== undefined)).toBe(false);
      expect(controller.getSnapshot().activeRequirementIds).toEqual([]);
    } finally {
      cropGate.next = null;
    }
  });

  it('replans after a withdrawn direction invalidates deferred critic preview preparation', async () => {
    const candidatePreview = deferred<{ assetId: string; role: 'candidate'; width: number; height: number; dataUrl: string }>();
    let candidatePreviewCalls = 0;
    const createPreview = vi.fn<typeof createGeneralImagePreview>(async (image, assetId, role) => {
      if (role === 'candidate' && candidatePreviewCalls++ === 0) return candidatePreview.promise;
      return { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' };
    });
    const { controller, worker, source } = fixture({ createPreview });
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('preview-method')))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The withdrawn direction is recorded.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });

    controller.setPace('each-candidate');
    const started = controller.start(input(source));
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
    await controller.resume();
    await vi.waitFor(() => expect(candidatePreviewCalls).toBe(1));
    expect(controller.steer('WITHDRAWN_DIRECTION_SENTINEL')).toBe('queued');
    controller.withdrawDirection();
    candidatePreview.resolve({ assetId: 'candidate-1', role: 'candidate', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' });
    await started;

    expect(worker.propose).toHaveBeenCalledTimes(2);
    const freshPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(freshPlanner).toMatchObject({ role: 'planner', userDirections: [] });
    expect(JSON.stringify(freshPlanner)).not.toContain('WITHDRAWN_DIRECTION_SENTINEL');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', activeRequirementIds: [] });
  });

  it('replans after a withdrawn direction invalidates deferred critic crop preparation', async () => {
    const pendingCrop = deferred<unknown>();
    const cropStarted = deferred<void>();
    let requested = false;
    cropGate.next = () => {
      if (!requested) return null;
      cropStarted.resolve();
      return pendingCrop.promise;
    };
    try {
      const { controller, worker, source } = fixture({ createPreview: async (_image, assetId, role) => ({ assetId, role, width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }) });
      const wideSource = { ...source, ...pixels(Array.from({ length: 4 }, () => [10, 20, 30, 255]).flat(), 4, 1) };
      vi.mocked(worker.propose)
        .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('crop-withdraw-method')))
        .mockImplementationOnce(async request => { requested = true; return generalImageTestTurn(request, { kind: 'inspect', views: [{ assetId: 'candidate-1', rect: { x: 1, y: 0, width: 1, height: 1 } }] }); })
        .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The withdrawn crop direction is recorded.', unmet: [] }));
      vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels(Array.from({ length: 4 }, () => [20, 20, 30, 255]).flat(), 4, 1), report: { summary: 'Candidate.', measurements: {} } });

      controller.setPace('each-candidate');
      const started = controller.start(input(wideSource));
      await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
      await controller.resume();
      await cropStarted.promise;
      expect(controller.steer('WITHDRAWN_CROP_DIRECTION_SENTINEL')).toBe('queued');
      controller.withdrawDirection();
      pendingCrop.resolve({ assetId: 'candidate-1', role: 'candidate', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==', crop: { x: 1, y: 0, width: 1, height: 1, sourceWidth: 4, sourceHeight: 1 } });
      await started;

      expect(worker.propose).toHaveBeenCalledTimes(3);
      const freshPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
      expect(freshPlanner).toMatchObject({ role: 'planner', userDirections: [] });
      expect(freshPlanner.previews.some(preview => preview.crop !== undefined)).toBe(false);
      expect(JSON.stringify(freshPlanner)).not.toContain('WITHDRAWN_CROP_DIRECTION_SENTINEL');
      expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', activeRequirementIds: [] });
    } finally {
      cropGate.next = null;
    }
  });

  it('offers localRepairInput after a Python recolor_to_target revise and dispatches repair-integration with maskRegionIds without refusal', async () => {
    const { sha256Bytes } = await import('@/lib/automation/core/digest');
    const { digestGeneralImageImageServiceContext } = await import('@/lib/automation/generalImage/imageServiceContext');
    const { digestGeneralImageWorkingScope } = await import('@/lib/automation/generalImage/workingInputProtocol');
    const { GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA } = await import('@/lib/automation/generalImage/localRepairInputTypes');
    const { GENERAL_IMAGE_REPAIR_INPUT_SCHEMA } = await import('@/lib/automation/generalImage/repairInputTypes');
    const { GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA } = await import('@/lib/automation/generalImage/continuationReviewTypes');
    const { decodeGeneralImagePixels, encodeGeneralImagePixels } = await import('@/lib/automation/generalImage/pixels');
    const px = (values: readonly number[]) => encodeGeneralImagePixels(3, 1, new Uint8Array(values))!;
    const src: GeneralImageAsset = { id: 'source', name: 'Original', role: 'source', ...px([10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 255]) };
    const cand1 = px([10, 20, 30, 255, 25, 55, 120, 255, 70, 80, 90, 255]);
    const cand2 = px([10, 20, 30, 255, 24, 58, 122, 255, 70, 80, 90, 255]);
    const service = { provider: 'image-test', model: 'image-model', maxCostMicrosPerCall: 10, executionRevision: 'fixed' };
    const sourceSha256 = await sha256Bytes(decodeGeneralImagePixels(src)!);
    const serviceContextDigest = await digestGeneralImageImageServiceContext(service);
    const r1Alpha = new Uint8Array([0, 255, 0]);
    const r4Alpha = new Uint8Array([0, 0, 255]);
    const region1 = { id: 'region_1_1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(r1Alpha), width: 3, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 1, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(...r1Alpha)) };
    const region4 = { id: 'region_4_1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256, maskSha256: await sha256Bytes(r4Alpha), width: 3, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 2, bounds: { x: 2, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: btoa(String.fromCharCode(...r4Alpha)) };
    let seq = 0;
    let plannerStep = 0;
    const outputs = new Map<string, { outputId: string; scopeDigest: string; candidatePixelDigest: string; candidatePngDigest: string; effectiveMaskSha256: string | null }>();
    const makeProof = async (request: { taskId: string; intentEpoch: number; goal: string; userDirections: readonly string[]; requirements: readonly { id: string; text: string }[] }, pxVal: GeneralImagePixels) => {
      const scopeDigest = await digestGeneralImageWorkingScope({ taskId: request.taskId, intentEpoch: request.intentEpoch, width: 3, height: 1, sourceSha256, protectionMaskSha256: null, serviceContextDigest, goal: request.goal, userDirections: request.userDirections, requirements: request.requirements });
      const candidatePixelDigest = await sha256Bytes(decodeGeneralImagePixels(pxVal)!);
      const proof = { version: 'general-image-working-input-v1' as const, taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: `out-${++seq}`, kind: 'python' as const, sourceSha256, protectionMaskSha256: null, scopeDigest, serviceContextDigest, width: 3, height: 1, candidatePixelDigest, candidatePngDigest: 'b'.repeat(64), effectiveMaskSha256: null };
      outputs.set(proof.outputId, proof);
      return proof;
    };
    let latestPlanner: { taskId: string; intentEpoch: number; goal: string; userDirections: readonly string[]; requirements: readonly { id: string; text: string }[] } | null = null;
    const seenLocalRepairInputs: unknown[] = [];
    const { controller, worker } = fixture();
    vi.mocked(worker.status).mockResolvedValue({
      version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY,
      imageService: service,
      workingInput: { version: 'general-image-working-input-v1', ready: true },
      repairInput: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, ready: true },
      localRepairInput: { version: GENERAL_IMAGE_LOCAL_REPAIR_INPUT_SCHEMA, ready: true },
      continuationReview: { version: GENERAL_IMAGE_CONTINUATION_REVIEW_SCHEMA, ready: true },
      generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
      regionCapabilities: [{ modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }],
    });
    worker.region = vi.fn().mockResolvedValueOnce({ regions: [region1, region4], outcome: { kind: 'instances', matchedCount: 2, returnedCount: 2, hasMore: false } });
    worker.activateLocalRepairInput = vi.fn(async request => {
      const proof = outputs.get(request.outputId)!;
      return { ...request, activationId: 'local-act-1', candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest, expiresAt: Date.now() + 60_000 };
    });
    vi.mocked(worker.propose).mockImplementation(async request => {
      if (request.role === 'planner') {
        latestPlanner = { taskId: request.taskId, intentEpoch: request.intentEpoch, goal: request.goal, userDirections: request.userDirections, requirements: request.requirements.map(({ id, text }) => ({ id, text })) };
        plannerStep += 1;
        if (plannerStep === 1) return generalImageTestTurn(request, { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Segment locker and handle.' });
        if (plannerStep === 2) return generalImageTestTurn(request, { kind: 'experiment', maskRegionIds: ['region_1_1', 'region_4_1'], program: 'def edit(images, context):\n    return recolor_to_target(images["source"], images["region_1_1"][..., 3] > 0, (24, 58, 122), protect_mask=images["region_4_1"][..., 3] > 0)', explanation: 'Recolor locker while protecting handle.', requirementIds: ['req-1'] });
        seenLocalRepairInputs.push(request.localRepairInput);
        return generalImageTestTurn(request, { kind: 'experiment', input: 'repair-integration', maskRegionIds: ['region_1_1', 'region_4_1'], program: 'def edit(images, context):\n    return merge_candidate_regions(images["REPAIR"], images["source"], images["region_4_1"][..., 3] > 0, mode="copy")', explanation: 'Refine handle edge on REPAIR using SAM masks.', requirementIds: ['req-1'] });
      }
      const proof = outputs.get(request.workingReview!.outputId)!;
      if (proof.outputId === 'out-1') {
        const turn = generalImageTestTurn(request, critique('revise', 'Recolor nearly matches; tiny handle rim left.', ['Tiny handle rim left']));
        return { ...turn, workingRepairReview: { version: GENERAL_IMAGE_REPAIR_INPUT_SCHEMA, purpose: 'reviewed-repair', verdict: 'revise', taskId: request.taskId, intentEpoch: request.intentEpoch, outputId: proof.outputId, reviseReviewId: 'rev-1', reviewSequence: 1, scopeDigest: proof.scopeDigest, candidatePixelDigest: proof.candidatePixelDigest, candidatePngDigest: proof.candidatePngDigest, effectiveMaskSha256: null, reviewInputDigest: 'd'.repeat(64), routingPolicyId: request.routingPolicyId, route: 'critic', model: turn.receipt.model, summary: 'Recolor nearly matches; tiny handle rim left.', issues: ['Tiny handle rim left'], metRequirementIds: [], unmetRequirementIds: ['req-1'] } };
      }
      return generalImageTestTurn(request, critique('accept', 'Recolor and handle edge are clean.', [], ['req-1']));
    });
    vi.mocked(worker.experiment)
      .mockImplementationOnce(async () => ({ kind: 'candidate', pixels: cand1, workingOutput: await makeProof(latestPlanner!, cand1), report: { summary: 'Recolored locker.', measurements: {} } }))
      .mockImplementationOnce(async () => ({ kind: 'candidate', pixels: cand2, workingOutput: await makeProof(latestPlanner!, cand2), report: { summary: 'Refined handle edge on REPAIR.', measurements: {} } }));

    await controller.start({ ...input(src, { maxImageCostMicros: 10 }) });
    expect(seenLocalRepairInputs).toEqual([expect.objectContaining({ sourceAssetId: 'REPAIR', parentAssetId: 'source', verdict: 'revise' })]);
    expect(worker.activateLocalRepairInput).toHaveBeenCalledOnce();
    const calls = vi.mocked(worker.experiment).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[1]![0].localRepairInput).toMatchObject({ purpose: 'reviewed-local-integration', parent: { kind: 'original' } });
    expect(calls[1]![0].maskRegionIds).toEqual(['region_1_1', 'region_4_1']);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', imageCostMicros: 0 });
    controller.dispose();
  });

  it('pins images["previous-candidate"] to the running best candidate instead of a worse or gate-failed latest attempt', async () => {
    const { GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA } = await import('@/lib/automation/generalImage/qualityEvidenceTypes');
    const src = asset('source', 'source', [10, 20, 30, 255]);
    const bestPx = pixels([50, 90, 130, 255]);
    const worsePx = pixels([200, 10, 10, 255]);
    const finalPx = pixels([55, 95, 135, 255]);
    let plannerTurns = 0;
    let criticTurns = 0;
    const worker: GeneralImageWorkerPort = {
      status: vi.fn().mockResolvedValue({
        version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null,
        qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, ready: true },
      }),
      propose: vi.fn<GeneralImageWorkerPort['propose']>(async request => {
        if (request.role === 'planner') {
          plannerTurns += 1;
          if (plannerTurns === 1) return generalImageTestTurn(request, experiment('attempt-1-best'));
          if (plannerTurns === 2) return generalImageTestTurn(request, experiment('attempt-2-worse'));
          if (plannerTurns === 3) return generalImageTestTurn(request, experiment('attempt-3-merge'));
          return generalImageTestTurn(request, { kind: 'finish', outcome: 'complete', summary: 'Done.', unmet: [] });
        }
        criticTurns += 1;
        const quality = request.qualityEvidence!;
        const viewIds = quality.views.filter(v => v.kind === 'individual-full').map(v => v.viewId).slice(0, 2);
        if (criticTurns === 1) {
          return generalImageTestTurn(request, {
            kind: 'critique', verdict: 'revise', summary: 'Nearly right; one minor edge note.', issues: ['Minor edge note'],
            metRequirementIds: [], unmetRequirementIds: ['req-1'],
            qualityEvidence: {
              version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: quality.viewSetDigest,
              findings: [{ requirementId: 'req-1', viewIds, bbox: { x: 0, y: 0, width: 1, height: 1 }, category: 'matte-edge', sourceObservation: 'Clean.', candidateObservation: 'Tiny edge.', origin: 'inherited', disposition: 'defect', severity: 'minor', confidence: 'high', suggestedIntervention: 'local-compositing' }],
            },
          });
        }
        if (criticTurns === 2) {
          return generalImageTestTurn(request, {
            kind: 'critique', verdict: 'revise', summary: 'Severe regression across subject.', issues: ['Major color shift', 'Major seam'],
            metRequirementIds: [], unmetRequirementIds: ['req-1'],
            qualityEvidence: {
              version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: quality.viewSetDigest,
              findings: [
                { requirementId: 'req-1', viewIds, bbox: { x: 0, y: 0, width: 0.5, height: 1 }, category: 'lighting', sourceObservation: 'Balanced.', candidateObservation: 'Shifted red.', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair' },
                { requirementId: 'req-1', viewIds, bbox: { x: 0.5, y: 0, width: 0.5, height: 1 }, category: 'contact', sourceObservation: 'Grounded.', candidateObservation: 'Floating.', origin: 'introduced', disposition: 'defect', severity: 'major', confidence: 'high', suggestedIntervention: 'bounded-image-repair' },
              ],
            },
          });
        }
        return generalImageTestTurn(request, { kind: 'critique', verdict: 'accept', summary: 'Clean merged result.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: [], qualityEvidence: { version: GENERAL_IMAGE_QUALITY_EVIDENCE_SCHEMA, viewSetDigest: quality.viewSetDigest, findings: [] } });
      }),
      experiment: vi.fn<GeneralImageWorkerPort['experiment']>()
        .mockResolvedValueOnce({ kind: 'candidate', pixels: bestPx, report: { summary: 'Best attempt.', measurements: {} } })
        .mockResolvedValueOnce({ kind: 'candidate', pixels: worsePx, report: { summary: 'Worse attempt.', measurements: {} } })
        .mockResolvedValueOnce({ kind: 'candidate', pixels: finalPx, report: { summary: 'Merged from best.', measurements: {} } }),
      imageEdit: vi.fn(),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const canvas: GeneralImageCanvasPort = {
      capture: vi.fn().mockResolvedValue({ binding: { documentId: 'doc-1', revision: 2, generation: 3 }, asset: src, sourceKey: null }),
      publish: vi.fn().mockResolvedValue({ status: 'published', historyEntryId: 'history-1', layerId: 'layer-1', form: 'replacement', binding: { documentId: 'doc-1', revision: 2, generation: 3 }, sourceKey: null }),
    };
    const controller = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-best-ref',
    });
    await controller.start(input(src));

    // Attempt 3's experiment must receive candidate-1 (running best), NOT candidate-2 (worse latest).
    expect(vi.mocked(worker.experiment).mock.calls).toHaveLength(3);
    const thirdExperiment = vi.mocked(worker.experiment).mock.calls[2]![0];
    const previousAsset = thirdExperiment.assets.find(a => a.id === 'previous-candidate');
    expect(previousAsset?.rgbaBase64).toBe(bestPx.rgbaBase64);
    expect(previousAsset?.rgbaBase64).not.toBe(worsePx.rgbaBase64);
    controller.dispose();
  });
});
