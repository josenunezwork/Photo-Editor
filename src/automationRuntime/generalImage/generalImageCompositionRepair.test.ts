import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn, generalImageTestImplementation } from '@/test/generalImageModelFixture';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_LIMITS, GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController } from './generalImageTaskController';

const pixel = (value: number) => ({ width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(value, 20, 30, 255)) });
const source: GeneralImageAsset = { id: 'source', name: 'source', role: 'source', ...pixel(10) };
const region = { id: 'region-1', taskId: 'task-1', intentEpoch: 0, sourceAssetId: 'source', sourceSha256: '85b0134ceffc9fbba06039e7645b449c566f4379bd4a1770e1beefeb919e9e8d', maskSha256: 'a8100ae6aa1940d0b663bb31cd466142ebbdbd5187131b92d93818987832eb89', width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: '/w==' };
const segment: GeneralImageProposal = { kind: 'region', operation: { kind: 'segment', sourceAssetId: 'source', modelId: 'sam3.1-multiplex', prompt: { kind: 'geometric', foreground: [[0.5, 0.5]], background: [], box: null } }, explanation: 'Find subject.' };
const compose = (brightness: number): GeneralImageProposal => ({ kind: 'compose', plan: { kind: 'masked-adjustment', regionId: region.id, adjustment: 'brightness-contrast', values: { brightness, contrast: 0 }, name: 'Light' }, explanation: 'Light subject.' });
const review = (verdict: 'accept' | 'revise' | 'reject', metRequirementIds: string[] = [], unmetRequirementIds: string[] = []): GeneralImageProposal => ({ kind: 'critique', verdict, summary: `${verdict} result`, issues: verdict === 'accept' ? [] : ['Repair the mask edge.'], metRequirementIds, unmetRequirementIds });
const input = { goal: 'Light the subject.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', sharePreviews: true, maxImageCostMicros: 0 , maxModelCostMicros: 5_000_000};
function fixture(now?: () => number, rejectCandidatePreview = false) {
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null, regionCapabilities: [{ modelId: region.modelId, checkpointSha256: region.checkpointSha256, scoreModes: [{ promptKind: 'geometric', scoreKind: 'predicted-iou' }] }] }), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), region: vi.fn().mockResolvedValue({ regions: [region], outcome: { kind: 'alternatives', matchedCount: 1, returnedCount: 1, hasMore: false } }), cancel: vi.fn().mockResolvedValue(undefined) };
  let index = 0;
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn(), stageComposition: vi.fn(async ({ plan }) => ({ stagedId: `stage-${++index}`, pixels: pixel(10 + index * 10), plan })), publishComposition: vi.fn(), releaseComposition: vi.fn(async () => {}) };
  const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: () => 'task-1', createPreview: async (image, assetId, role) => { if (rejectCandidatePreview && role === 'candidate') throw new Error('preview failed'); return { assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }; }, ...(now ? { now } : {}) });
  return { controller, worker, canvas };
}
afterEach(() => vi.useRealTimers());

describe('native composition review settlement', () => {
  it('does not certify a stage whose native kind differs from the requested composition', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(canvas.stageComposition!).mockResolvedValueOnce({ stagedId: 'mismatched', pixels: pixel(20), plan: { kind: 'source-cutout', regionId: region.id, name: 'Subject' } });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Unavailable.', unmet: ['Subject'] }));
    await controller.start(input);
    expect(canvas.releaseComposition).toHaveBeenCalledWith('mismatched');
    expect(vi.mocked(worker.propose).mock.calls.every(([request]) => request.browserCompositionEvidence === undefined)).toBe(true);
  });

  it('does not dispatch stale native composition evidence after steering during hashing', async () => {
    const { controller, worker, canvas } = fixture();
    const cutout: GeneralImageProposal = { kind: 'compose', plan: { kind: 'source-cutout', regionId: region.id, name: 'Subject' }, explanation: 'Cut out subject.' };
    const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Direction received.', unmet: ['Subject'] };
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, cutout)).mockImplementationOnce(async request => generalImageTestTurn(request, finish));
    const original = globalThis.crypto.subtle.digest.bind(globalThis.crypto.subtle);
    let release!: () => void; let entered = false;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let restoreDigest: (() => void) | undefined;
    vi.mocked(canvas.stageComposition!).mockImplementationOnce(async ({ plan }) => {
      const digestSpy = vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(async (...args) => { entered = true; await gate; return original(...args); });
      restoreDigest = () => digestSpy.mockRestore();
      return { stagedId: 'staged-private', pixels: pixel(20), plan };
    });
    try {
      const running = controller.start(input);
      await vi.waitFor(() => expect(entered).toBe(true));
      expect(controller.steer('Make the cutout larger.')).toBe('queued');
      release(); await running;
      expect(vi.mocked(worker.propose).mock.calls.every(([request]) => request.role !== 'critic')).toBe(true);
      expect(vi.mocked(worker.propose).mock.calls.every(([request]) => request.browserCompositionEvidence === undefined)).toBe(true);
      expect(canvas.releaseComposition).toHaveBeenCalledWith('staged-private');
    } finally { restoreDigest?.(); }
  });

  it('does not report a region update when segmentation fails', async () => {
    const { controller, worker } = fixture();
    vi.mocked(worker.region!).mockRejectedValueOnce(new Error('Region unavailable'));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Region unavailable.', unmet: ['Subject'] }));
    await controller.start(input);
    expect(worker.region).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().journal.some(entry => entry.event === 'region')).toBe(false);
    expect(controller.getSnapshot().journal).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'plan', summary: 'Find subject.' })]));
  });
  it('does not report a staged composition when canvas staging fails', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(canvas.stageComposition!).mockRejectedValueOnce(new Error('Canvas unavailable'));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Composition unavailable.', unmet: ['Light'] }));
    await controller.start(input);
    expect(canvas.stageComposition).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().journal.some(entry => entry.event === 'compose')).toBe(false);
    expect(controller.getSnapshot().journal).toEqual(expect.arrayContaining([expect.objectContaining({ event: 'plan', summary: 'Light subject.' })]));
  });
  it('records no-match segmentation as an observation, not an updated region', async () => {
    const { controller, worker } = fixture();
    vi.mocked(worker.region!).mockResolvedValueOnce({ regions: [], outcome: { kind: 'alternatives', matchedCount: 0, returnedCount: 0, hasMore: false } });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No subject found.', unmet: ['Subject'] }));
    await controller.start(input);
    expect(controller.getSnapshot().journal.some(entry => entry.event === 'region')).toBe(false);
    expect(controller.getSnapshot().journal.some(entry => entry.event === 'observation')).toBe(true);
  });

  it('repairs a revised native candidate and retains the earlier valid stage until cleanup', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, { ...compose(0.1), requirementIds: ['req-1'] } as GeneralImageProposal)).mockImplementationOnce(async request => generalImageTestTurn(request, review('revise'))).mockImplementationOnce(async request => generalImageTestTurn(request, { ...compose(0.2), requirementIds: ['req-1'] } as GeneralImageProposal)).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1'])));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', activeRequirementIds: [], selectedCandidateId: 'candidate-2', incumbentCandidateId: 'candidate-2' });
    expect(canvas.releaseComposition).not.toHaveBeenCalledWith('stage-1');
    expect(controller.getSnapshot().candidates.find(candidate => candidate.id === 'candidate-1')?.stagedCompositionId).toBe('stage-1');
    expect(canvas.releaseComposition).not.toHaveBeenCalledWith('stage-2');
    expect(vi.mocked(worker.propose).mock.calls[3]![0].feedback).toContain('Repair the mask edge.');
    const critic = vi.mocked(worker.propose).mock.calls[2]![0];
    expect(critic).toMatchObject({ role: 'critic', planAllowed: false, browserRegionMeasurement: { regionId: region.id, insidePixels: 1, changedInsidePixels: 1, maxOutsideRegionDelta: 0 } });
    expect(critic.previousProgram).toBeNull();
    expect(critic.journal).toEqual([]);
    expect(Object.isFrozen(controller.getSnapshot().candidates[0]!.pixels)).toBe(true);
    expect(critic.browserCompositionEvidence).toEqual({ kind: 'masked-adjustment', sourceSha256: await sha256Bytes(decodeGeneralImagePixels(source)!), candidateSha256: await sha256Bytes(decodeGeneralImagePixels(pixel(20))!), editable: true });
    expect(JSON.stringify(critic.browserCompositionEvidence)).not.toContain('stage-1');
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'planner').every(([request]) => request.browserCompositionEvidence === undefined)).toBe(true);
    controller.stop();
    expect(canvas.releaseComposition).not.toHaveBeenCalledWith('stage-1');
    controller.dispose();
    await vi.waitFor(() => expect(canvas.releaseComposition).toHaveBeenCalledWith('stage-1'));
    expect(canvas.releaseComposition).toHaveBeenCalledWith('stage-2');
  });
  it.each(['stop', 'deadline'] as const)('keeps %s terminal when the pending critic settles late', async mode => {
    if (mode === 'deadline') vi.useFakeTimers();
    let clock = 0;
    const { controller, worker, canvas } = fixture(() => clock);
    let resolveCritic!: (value: GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(generalImageTestImplementation(() => new Promise(resolve => { resolveCritic = resolve; })));
    const started = controller.start(input);
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(3));
    if (mode === 'stop') controller.stop();
    else { clock = GENERAL_IMAGE_LIMITS.taskTimeoutMs; await vi.advanceTimersByTimeAsync(GENERAL_IMAGE_LIMITS.taskTimeoutMs); }
    resolveCritic(review('accept', ['req-1']));
    await started;
    // Best-effort delivery (default on): at the deadline the checked, still-unreviewed candidate is handed over ('partial',
    // 'deadline-none', basis 'best-effort') instead of expiring with nothing; the late accept still does not rewrite the terminal.
    expect(controller.getSnapshot().phase).toBe(mode === 'stop' ? 'stopped' : 'partial');
    if (mode === 'deadline') expect(controller.getSnapshot()).toMatchObject({ terminalReason: 'deadline-none', delivery: { basis: 'best-effort' } });
    if (mode === 'stop') {
      expect(canvas.releaseComposition).not.toHaveBeenCalledWith('stage-1');
      controller.dispose();
    }
    await vi.waitFor(() => expect(canvas.releaseComposition).toHaveBeenCalledWith('stage-1'));
  });
  it('retains the better incumbent and keeps unmet requirements open in until-complete pace', async () => {
    const { controller, worker, canvas } = fixture();
    controller.setPace('until-complete');
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Light subject', 'Keep details'], summary: 'Two goals.' })).mockImplementationOnce(async request => generalImageTestTurn(request, segment))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1'], ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.2))).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1', 'req-2'], ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Details remain.', unmet: ['req-2'] }));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', incumbentCandidateId: 'candidate-1', selectedCandidateId: 'candidate-1', requirements: [{ id: 'req-1', status: 'met' }, { id: 'req-2', status: 'open' }] });
    expect(canvas.releaseComposition).toHaveBeenCalledWith('stage-2');
    expect(canvas.releaseComposition).not.toHaveBeenCalledWith('stage-1');
    expect(vi.mocked(worker.propose).mock.calls[0]![0].planAllowed).toBe(true);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'planner').slice(1).every(([request]) => request.planAllowed === false)).toBe(true);
  });
  it('releases a redundant native stage while retaining the original valid result until cleanup', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(canvas.stageComposition!).mockImplementation(async ({ plan }) => ({ stagedId: `stage-${vi.mocked(canvas.stageComposition!).mock.calls.length}`, pixels: pixel(30), plan }));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, review('reject'))).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No further improvement.', unmet: ['Light'] }));
    await controller.start(input);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(1);
    expect(controller.getSnapshot().attempts.map(attempt => attempt.outcome)).toContain('repeat');
    expect(canvas.releaseComposition).toHaveBeenCalledExactlyOnceWith('stage-2');
    expect(controller.getSnapshot().candidates[0]?.stagedCompositionId).toBe('stage-1');
    controller.stop();
    expect(canvas.releaseComposition).not.toHaveBeenCalledWith('stage-1');
    controller.dispose();
    await vi.waitFor(() => expect(canvas.releaseComposition).toHaveBeenCalledTimes(2));
    expect(canvas.releaseComposition).toHaveBeenCalledWith('stage-1');
  });
  it('holds each native candidate before critic and resumes its review once', async () => {
    const { controller, worker } = fixture();
    controller.setPace('each-candidate');
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1'])));
    const started = controller.start(input);
    await vi.waitFor(() => expect(controller.getSnapshot()).toMatchObject({ phase: 'held', holdPoint: 'before-critic' }));
    expect(worker.propose).toHaveBeenCalledTimes(2);
    await controller.resume();
    await started;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-1' });
    expect(worker.propose).toHaveBeenCalledTimes(3);
  });
  it('replans a held native candidate after steering revokes its stage', async () => {
    const { controller, worker, canvas } = fixture();
    controller.setPace('each-candidate');
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1)))
      .mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'Replan needed.', unmet: ['Light'] }));
    const started = controller.start(input);
    await vi.waitFor(() => expect(controller.getSnapshot().phase).toBe('held'));
    expect(controller.steer('Keep details.')).toBe('queued');
    await controller.resume();
    await started;
    expect(canvas.releaseComposition).toHaveBeenCalledWith('stage-1');
    expect(controller.getSnapshot().incumbentCandidateId).toBeNull();
    expect(controller.getSnapshot().candidates[0]?.stagedCompositionId).toBeUndefined();
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(0);
  });
  it('keeps a native candidate unreviewed when the critic transport fails', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockRejectedValueOnce(new Error('offline'));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ review: 'unreviewed' }], summary: 'The visual critic was unavailable.' });
    expect(canvas.releaseComposition).not.toHaveBeenCalled();
  });
  it('settles a failed candidate preview as unreviewed without orphaning a pending review', async () => {
    const { controller, worker, canvas } = fixture(undefined, true);
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1)));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', candidates: [{ review: 'unreviewed', stagedCompositionId: 'stage-1' }] });
    expect(canvas.releaseComposition).not.toHaveBeenCalled();
    expect(worker.propose).toHaveBeenCalledTimes(2);
  });
  it('releases a non-incumbent unreviewed stage before allocating the next two-slot composition', async () => {
    const { controller, worker, canvas } = fixture();
    controller.setPace('until-complete');
    const liveStages = new Set<string>();
    let sequence = 0;
    let finishRelease!: () => void;
    const releaseWait = new Promise<void>(resolve => { finishRelease = resolve; });
    vi.mocked(canvas.stageComposition!).mockImplementation(async ({ plan }) => {
      if (liveStages.size >= 2) return null;
      const stagedId = `bounded-${++sequence}`;
      liveStages.add(stagedId);
      return { stagedId, pixels: pixel(10 + sequence * 10), plan };
    });
    vi.mocked(canvas.releaseComposition!).mockImplementation(async id => {
      if (id === 'bounded-2') await releaseWait;
      liveStages.delete(id);
    });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Light subject', 'Keep details'], summary: 'Two goals.' })).mockImplementationOnce(async request => generalImageTestTurn(request, segment))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1'], ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.2))).mockRejectedValueOnce(new Error('critic offline'))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.3))).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1', 'req-2'])));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-1', selectedCandidateId: 'candidate-1', canProceed: true });
    expect(liveStages).toEqual(new Set(['bounded-1', 'bounded-2']));
    const pending = controller.proceed();
    await vi.waitFor(() => expect(canvas.releaseComposition).toHaveBeenCalledWith('bounded-2'));
    expect(canvas.stageComposition).toHaveBeenCalledTimes(2);
    expect(controller.getSnapshot().candidates.find(candidate => candidate.id === 'candidate-2')?.stagedCompositionId).toBeUndefined();
    finishRelease();
    await pending;
    expect(canvas.stageComposition).toHaveBeenCalledTimes(3);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-3' });
    expect(liveStages).toEqual(new Set(['bounded-3']));
  });
  it.each(['same intent', 'steer', 'stop'] as const)('fails closed when a deferred stage release rejects across %s', async mode => {
    const { controller, worker, canvas } = fixture();
    controller.setPace('until-complete');
    let rejectRelease!: (reason: Error) => void;
    vi.mocked(canvas.releaseComposition!).mockImplementation(id => id === 'stage-2'
      ? new Promise<void>((_resolve, reject) => { rejectRelease = reject; }) : Promise.resolve());
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'plan', requirements: ['Light', 'Details'], summary: 'Two goals.' })).mockImplementationOnce(async request => generalImageTestTurn(request, segment))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1'], ['req-2'])))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.2))).mockRejectedValueOnce(new Error('offline'))
      .mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.3)));
    await controller.start(input);
    const proceeding = controller.proceed();
    await vi.waitFor(() => expect(canvas.releaseComposition).toHaveBeenCalledWith('stage-2'));
    if (mode === 'steer') expect(controller.steer('Keep details.')).toBe('queued');
    if (mode === 'stop') controller.stop();
    rejectRelease(new Error('release failed'));
    await proceeding;
    await controller.start(input);
    expect(controller.getSnapshot().phase).toBe('failed');
    expect(canvas.stageComposition).toHaveBeenCalledTimes(2);
  });
  it('rejects unchanged native edits before critic while retaining bounded repair', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(canvas.stageComposition!).mockImplementationOnce(async ({ plan }) => ({ stagedId: 'unchanged', pixels: source, plan }));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, { kind: 'finish', outcome: 'partial', summary: 'No change.', unmet: ['Light'] }));
    await controller.start(input);
    expect(controller.getSnapshot().attempts.map(attempt => attempt.outcome)).toContain('no-change');
    expect(canvas.releaseComposition).toHaveBeenCalledWith('unchanged');
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(0);
  });
  it('stops repeated no-progress work at the existing task limits and releases all stages', async () => {
    const { controller, worker, canvas } = fixture();
    vi.mocked(canvas.stageComposition!).mockImplementation(async ({ plan }) => ({ stagedId: `stage-${vi.mocked(canvas.stageComposition!).mock.calls.length}`, pixels: pixel(30), plan }));
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, compose(0.1))).mockImplementationOnce(async request => generalImageTestTurn(request, review('reject'))).mockImplementation(async request => generalImageTestTurn(request, compose(0.1)));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: GENERAL_IMAGE_LIMITS.maxModelCalls, experiments: GENERAL_IMAGE_LIMITS.maxExperiments });
    expect(canvas.releaseComposition).toHaveBeenCalledTimes(GENERAL_IMAGE_LIMITS.maxExperiments - 1);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'critic')).toHaveLength(1);
  });
  it('feeds a text visibility refusal to a later planner without creating a stage', async () => {
    const { controller, worker, canvas } = fixture();
    const textPlan: GeneralImageProposal = { kind: 'compose', plan: { kind: 'text-behind-subject', regionId: region.id, text: 'ALPINE', color: '#ffffff', fontSize: 24, x: 0, y: 0, name: 'Headline' }, explanation: 'Add text.', requirementIds: ['req-1'] };
    vi.mocked(canvas.stageComposition!).mockResolvedValueOnce({ kind: 'refused', reason: 'text-not-visible', textVisibility: { glyphAlphaSum: 255, visibleAlphaSum: 0, visibleFraction: 0 } });
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, segment)).mockImplementationOnce(async request => generalImageTestTurn(request, textPlan)).mockImplementationOnce(generalImageTestImplementation(async () => { expect(controller.getSnapshot().activeRequirementIds).toEqual([]); return compose(0.2); })).mockImplementationOnce(async request => generalImageTestTurn(request, review('accept', ['req-1'])));
    await controller.start(input);
    expect(vi.mocked(worker.propose).mock.calls[2]![0].feedback).toContain('No text is visible');
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', attempts: [{ outcome: 'refused' }, { outcome: 'candidate' }] });
    expect(canvas.releaseComposition).not.toHaveBeenCalled();
  });
});
