import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageProposal, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_MODEL_REFUSAL_CAUSES, GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from './generalImageTaskController';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from './generalImageModelRoutingCopy';

const pixel = (r: number) => ({ width: 1, height: 1, rgbaBase64: btoa(String.fromCharCode(r, 20, 30, 255)) });
const source: GeneralImageAsset = { id: 'source', name: 'source', role: 'source', ...pixel(10) };
const edit: GeneralImageProposal = { kind: 'experiment', program: 'edit', explanation: 'Edit.' };
const finish: GeneralImageProposal = { kind: 'finish', outcome: 'partial', summary: 'Finished.', unmet: [] };
const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test-routine', providerReady: true, imageService: null, modelRouting: { ...GENERAL_IMAGE_TEST_POLICY, maxRepairCallsPerTask: 8 } } as const;
const input = { goal: 'Edit this image.', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 5_000_000 } as const;
function fixture() {
  const worker: GeneralImageWorkerPort = { status: vi.fn().mockResolvedValue(status), propose: vi.fn(), experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined) };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn().mockResolvedValue({ asset: source, binding: input.binding, sourceKey: null }), publish: vi.fn() };
  const controller = createGeneralImageTaskController(worker, canvas, { createTaskId: (() => { let n = 0; return () => `task-${++n}`; })(), createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }) });
  return { worker, controller, canvas };
}
function enqueue(worker: GeneralImageWorkerPort, ...proposals: GeneralImageProposal[]) {
  const fn = vi.mocked(worker.propose);
  for (const proposal of proposals) fn.mockImplementationOnce(async request => generalImageTestTurn(request, proposal));
}
function routes(worker: GeneralImageWorkerPort) { return vi.mocked(worker.propose).mock.calls.map(([request]) => request.routing); }

describe('model routing and reservations', () => {
  it('keeps a repair episode across inspection and returns the candidate critic to the independent critic model', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, edit,
      { kind: 'critique', verdict: 'revise', summary: 'Needs work.', issues: ['Edge.'] },
      { kind: 'inspect', views: [{ assetId: 'source', rect: { x: 0, y: 0, width: 1, height: 1 } }] }, edit,
      { kind: 'critique', verdict: 'accept', summary: 'Ready.', issues: [] });
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixel(30), report: { summary: 'First.', measurements: {} } }).mockResolvedValueOnce({ kind: 'candidate', pixels: pixel(60), report: { summary: 'Repair.', measurements: {} } });
    await controller.start(input);
    expect(routes(worker)).toEqual([
      { route: 'routine', reason: 'routine' }, { route: 'critic', reason: 'critic' },
      { route: 'repair', reason: 'candidate-revision' }, { route: 'repair', reason: 'candidate-revision' },
      { route: 'critic', reason: 'critic' },
    ]);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', modelCalls: 5, modelCostMicros: 5000, modelAllowanceMicros: 5_000_000 });
    expect(controller.getSnapshot().modelReceipts.map(receipt => receipt.route)).toEqual(['routine', 'critic', 'repair', 'repair', 'critic']);
    controller.dispose();
  });

  it('does not promote based on words alone, but routes a local execution failure to repair', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, { kind: 'plan', requirements: ['Repair the broken model and retry.'], summary: 'Failed repair.' }, edit, finish);
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 1 } });
    await controller.start(input);
    expect(routes(worker)).toEqual([{ route: 'routine', reason: 'routine' }, { route: 'routine', reason: 'routine' }, { route: 'repair', reason: 'execution-failure' }]);
    controller.dispose();
  });

  it('escalates an admitted method-proof obligation without a selected method after ordinary initial planning', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, { kind: 'plan', requirements: ['Improve appearance'], methodRequirements: [{ kind: 'method-tested', visualRequirementIndexes: [0] }], summary: 'Test the requested reusable method' }, finish);
    await controller.start(input);
    expect(routes(worker)).toEqual([{ route: 'routine', reason: 'routine' }, { route: 'repair', reason: 'method-development' }]);
    expect(vi.mocked(worker.propose).mock.calls[1]![0].requirements.some(requirement => requirement.proof?.kind === 'method-tested')).toBe(true);
    controller.dispose();
  });

  it('blocks a ninth repair dispatch without renewing the quota', async () => {
    const { worker, controller } = fixture();
    vi.mocked(worker.propose).mockImplementation(async request => generalImageTestTurn(request, request.routing.route === 'routine' ? edit : { kind: 'image-edit', prompt: 'Unadmitted service.', sourceAssetId: 'source', maskAssetId: null, explanation: 'Retry.' }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 1 } });
    await controller.start(input);
    expect(routes(worker).filter(route => route.route === 'repair')).toHaveLength(8);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: 9 });
    expect(controller.getSnapshot().summary).toBe(MODEL_COPY.repairLimit);
    controller.dispose();
  });

  it('advertises the tighter repair subquota and refuses exhaustion without switching to routine', async () => {
    const { worker, controller } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ ...status, modelRouting: { ...status.modelRouting, maxRepairCallsPerTask: 2 } });
    enqueue(worker, edit, ...Array.from({ length: 2 }, (): GeneralImageProposal => ({ kind: 'image-edit', prompt: 'Unavailable', sourceAssetId: 'source', maskAssetId: null, explanation: 'Retry' })));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 1 } });
    await controller.start(input);
    expect(vi.mocked(worker.propose).mock.calls.map(([request]) => request.remainingModelCalls)).toEqual([24, 2, 1]);
    expect(routes(worker).map(route => route.route)).toEqual(['routine', 'repair', 'repair']); expect(controller.getSnapshot().summary).toBe(MODEL_COPY.repairLimit);
    controller.dispose();
  });

  it('caps repair planning by global calls already consumed by independent criticism', async () => {
    const { worker, controller } = fixture();
    vi.mocked(worker.status).mockResolvedValue({ ...status, modelRouting: { ...status.modelRouting, maxRepairCallsPerTask: 24 } });
    enqueue(worker, { kind: 'plan', requirements: ['Improve appearance'], summary: 'One visual requirement' }, edit,
      { kind: 'critique', verdict: 'revise', summary: 'Needs work', issues: ['Edge'], metRequirementIds: [], unmetRequirementIds: ['req-1'] }, finish);
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixel(30), report: { summary: 'First', measurements: {} } });
    await controller.start(input);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'planner').map(([request]) => request.remainingModelCalls)).toEqual([24, 23, 21]);
    controller.dispose();
  });

  it('charges a malformed repair response and its correction to the same repair quota', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, edit, { kind: 'critique', verdict: 'revise', summary: 'Needs work.', issues: [] });
    vi.mocked(worker.propose).mockImplementationOnce(async request => { throw new GeneralImageModelTurnError('invalid-json', generalImageTestTurn(request, finish).receipt); });
    enqueue(worker, finish);
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixel(30), report: { summary: 'First.', measurements: {} } });
    await controller.start(input);
    expect(routes(worker).map(route => route.route)).toEqual(['routine', 'critic', 'repair', 'repair']);
    expect(vi.mocked(worker.propose).mock.calls.filter(([request]) => request.role === 'planner').map(([request]) => request.remainingModelCalls)).toEqual([24, 8, 7]);
    expect(controller.getSnapshot()).toMatchObject({ modelCalls: 4, modelCostMicros: 4000 });
    expect(controller.getSnapshot().modelReceipts).toHaveLength(4);
    controller.dispose();
  });

  it('does not dispatch after Stop at the active-request notification', async () => {
    const { worker, controller } = fixture();
    controller.subscribe(() => { if (controller.getSnapshot().activeRequest?.kind === 'planner') controller.stop(); });
    await controller.start(input);
    expect(worker.propose).not.toHaveBeenCalled();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', modelCostMicros: 21_000 });
    controller.dispose();
  });

  it('does not refund a late completed request after Stop', async () => {
    const { worker, controller } = fixture();
    let release!: (proposal: GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, await new Promise<GeneralImageProposal>(resolve => { release = resolve; })));
    const run = controller.start(input);
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    controller.stop(); release(edit); await run;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'stopped', modelCostMicros: 21_000, modelCalls: 1 });
    expect(controller.getSnapshot().modelReceipts).toHaveLength(0);
    expect(worker.experiment).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('carries the remaining allowance and prior receipts into a new task', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, finish, finish);
    await controller.start(input); controller.stop(); await controller.continueAssignment(null);
    expect(vi.mocked(worker.propose).mock.calls[1]![0].maxModelCostMicros).toBe(4_999_000);
    expect(controller.getSnapshot()).toMatchObject({ modelCostMicros: 2000, modelAllowanceMicros: 5_000_000 });
    expect(controller.getSnapshot().modelReceipts).toHaveLength(2);
    controller.dispose();
  });

  it('retains the full reservation and stops on a mismatched receipt', async () => {
    const { worker, controller } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => ({ ...generalImageTestTurn(request, edit), receipt: { ...generalImageTestTurn(request, edit).receipt, taskId: 'other' } }));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', modelCalls: 1, modelCostMicros: 21_000 });
    expect(controller.getSnapshot().modelReceipts).toHaveLength(0);
    expect(worker.experiment).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('quarantines a candidate when its critic returns a mismatched receipt', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, edit);
    vi.mocked(worker.propose).mockImplementationOnce(async request => ({ ...generalImageTestTurn(request, finish), receipt: { ...generalImageTestTurn(request, finish).receipt, taskId: 'other' } }));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixel(30), report: { summary: 'First.', measurements: {} } });
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', modelCostMicros: 22_000 });
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(controller.steer('Try again.')).toBe('refused');
    expect(worker.propose).toHaveBeenCalledTimes(2);
    controller.dispose();
  });

  it('does not use a stale local execution failure to escalate a new direction', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, edit, finish);
    let reject!: (error: Error) => void;
    vi.mocked(worker.experiment).mockImplementationOnce(() => new Promise((_, rejectResult) => { reject = rejectResult; }));
    const run = controller.start(input);
    await vi.waitFor(() => expect(worker.experiment).toHaveBeenCalledTimes(1));
    expect(controller.steer('Change direction.')).toBe('queued');
    reject(new Error('old failure')); await run;
    expect(routes(worker).map(route => route.route)).toEqual(['routine', 'routine']);
    controller.dispose();
  });

  it('refuses to refund an unknown-usage receipt below the tier ceiling', async () => {
    const { worker, controller } = fixture();
    vi.mocked(worker.propose).mockImplementationOnce(async request => ({ ...generalImageTestTurn(request, edit), receipt: { ...generalImageTestTurn(request, edit).receipt, usage: null } }));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', modelCostMicros: 21_000, modelCalls: 1 });
    expect(worker.experiment).not.toHaveBeenCalled();
    controller.dispose();
  });

  it('quarantines an invalid wire receipt during review and never retries or keeps the candidate', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, edit);
    vi.mocked(worker.propose).mockRejectedValueOnce(new GeneralImageModelTurnError('invalid-model-receipt'));
    vi.mocked(worker.experiment).mockResolvedValue({ kind: 'candidate', pixels: pixel(30), report: { summary: 'First.', measurements: {} } });
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'failed', modelCalls: 2, modelCostMicros: 22_000 });
    expect(worker.propose).toHaveBeenCalledTimes(2);
    await expect(controller.keep('human')).resolves.toEqual({ status: 'invalid' });
    expect(controller.steer('Retry.')).toBe('refused');
    controller.dispose();
  });

  it('does not quarantine a newer direction for an invalid stale wire receipt', async () => {
    const { worker, controller } = fixture();
    let reject!: (error: Error) => void;
    vi.mocked(worker.propose).mockImplementationOnce(() => new Promise((_, rejectResult) => { reject = rejectResult; })).mockImplementationOnce(async request => generalImageTestTurn(request, finish));
    const run = controller.start(input);
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    expect(controller.steer('Use a new direction.')).toBe('queued');
    reject(new GeneralImageModelTurnError('invalid-model-receipt')); await run;
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelCalls: 2, modelCostMicros: 22_000 });
    expect(routes(worker).map(route => route.route)).toEqual(['routine', 'routine']);
    expect(controller.steer('Another direction.')).toBe('started');
    controller.stop(); controller.dispose();
  });

  it.each(['model-provider-unavailable', 'provider-refused'] as const)('preserves an accepted incumbent without retry when the repair model returns %s', async reason => {
    const { worker, controller, canvas } = fixture();
    controller.setPace('until-complete');
    enqueue(worker, { kind: 'plan', requirements: ['Improve the subject.', 'Preserve the background.'], summary: 'Two requirements.' }, edit,
      { kind: 'critique', verdict: 'accept', summary: 'Subject improved.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] }, edit);
    vi.mocked(worker.propose).mockRejectedValueOnce(new GeneralImageModelTurnError(reason));
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixel(30), report: { summary: 'First.', measurements: {} } }).mockResolvedValueOnce({ kind: 'refused', diagnostic: { stage: 'execute', code: 'program-error', exceptionClass: 'ValueError', programLine: 1 } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input.binding, sourceKey: null });
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', incumbentCandidateId: 'candidate-1', selectedCandidateId: 'candidate-1', modelCalls: 5, modelCostMicros: 214_000 });
    expect(controller.getSnapshot().summary).toBe(MODEL_COPY.providerUnavailable);
    expect(routes(worker).at(-1)).toEqual({ route: 'repair', reason: 'execution-failure' });
    expect(worker.propose).toHaveBeenCalledTimes(5);
    await expect(controller.keep()).resolves.toMatchObject({ status: 'published' });
    controller.dispose();
  });

  it.each(GENERAL_IMAGE_MODEL_REFUSAL_CAUSES)('names the %s cause of a refused planner turn and clears it when work resumes', async cause => {
    const { worker, controller } = fixture();
    vi.mocked(worker.propose).mockRejectedValueOnce(new GeneralImageModelTurnError('provider-refused', null, 'operator detail', cause));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', terminalReason: 'provider-unavailable', modelRefusalCause: cause, summary: MODEL_COPY.refusal[cause] });
    expect(controller.getSnapshot().unmet).toContain(MODEL_COPY.refusal[cause]);
    expect(JSON.stringify(controller.getSnapshot())).not.toContain('operator detail');
    expect(worker.propose).toHaveBeenCalledTimes(1);
    enqueue(worker, { kind: 'finish', outcome: 'partial', summary: 'Done.', unmet: [] });
    controller.steer('Try once more.');
    expect(controller.getSnapshot().modelRefusalCause).toBeNull();
    await vi.waitFor(() => expect(vi.mocked(worker.propose).mock.calls.length).toBeGreaterThan(1));
    controller.stop(); controller.dispose();
  });

  it('keeps the general sentence and no cause when the worker names none', async () => {
    const { worker, controller } = fixture();
    vi.mocked(worker.propose).mockRejectedValueOnce(new GeneralImageModelTurnError('provider-refused'));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', modelRefusalCause: null, summary: MODEL_COPY.providerUnavailable });
    controller.dispose();
  });

  it('preserves an accepted incumbent when a later worker status reports the provider unavailable', async () => {
    const { worker, controller, canvas } = fixture();
    enqueue(worker, { kind: 'plan', requirements: ['Improve the subject.', 'Preserve the background.'], summary: 'Two requirements.' }, edit,
      { kind: 'critique', verdict: 'accept', summary: 'Subject improved.', issues: [], metRequirementIds: ['req-1'], unmetRequirementIds: ['req-2'] });
    vi.mocked(worker.experiment).mockResolvedValueOnce({ kind: 'candidate', pixels: pixel(30), report: { summary: 'First.', measurements: {} } });
    vi.mocked(canvas.publish).mockResolvedValue({ status: 'published', historyEntryId: 'history', layerId: 'layer', form: 'overlay', binding: input.binding, sourceKey: null });
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ phase: 'ready', incumbentCandidateId: 'candidate-1', canProceed: true });
    vi.mocked(worker.status).mockResolvedValueOnce({ ...status, providerReady: false });
    await controller.proceed();
    expect(controller.getSnapshot()).toMatchObject({ phase: 'partial', incumbentCandidateId: 'candidate-1', selectedCandidateId: 'candidate-1', modelCalls: 3, modelCostMicros: 3000 });
    expect(controller.getSnapshot().summary).toBe(MODEL_COPY.providerUnavailable);
    expect(worker.propose).toHaveBeenCalledTimes(3);
    await expect(controller.keep()).resolves.toMatchObject({ status: 'published' });
    controller.dispose();
  });

  it('retains uncertain spend, and does not retry a transport failure', async () => {
    const { worker, controller } = fixture();
    vi.mocked(worker.propose).mockRejectedValueOnce(new Error('Connection failed.'));
    await controller.start(input);
    expect(controller.getSnapshot()).toMatchObject({ modelCalls: 1, modelCostMicros: 21_000 });
    expect(worker.propose).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it('does not refund a stale receipt after steering and starts the new intent on routine', async () => {
    const { worker, controller } = fixture();
    let release!: (proposal: GeneralImageProposal) => void;
    vi.mocked(worker.propose).mockImplementationOnce(async request => generalImageTestTurn(request, await new Promise<GeneralImageProposal>(resolve => { release = resolve; }))).mockImplementationOnce(async request => generalImageTestTurn(request, finish));
    const run = controller.start(input);
    await vi.waitFor(() => expect(worker.propose).toHaveBeenCalledTimes(1));
    expect(controller.steer('Make it warmer.')).toBe('queued');
    release(edit); await run;
    expect(routes(worker).map(route => route.route)).toEqual(['routine', 'routine']);
    expect(controller.getSnapshot()).toMatchObject({ modelCostMicros: 22_000, modelCalls: 2 });
    expect(controller.getSnapshot().modelReceipts).toHaveLength(1);
    controller.dispose();
  });

  it('retains assignment spend on continuation and refuses a changed policy', async () => {
    const { worker, controller } = fixture();
    enqueue(worker, finish, finish);
    await controller.start(input); controller.stop();
    vi.mocked(worker.status).mockResolvedValueOnce({ ...status, modelRouting: { ...status.modelRouting, maxRepairCallsPerTask: 7 } });
    await controller.continueAssignment(null);
    expect(worker.propose).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot()).toMatchObject({ modelCostMicros: 1000, modelAllowanceMicros: 5_000_000, phase: 'failed' });
    expect(controller.getSnapshot().notice?.kind).toBe('worker-changed');
    controller.dispose();
  });
});
