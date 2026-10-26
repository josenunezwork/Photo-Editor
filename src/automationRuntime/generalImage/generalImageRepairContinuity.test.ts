import { describe, expect, it, vi } from 'vitest';
import {
  GENERAL_IMAGE_LIMITS,
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageCanvasPort,
  type GeneralImagePixels,
  type GeneralImageProposal,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { createGeneralImageTaskController } from './generalImageTaskController';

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
  createPreview?: (image: GeneralImagePixels, assetId: string, role: 'source' | 'reference' | 'candidate') => Promise<{ assetId: string; role: 'source' | 'reference' | 'candidate'; width: number; height: number; dataUrl: string }>;
} = {}) {
  const source = asset('source', 'source');
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'test', model: 'test-model', providerReady: true, imageService: null }),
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
    sharePreviews: options.sharePreviews ?? true, maxImageCostMicros: options.maxImageCostMicros ?? 0,
  } as const;
}

function experiment(program: string, requirementIds?: readonly string[]): GeneralImageProposal {
  return { kind: 'experiment', program, explanation: `Run ${program}.`, requirementIds };
}

function critique(verdict: 'accept' | 'revise', summary: string, issues: readonly string[] = [], metRequirementIds?: readonly string[]): GeneralImageProposal {
  return { kind: 'critique', verdict, summary, issues, metRequirementIds, unmetRequirementIds: verdict === 'accept' ? [] : ['req-1'] };
}

describe('general image repair continuity boundaries', () => {
  it('retains one critic issue through two inspections, an observation, and a refusal within fixed budgets', async () => {
    const { controller, worker, source } = fixture();
    const issue = 'ISSUE_SENTINEL: preserve the fine grain exactly';
    vi.mocked(worker.propose)
      .mockResolvedValueOnce(experiment('candidate-method'))
      .mockResolvedValueOnce({ kind: 'inspect', views: [{ assetId: 'candidate-1', rect: { x: 0, y: 0, width: 1, height: 1 } }] })
      .mockResolvedValueOnce({ kind: 'inspect', views: [{ assetId: 'candidate-1', rect: { x: 0, y: 0, width: 1, height: 1 } }] })
      .mockResolvedValueOnce(critique('revise', 'The candidate needs repair.', [issue]))
      .mockResolvedValueOnce(experiment('observation-method'))
      .mockResolvedValueOnce(experiment('refused-method'))
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'No more bounded work.', unmet: ['repair'] });
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'Candidate.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'observation', report: { summary: 'Measured locally.', measurements: { count: 4 } } })
      .mockResolvedValueOnce({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'NameError', programLine: 4 } });

    const before = Date.now() + GENERAL_IMAGE_LIMITS.taskTimeoutMs;
    await controller.start(input(source));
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
      .mockResolvedValueOnce(experiment('first'))
      .mockResolvedValueOnce(critique('revise', 'First review.', ['OLD_ISSUE_SENTINEL']))
      .mockResolvedValueOnce(experiment('second'))
      .mockResolvedValueOnce(critique('revise', 'Second review.', ['NEW_ISSUE_SENTINEL']))
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Needs another pass.', unmet: ['repair'] });
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([30, 40, 50, 255]), report: { summary: 'First.', measurements: {} } })
      .mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([40, 50, 60, 255]), report: { summary: 'Second.', measurements: {} } });

    await controller.start(input(source));
    const planners = vi.mocked(worker.propose).mock.calls.map(([request]) => request).filter(request => request.role === 'planner');
    const latest = planners.at(-1)!;
    expect(latest.feedback).toContain('NEW_ISSUE_SENTINEL');
    expect(latest.feedback).not.toContain('OLD_ISSUE_SENTINEL');
  });

  it('keeps accepted A bytes as the working reference after revised B while identifying B code separately', async () => {
    const { controller, worker, source } = fixture();
    const a = pixels([40, 10, 20, 255]);
    const b = pixels([50, 10, 20, 255]);
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'plan', requirements: ['Make the color warmer.', 'Preserve the texture.'], summary: 'Split the repair into two requirements.' })
      .mockResolvedValueOnce(experiment('code-A', ['req-1']))
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'A is the accepted working result.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] })
      .mockResolvedValueOnce(experiment('code-B', ['req-2']))
      .mockResolvedValueOnce(critique('revise', 'B needs repair.', ['B_ISSUE']))
      .mockResolvedValueOnce(experiment('code-C', ['req-2']))
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Hold A while C is assessed.', unmet: ['req-2'] });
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
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'test', model: 'test-model', providerReady: true, imageService: { provider: 'image', model: 'image-model', maxCostMicrosPerCall: 10 } });
    vi.mocked(worker.propose)
      .mockResolvedValueOnce({ kind: 'plan', requirements: ['Warm the color.', 'Repair the logo.', 'Preserve the texture.'], summary: 'Split the service repair from the texture check.' })
      .mockResolvedValueOnce(experiment('local-code', ['req-1']))
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'Local work is accepted.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2', 'req-3'] })
      .mockResolvedValueOnce({ kind: 'image-edit', prompt: 'Repair the logo.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the image service.', requirementIds: ['req-2'] })
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'The service result is accepted.', issues: [], metRequirementIds: ['req-1', 'req-2'], unmetRequirementIds: ['req-3'] })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Texture remains.', unmet: ['req-3'] });
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 30, 20, 255]), report: { summary: 'Local.', measurements: {} } });
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ pixels: pixels([45, 30, 20, 255]), summary: 'Service result.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });

    controller.setPace('until-complete');
    await controller.start(input(source, { maxImageCostMicros: 10 }));
    const planner = vi.mocked(worker.propose).mock.calls.find(([request]) => request.role === 'planner' && request.feedback.includes('service result'))?.[0];
    expect(planner?.feedback).toContain('accepted working result');
    expect(planner?.feedback).not.toContain('Method matches previousProgram.');
    expect(planner?.previousProgram).toBe('local-code');
  });

  it('keeps critic and execution payloads independent from repair history', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce(experiment('private-code-A'))
      .mockResolvedValueOnce(critique('revise', 'Repair needed.', ['PRIVATE_CRITIC_ISSUE']))
      .mockResolvedValueOnce(experiment('private-code-B'))
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'Accepted.', issues: [] });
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
      .mockResolvedValueOnce({ kind: 'plan', requirements: ['Warm the color.', 'Preserve the background.'], summary: 'Split the retained work from the remaining requirement.' })
      .mockResolvedValueOnce(experiment('accepted-code', ['req-1']))
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'accept', summary: 'ACCEPTED_BRIEF_SENTINEL', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Pause before the remaining requirement.', unmet: ['req-2'] })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Still open.', unmet: ['req-2'] });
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
    const sourcePreview = deferred<{ assetId: string; role: 'source' | 'reference' | 'candidate'; width: number; height: number; dataUrl: string }>();
    const createPreview = vi.fn(async (image: GeneralImagePixels, assetId: string, role: 'source' | 'reference' | 'candidate') => role === 'source' ? sourcePreview.promise : { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' });
    const { controller, worker, source } = fixture({
      createPreview,
    });
    vi.mocked(worker.propose).mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'Direction received.', unmet: [] });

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
      .mockResolvedValueOnce(experiment('private-code'))
      .mockResolvedValueOnce(experiment('pending-code'))
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'The correction is recorded.', unmet: [] });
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

  it('does not retain a stale observation when its result arrives after a new direction', async () => {
    const { controller, worker, source } = fixture();
    const observation = deferred<Awaited<ReturnType<GeneralImageWorkerPort['experiment']>>>();
    vi.mocked(worker.propose)
      .mockResolvedValueOnce(experiment('old-program'))
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'The new direction is recorded.', unmet: [] });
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
    const issue = `CRITIC_RESULT_4K_SENTINEL ${'x'.repeat(3980)} CRITIC_RESULT_4K_END_SENTINEL`;
    vi.mocked(worker.propose)
      .mockResolvedValueOnce(experiment('long-repair-method'))
      .mockResolvedValueOnce({ kind: 'critique', verdict: 'revise', summary: 'The critic found a long repair condition.', issues: [issue] })
      .mockResolvedValueOnce({ kind: 'finish', outcome: 'partial', summary: 'The bounded repair is recorded.', unmet: ['repair'] });
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixels([35, 20, 30, 255]), report: { summary: 'Candidate.', measurements: {} } });

    await controller.start(input(source));

    const nextPlanner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(nextPlanner.feedback).toContain('CRITIC_RESULT_4K_SENTINEL');
    expect(nextPlanner.feedback).toContain('CRITIC_RESULT_4K_END_SENTINEL');
    expect(nextPlanner.feedback.length).toBeLessThanOrEqual(16_000);
  });
});
