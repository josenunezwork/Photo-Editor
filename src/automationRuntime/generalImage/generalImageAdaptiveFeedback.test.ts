import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { describe, expect, it, vi } from 'vitest';
import {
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

function fixture() {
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
    createTaskId: () => `task-${++sequence}`,
    createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
  });
  return { controller, worker, canvas, source };
}

function input(source: GeneralImageAsset, options: { sharePreviews?: boolean; maxImageCostMicros?: number; extras?: readonly GeneralImageAsset[] } = {}) {
  return {
    goal: 'Improve this photo while preserving the requested details.',
    assets: [source, ...(options.extras ?? [])],
    binding: { documentId: 'doc-1', revision: 2, generation: 3 },
    sourceKey: null,
    sharePreviews: options.sharePreviews ?? true,
    maxImageCostMicros: options.maxImageCostMicros ?? 0, maxModelCostMicros: 5_000_000,
  } as const;
}

function plan(requirements: readonly string[]): GeneralImageProposal {
  return { kind: 'plan', requirements, summary: 'The request has bounded requirements.' };
}

function experiment(program: string, requirementIds: readonly string[]): GeneralImageProposal {
  return { kind: 'experiment', program, explanation: `Run ${program}.`, requirementIds };
}

function critique(verdict: 'accept' | 'revise' | 'reject', summary: string, metRequirementIds: readonly string[] = [], unmetRequirementIds: readonly string[] = ['req-1']): GeneralImageProposal {
  return { kind: 'critique', verdict, summary, issues: verdict === 'accept' ? [] : [`${summary} issue`], metRequirementIds, unmetRequirementIds };
}

function candidate(bytes: readonly number[], summary = 'Candidate.') {
  return { kind: 'candidate' as const, pixels: pixels(bytes), report: { summary, measurements: {} } };
}

describe('general image adaptive feedback boundaries', () => {
  it('counts distinct hard-valid revise and reject attempts and projects raw verdicts with attempted IDs', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Improve color.', 'Preserve texture.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('first', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'FIRST_REVISE_SENTINEL', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('second', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('reject', 'SECOND_REJECT_SENTINEL', [], ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('third', ['req-1', 'req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'THIRD_REVISE_SENTINEL', [], ['req-1', 'req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The bounded attempts are recorded.', unmet: ['repair'] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce(candidate([35, 20, 30, 255], 'First candidate.'))
      .mockResolvedValueOnce(candidate([40, 25, 30, 255], 'Second candidate.'))
      .mockResolvedValueOnce(candidate([45, 30, 30, 255], 'Third candidate.'));

    await controller.start(input(source));

    const view = controller.getSnapshot();
    expect(view).toMatchObject({ phase: 'partial', experiments: 3, noProgressStreak: 3, activeRequirementIds: [] });
    expect(view.attempts.map(attempt => attempt.verdict)).toEqual(['revise', 'rejected', 'revise']);
    expect(view.attempts.map(attempt => attempt.requirementIds)).toEqual([['req-1'], ['req-2'], ['req-1', 'req-2']]);
    const planner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(planner.role).toBe('planner');
    expect(planner.feedback).toContain('revise');
    expect(planner.feedback).toContain('reject');
    expect(planner.feedback).toContain('req-1');
    expect(planner.feedback).toContain('req-2');
  });

  it('advises the planner after two reviewed failures for the same criterion and family', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Improve color.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('first', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'First.', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('second', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('reject', 'Second.', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate([35, 20, 30, 255])).mockResolvedValueOnce(candidate([40, 20, 30, 255]));
    await controller.start(input(source));
    const calls = vi.mocked(worker.propose).mock.calls.map(([request]) => request);
    expect(calls).toHaveLength(6);
    expect(calls.at(-1)?.feedback).toContain('Repeated reviewed failures for req-1 using python');
    expect(calls.filter(request => request.role === 'critic').every(request => !request.feedback.includes('Repeated reviewed failures'))).toBe(true);
  });

  it('retains the plateau when an accepted candidate does not improve unmet coverage', async () => {
    const { controller, worker, source } = fixture();
    controller.setPace('until-complete');
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Improve color.', 'Preserve texture.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('first', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'First.', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('second', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('reject', 'Second.', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('third', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('accept', 'Partial.', [], ['req-1', 'req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: ['req-1', 'req-2'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate([35, 20, 30, 255])).mockResolvedValueOnce(candidate([40, 20, 30, 255])).mockResolvedValueOnce(candidate([45, 20, 30, 255]));
    await controller.start(input(source));
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].feedback).toContain('Repeated reviewed failures for req-1 using python');
  });

  it.each([false, true])('isolates continuation evidence when source pixels changed: %s', async changed => {
    const { controller, worker, canvas, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Improve color.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('first', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'First.', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('second', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('reject', 'Second.', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: ['req-1'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Continued.', unmet: ['req-1'] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate([35, 20, 30, 255])).mockResolvedValueOnce(candidate([40, 20, 30, 255]));
    await controller.start(input(source));
    controller.stop();
    if (changed) vi.mocked(canvas.capture).mockResolvedValue({ binding: { documentId: 'doc-1', revision: 3, generation: 3 }, asset: asset('source', 'source', [11, 20, 30, 255]), sourceKey: null });
    await controller.continueAssignment(null);
    const feedback = vi.mocked(worker.propose).mock.calls.at(-1)![0].feedback;
    expect(feedback.includes('Repeated reviewed failures')).toBe(!changed);
  });

  it.each([false, true])('seeds original criteria and gates repair context to planner when sharing is %s', async sharePreviews => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('fresh', ['original-criterion'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('accept', 'Done.', ['original-criterion'], [])));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate([35, 20, 30, 255]));
    const repairContext = { visualRequirements: [{ id: 'original-criterion', text: 'Preserve truck shape' }], methodHint: { methodId: 'prior-method', contentDigest: 'a'.repeat(64) }, failureReason: 'Prior result changed the truck.' };
    await controller.start({ ...input(source, { sharePreviews }), repairContext });
    const calls = vi.mocked(worker.propose).mock.calls.map(([request]) => request);
    expect(calls[0]?.requirements).toMatchObject([{ id: 'original-criterion', text: 'Preserve truck shape' }]);
    expect(calls[0]?.goal).toBe(input(source).goal);
    expect(calls[0]?.userDirections).toEqual([]);
    expect(calls[0]?.feedback.includes('Prior result changed the truck.')).toBe(sharePreviews);
    expect(calls[0]?.feedback.includes('prior-method')).toBe(sharePreviews);
    const criticRequest = calls.find(request => request.role === 'critic');
    if (criticRequest) expect(JSON.stringify(criticRequest)).not.toContain('Prior result changed the truck.');
  });

  it('rejects malformed repair criteria before any worker call', async () => {
    const { controller, worker, source } = fixture();
    await controller.start({ ...input(source), repairContext: { visualRequirements: [{ id: 'method-req-1', text: 'Forged method proof' }], failureReason: null } });
    expect(controller.getSnapshot().phase).toBe('failed');
    expect(worker.status).not.toHaveBeenCalled();
  });

  it('resets after acceptance, advances on a later observation, preserves same-task steering, and clears on a new assignment', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Improve color.', 'Preserve texture.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('first', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', 'Revise the first result.', [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('accepted', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('accept', 'ACCEPTED_RESET_SENTINEL', ['req-1'], ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('measure', ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Measurement complete.', unmet: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The same task direction is recorded.', unmet: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The new assignment is recorded.', unmet: [] }));
    vi.mocked(worker.experiment)
      .mockResolvedValueOnce(candidate([35, 20, 30, 255], 'First candidate.'))
      .mockResolvedValueOnce(candidate([45, 30, 30, 255], 'Accepted candidate.'))
      .mockResolvedValueOnce({ kind: 'observation', report: { summary: 'Post-acceptance measurement.', measurements: { inspected: 1 } } });

    controller.setPace('until-complete');
    await controller.start(input(source));
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', noProgressStreak: 1, experiments: 3 });
    expect(controller.getSnapshot().attempts.map(attempt => attempt.verdict)).toEqual(['revise', 'accepted', null]);

    await controller.correct('Keep the accepted color and inspect the texture.');
    expect(controller.getSnapshot().noProgressStreak).toBe(1);
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].userDirections).toEqual(['Keep the accepted color and inspect the texture.']);

    await controller.start({ ...input(source), goal: 'Start a separate assignment.' });
    expect(controller.getSnapshot().noProgressStreak).toBe(0);
    expect(vi.mocked(worker.propose).mock.calls.at(-1)![0].previousProgram).toBeNull();
  });

  it('keeps verdict and attempted IDs before a bounded note and excludes adaptive history from critic, experiment, and image-edit payloads', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-model', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true }, imageService: { executionRevision: 'fixture-image-v1', provider: 'image', model: 'image-model', maxCostMicrosPerCall: 10 } });
    const longNote = `PROJECTION_NOTE_SENTINEL ${'n'.repeat(500)}`;
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, plan(['Improve color.', 'Repair the subject.'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('local-method', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('revise', longNote, [], ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'image-edit', prompt: 'Repair the subject.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Use the admitted image service.', requirementIds: ['req-2'] }))
      .mockImplementationOnce(async request => generalImageTestTurn(request, critique('accept', 'Service result accepted.', ['req-1', 'req-2'], [])));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate([35, 20, 30, 255], 'Local candidate.'));
    vi.mocked(worker.imageEdit).mockResolvedValueOnce({ pixels: pixels([45, 30, 30, 255]), summary: 'Service candidate.', measurements: {}, chargedMicros: 10, costStatus: 'upper-bound' });

    await controller.start(input(source, { maxImageCostMicros: 10 }));

    const calls = vi.mocked(worker.propose).mock.calls;
    const criticRequests = calls.filter(([request]) => request.role === 'critic').map(([request]) => request);
    const criticRequest = criticRequests[0]!;
    const laterCriticRequest = criticRequests[1]!;
    const nextPlanner = calls.find(([request]) => request.role === 'planner' && request.feedback.includes('PROJECTION_NOTE_SENTINEL'))![0];
    const boundedAttemptLine = nextPlanner.feedback
      .split('\n')
      .find(line => line.startsWith('experiment/candidate/revise attempted req-1: '));
    expect(boundedAttemptLine).toContain('experiment/candidate/revise attempted req-1');
    expect(boundedAttemptLine).toContain('PROJECTION_NOTE_SENTINEL');
    expect(boundedAttemptLine!.length).toBeLessThanOrEqual(240);
    expect(nextPlanner.feedback.length).toBeLessThanOrEqual(16_000);
    expect(JSON.stringify(criticRequest)).not.toContain('PROJECTION_NOTE_SENTINEL');
    expect(JSON.stringify(criticRequest)).not.toContain('attempted requirement');
    expect(JSON.stringify(laterCriticRequest)).not.toContain('experiment/candidate/revise attempted req-1');
    expect(JSON.stringify(laterCriticRequest)).not.toContain('PROJECTION_NOTE_SENTINEL');
    expect(JSON.stringify(vi.mocked(worker.experiment).mock.calls[0]![0])).not.toContain('PROJECTION_NOTE_SENTINEL');
    expect(JSON.stringify(vi.mocked(worker.imageEdit).mock.calls[0]![0])).not.toContain('PROJECTION_NOTE_SENTINEL');
    expect(JSON.stringify(vi.mocked(worker.imageEdit).mock.calls[0]![0])).not.toContain('verdict');
  });

  it('keeps pending and unreviewed attempts neutral and private when visual sharing is disabled', async () => {
    const { controller, worker, source } = fixture();
    vi.mocked(worker.propose)
      .mockImplementationOnce(async request => generalImageTestTurn(request, experiment('private-unreviewed', ['req-1'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'The private result remains local.', unmet: [] }));
    vi.mocked(worker.experiment).mockResolvedValueOnce(candidate([35, 20, 30, 255], 'PRIVATE_UNREVIEWED_RESULT_SENTINEL'));

    await controller.start(input(source, { sharePreviews: false }));
    const view = controller.getSnapshot();
    expect(view.attempts[0]).toMatchObject({ outcome: 'candidate', verdict: 'unreviewed' });
    expect(view.attempts[0]?.note).not.toContain('failed');
    await controller.correct('Keep the local result private while checking the next step.');
    const planner = vi.mocked(worker.propose).mock.calls.at(-1)![0];
    expect(planner).toMatchObject({ role: 'planner', shareEvidence: false, previews: [] });
    expect(planner.previousProgram).toBe('private-unreviewed');
    expect(planner.feedback).not.toContain('PRIVATE_UNREVIEWED_RESULT_SENTINEL');
    expect(planner.feedback).not.toContain('experiment/candidate/unreviewed attempted req-1');
    expect(planner.feedback).not.toContain('pending');
    expect(planner.feedback).not.toContain('unreviewed');
  });
});
