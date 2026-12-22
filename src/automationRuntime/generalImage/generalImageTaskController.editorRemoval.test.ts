import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageWorkerPort, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { createGeneralImageTaskController } from './generalImageTaskController';
import type { GeneralImageTaskControllerOptions } from './generalImageTaskOptions';
import { describePendingPaidAction, screenControllerPaidOptions } from '@/lib/automation/generalImage/paidActionDisclosure';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import { createGeneralImageFollowupController, generalImageFollowups } from './generalImageFollowupController';
import { REGIONAL_1K_RESERVATION_MICROS } from './imageRouteAvailability';
import * as flowModule from './layerProgramFlow';
import * as workerSources from './generalImageProgramWorkerSources';

// The paired `npm run engine` image service: Gemini at its $0.50 configured per-call ceiling.
const gemini = { provider: 'gemini', model: 'gemini-nano-banana-2.1', executionRevision: 'gemini-image-jpeg-full-frame-auto-v4', maxCostMicrosPerCall: 500_000 };
const SIZE = 32;

type Dispatch = Parameters<typeof workerSources.createGeneralImageProgramWorkerSources>[1]['dispatchGenerativeSource'];

/** The editor's task shape (GeneralImageTaskHost): the follow-up controller around a task controller with local variants. */
function editorTask(maxImageCostMicros: number, options: GeneralImageTaskControllerOptions = {}, spendLedger?: GeneralImageWorkerPort['spendLedger']) {
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(SIZE, SIZE, new Uint8Array(SIZE * SIZE * 4).fill(120))! };
  const status: GeneralImageWorkerStatus = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'engine', runtime: 'ready', provider: 'openai', model: 'fixture',
    providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: gemini, layerProgram: true, layerSources: ['remove-mark', 'donor', 'lama'] };
  const imageEdit = vi.fn<GeneralImageWorkerPort['imageEdit']>(async () => ({
    pixels: encodeGeneralImagePixels(SIZE, SIZE, new Uint8Array(SIZE * SIZE * 4).fill(110))!,
    summary: 'Removed.', measurements: {}, chargedMicros: 45_000, costStatus: 'reported',
  }) as unknown as Awaited<ReturnType<GeneralImageWorkerPort['imageEdit']>>);
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status),
    propose: vi.fn(async request => request.layerProgram?.mode === 'review'
      ? generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' })
      : request.layerProgram?.mode === 'diff'
        ? generalImageTestTurn(request, { kind: 'layer-program-cannot-meet', layerId: 'l-1', reason: 'No diff.', deliverBestDraft: true, summary: 'No diff.' })
        : generalImageTestTurn(request, { kind: 'layer-program-plan', intent: [{ id: 'int-1', say: 'Brighten.', layerId: 'l-1' }], queries: [],
          pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1 }, opacity: 1 } }],
          reframe: null, post: [], summary: 'Brighten.' })),
    experiment: vi.fn(), imageEdit, cancel: vi.fn().mockResolvedValue(undefined),
    ...(spendLedger ? { spendLedger } : {}),
  };
  const binding = { documentId: 'doc', revision: 1, generation: 1 };
  const canvas: GeneralImageCanvasPort = { capture: vi.fn(async () => ({ asset: source, binding, sourceKey: 'k' })), publish: vi.fn() };
  let task = 0;
  const controller = createGeneralImageFollowupController(() => createGeneralImageTaskController(worker, canvas, {
    createTaskId: () => `task-${++task}`,
    includeLocalVariants: true,
    allowSharedGroundingQuestion: true,
    ...options,
    createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
  }), canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  onTestFinished(() => controller.dispose());
  const start = () => controller.start({ goal: 'Remove the white charging cable', assets: [source], binding, sourceKey: 'k',
    candidateCount: 1, sharePreviews: true, maxImageCostMicros, maxModelCostMicros: 1_500_000 });
  return { controller, session: () => generalImageFollowups(controller)!, start, imageEdit };
}

/** One crop-only removal patch over a 6×6 matte, as the regional repair route sends it. */
async function regionalRemoval(dispatch: Dispatch, secondTry = false) {
  const side = 6;
  const alpha = new Uint8Array(side * side).fill(255);
  const rgbCrop = { width: side, height: side, data: new Uint8Array(side * side * 4).fill(120), roi: { x: 12, y: 12, width: side, height: side } };
  try {
    await dispatch({ prompt: 'Remove the cable.', refs: [], cropOnly: true, patchKind: 'remove', rgbCrop, alpha, ring: new Uint8Array(side * side), ...(secondTry ? { nearMiss: true as const } : {}) }, null, null);
    return 'sent';
  } catch {
    return 'refused-or-failed';
  }
}

describe('editor removal: the paid regional route after a turn that used its one paid call', () => {
  it('stays offered for the next turn while the finished turn could not make a second call, with caps unchanged', async () => {
    let dispatch: Dispatch | null = null;
    const realSources = workerSources.createGeneralImageProgramWorkerSources;
    const sourcesSpy = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((worker, ports) => {
      dispatch = ports.dispatchGenerativeSource;
      return realSources(worker, ports);
    });
    const f = editorTask(2_000_000);
    const inTurn: { routeAfterPaidCall?: boolean; secondCall?: string } = {};
    const instructions: (string | null | undefined)[] = [];
    const run = flowModule.runLayerProgramFlow;
    const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(async input => {
      if (input.steerDirection) instructions.push(input.regionalRepairInstruction);
      else if (dispatch && f.imageEdit.mock.calls.length === 0) {
        await regionalRemoval(dispatch);
        inTurn.routeAfterPaidCall = f.session().snapshot().imageRouteAvailable;
        inTurn.secondCall = await regionalRemoval(dispatch);
      }
      return run(input);
    });
    onTestFinished(() => { sourcesSpy.mockRestore(); flowSpy.mockRestore(); });

    await f.start();
    // Turn 1: exactly one regional call at the regional reservation, and no second call inside the same turn.
    expect(f.imageEdit).toHaveBeenCalledTimes(1);
    expect(f.imageEdit.mock.calls[0]![0]).toMatchObject({ maxCostMicros: REGIONAL_1K_RESERVATION_MICROS, mask: expect.objectContaining({ role: 'mask' }) });
    expect(inTurn).toEqual({ routeAfterPaidCall: false, secondCall: 'refused-or-failed' });
    // $1.955 of $2.00 is left: the next turn's regional call fits, so the follow-up offer shows.
    expect(f.controller.getSnapshot().imageCostMicros).toBe(45_000);
    expect(f.session().snapshot().imageRouteAvailable).toBe(true);
    await f.session().send('Preserve surrounding texture');
    expect(instructions).toEqual(['Preserve surrounding texture']);
  });

  it.each([
    ['consent off', 0],
    ['less than one regional call left', REGIONAL_1K_RESERVATION_MICROS - 1],
  ] as const)('stays closed with %s', async (_name, allowance) => {
    const f = editorTask(allowance);
    await f.start();
    expect(f.session().snapshot().imageRouteAvailable).toBe(false);
    expect(f.imageEdit).not.toHaveBeenCalled();
  });
});

describe('editor removal: the second try shown at Start, through the real controller, program task and ledger', () => {
  const usage = { textInputTokens: 126, imageInputTokens: 2240, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 0 };
  /** Drives the flow's own ports in the first turn: what they answer after the first call, and what each further call does. */
  async function turn(options: GeneralImageTaskControllerOptions, first: 'picture' | 'empty' | 'timeout' | 'refused' | 'overbilled' | 'overbilled-block' | 'picture-bound' | 'refused-bound' = 'picture', allowance = 2_000_000,
    spendLedger?: GeneralImageWorkerPort['spendLedger']) {
    let dispatch: Dispatch | null = null;
    const realSources = workerSources.createGeneralImageProgramWorkerSources;
    const sourcesSpy = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((worker, ports) => {
      dispatch = ports.dispatchGenerativeSource;
      return realSources(worker, ports);
    });
    const f = editorTask(allowance, options, spendLedger);
    if (first === 'picture-bound') {
      const picture = await f.imageEdit({} as never, new AbortController().signal);
      f.imageEdit.mockClear();
      f.imageEdit.mockImplementationOnce(async request => ({ ...picture, chargedMicros: request.maxCostMicros, costStatus: 'upper-bound' }));
    } else if (first !== 'picture') f.imageEdit.mockImplementationOnce(async request => {
      if (first === 'refused-bound') {
        throw new GeneralImageImageServiceError('invalid', 'sent', undefined, 'overlay-structure-changed', { chargedMicros: request.maxCostMicros, costStatus: 'upper-bound', reservedMicros: request.maxCostMicros });
      }
      if (first === 'refused' || first === 'overbilled' || first === 'overbilled-block') {
        throw new GeneralImageImageServiceError('invalid', 'sent', undefined, first === 'overbilled-block' ? undefined : 'overlay-structure-changed',
          { chargedMicros: first === 'refused' ? 40_000 : request.maxCostMicros + 1, costStatus: 'actual', reservedMicros: request.maxCostMicros });
      }
      throw first === 'timeout' ? new GeneralImageImageServiceError('unknown', 'unknown')
        : new GeneralImageImageServiceError('invalid', 'sent', { revision: 'general-image-response-diagnostic-v1', reason: 'response-envelope', finishReason: 'INCOMPLETE' }, undefined,
          { chargedMicros: 2_000, costStatus: 'actual', reservedMicros: request.maxCostMicros, usage });
    });
    const seen: { ordinary?: boolean; secondTry?: boolean; second?: string; third?: string; unmarked?: string } = {};
    const run = flowModule.runLayerProgramFlow;
    const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(async input => {
      if (dispatch && f.imageEdit.mock.calls.length === 0) {
        await regionalRemoval(dispatch);
        seen.ordinary = input.maySendAnotherPaidCall?.();
        seen.secondTry = input.mayRefineNearMiss?.();
        seen.unmarked = await regionalRemoval(dispatch);
        seen.second = await regionalRemoval(dispatch, true);
        seen.third = await regionalRemoval(dispatch, true);
      }
      return run(input);
    });
    onTestFinished(() => { sourcesSpy.mockRestore(); flowSpy.mockRestore(); });
    const shown = describePendingPaidAction({ entry: 'start', allowImageServices: true, perImageMicros: gemini.maxCostMicrosPerCall,
      maxCallHoldMicros: gemini.maxCostMicrosPerCall, view: f.controller.getSnapshot(), remainingAllowanceMicros: allowance });
    await f.start();
    const held = f.imageEdit.mock.calls.reduce((sum, [request]) => sum + request.maxCostMicros, 0);
    expect(f.imageEdit.mock.calls.length).toBeLessThanOrEqual(shown.tries ?? shown.images);
    expect(held).toBeLessThanOrEqual(shown.heldMicros);
    return { seen, shown, calls: f.imageEdit.mock.calls.length, held, routeOpen: f.session().snapshot().imageRouteAvailable };
  }

  it('built as the screens build it: two tries are shown and the second try is open once the first picture came back', async () => {
    const { seen, shown, calls } = await turn(screenControllerPaidOptions());
    expect(shown).toMatchObject({ images: 1, tries: 2, heldMicros: 700_000 });
    expect(seen).toEqual({ ordinary: false, secondTry: true, unmarked: 'refused-or-failed', second: 'sent', third: 'refused-or-failed' });
    expect(calls).toBe(2);
  });

  it('an empty first reply is retried once and that retry is the second try: no third call', async () => {
    const { seen, calls } = await turn(screenControllerPaidOptions(), 'empty');
    expect(calls).toBe(2);
    expect(seen).toMatchObject({ secondTry: false, second: 'refused-or-failed' });
  });

  it('a refused first picture opens the second try; one billed above its hold closes the service instead', async () => {
    expect((await turn(screenControllerPaidOptions(), 'refused')).seen).toMatchObject({ secondTry: true, second: 'sent', third: 'refused-or-failed' });
    for (const first of ['overbilled', 'overbilled-block'] as const) {
      const { seen, calls, routeOpen } = await turn(screenControllerPaidOptions(), first);
      expect(calls, first).toBe(1);
      expect(seen, first).toMatchObject({ ordinary: false, secondTry: false, second: 'refused-or-failed' });
      expect(routeOpen, first).toBe(false);
    }
  });

  it("the worker's own ledger is read before the second try: a late bill above the hold, or no answer, sends nothing", async () => {
    for (const late of ['overage', 'within', 'fails'] as const) {
      let answered = 0;
      const ledger = vi.fn<NonNullable<GeneralImageWorkerPort['spendLedger']>>(async assignmentId => {
        // The controller's own reads after the call are slow; the bill is known only when they answer.
        await new Promise(done => setTimeout(done, 30));
        answered += 1;
        if (late === 'fails' && answered > 1) throw new Error('The engine did not answer.');
        const charged = late === 'overage' ? 390_000 : 40_000;
        return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready', unconfirmed: [], assignment: answered === 1 ? null : { assignmentId: assignmentId!, allowanceMicros: 2_000_000, settledMicros: charged,
          heldMicros: 0, unconfirmedMicros: 0, remainingMicros: 2_000_000 - charged, calls: [{ reservationId: 'r1', assignmentId: assignmentId!, taskId: 'task-1',
            status: 'settled', reservedMicros: REGIONAL_1K_RESERVATION_MICROS, chargedMicros: charged, costStatus: 'actual', heldAt: 1 }] } };
      });
      const { seen, calls } = await turn(screenControllerPaidOptions(), 'refused', 2_000_000, ledger);
      expect(seen.second, late).toBe(late === 'within' ? 'sent' : 'refused-or-failed');
      expect(calls, late).toBe(late === 'within' ? 2 : 1);
    }
  });

  type LedgerCall = NonNullable<Awaited<ReturnType<NonNullable<GeneralImageWorkerPort['spendLedger']>>>['assignment']>['calls'][number];
  /** The worker's ledger after the first call, as `call` and `left` describe it; `gate` holds back every answer after the first. */
  const ledgerOf = (call: Partial<LedgerCall> = {}, left: Partial<Record<'remainingMicros' | 'remainingImageMicros', number>> = {}, gate?: () => Promise<void>) => {
    let read = false;
    return vi.fn<NonNullable<GeneralImageWorkerPort['spendLedger']>>(async assignmentId => {
      const before = !read;
      read = true;
      if (!before) await gate?.();
      return { version: GENERAL_IMAGE_PROTOCOL, ledgerState: 'ready', unconfirmed: [], assignment: before ? null : { assignmentId: assignmentId!, allowanceMicros: 2_000_000,
        settledMicros: 40_000, heldMicros: 0, unconfirmedMicros: 0, remainingMicros: 1_960_000, ...left, calls: [{ reservationId: 'r1', assignmentId: assignmentId!, taskId: 'task-1',
          status: 'settled', reservedMicros: REGIONAL_1K_RESERVATION_MICROS, chargedMicros: 40_000, costStatus: 'actual', heldAt: 1, ...call }] } };
    });
  };
  const second = async (ledger: ReturnType<typeof ledgerOf>) => (await turn(screenControllerPaidOptions(), 'refused', 2_000_000, ledger)).calls;

  it('the second try needs its whole hold left in the shared allowance and in its image part', async () => {
    const hold = REGIONAL_1K_RESERVATION_MICROS;
    expect(await second(ledgerOf({}, { remainingMicros: hold, remainingImageMicros: hold }))).toBe(2);
    expect(await second(ledgerOf({}, { remainingMicros: hold - 1 }))).toBe(1);
    expect(await second(ledgerOf({}, { remainingImageMicros: hold - 1 }))).toBe(1);
  });

  it('the second try needs a settled first call at a known bill', async () => {
    expect(await second(ledgerOf({ status: 'held', chargedMicros: undefined, costStatus: undefined }))).toBe(1);
    expect(await second(ledgerOf({ status: 'unconfirmed', chargedMicros: undefined, costStatus: undefined }))).toBe(1);
    expect(await second(ledgerOf({ costStatus: 'upper-bound' }))).toBe(1);
    expect(await second(ledgerOf({ estimated: true }))).toBe(1);
  });

  it('a first reply whose bill is only an upper bound opens no second try, with or without a worker ledger', async () => {
    for (const first of ['picture-bound', 'refused-bound'] as const) {
      const { seen, calls } = await turn(screenControllerPaidOptions(), first);
      expect(calls, first).toBe(1);
      expect(seen, first).toMatchObject({ secondTry: false, second: 'refused-or-failed' });
    }
  });

  /** A first refused picture, then a second try that waits on a ledger that answers only when `release` is called. */
  async function waitingSecondTry(during: (task: ReturnType<typeof editorTask>, release: () => void) => Promise<void> | void) {
    let release = (): void => undefined;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let dispatch: Dispatch | null = null;
    const realSources = workerSources.createGeneralImageProgramWorkerSources;
    const sourcesSpy = vi.spyOn(workerSources, 'createGeneralImageProgramWorkerSources').mockImplementation((worker, ports) => {
      dispatch = ports.dispatchGenerativeSource;
      return realSources(worker, ports);
    });
    const f = editorTask(2_000_000, screenControllerPaidOptions(), ledgerOf({}, {}, () => gate));
    f.imageEdit.mockImplementationOnce(async request => {
      throw new GeneralImageImageServiceError('invalid', 'sent', undefined, 'overlay-structure-changed', { chargedMicros: 40_000, costStatus: 'actual', reservedMicros: request.maxCostMicros });
    });
    const run = flowModule.runLayerProgramFlow;
    let outcome = 'pending';
    const flowSpy = vi.spyOn(flowModule, 'runLayerProgramFlow').mockImplementation(async input => {
      if (dispatch && f.imageEdit.mock.calls.length === 0) {
        await regionalRemoval(dispatch);
        const trying = regionalRemoval(dispatch, true).then(value => { outcome = value; });
        await during(f, release);
        await trying;
      }
      return run(input);
    });
    onTestFinished(() => { sourcesSpy.mockRestore(); flowSpy.mockRestore(); });
    await f.start();
    return { f, outcome: () => outcome };
  }

  it.each(['the ledger answers', 'the ledger never answers'] as const)('Stop while the second try waits and %s: nothing is sent and the task stays stopped', async answer => {
    const { f, outcome } = await waitingSecondTry(async (task, release) => {
      await Promise.resolve();
      task.controller.stop();
      if (answer === 'the ledger answers') release();
    });
    await vi.waitFor(() => expect(outcome()).toBe('refused-or-failed'));
    await new Promise(done => setTimeout(done, 20));
    expect(f.imageEdit).toHaveBeenCalledTimes(1);
    const stopped = f.controller.getSnapshot();
    expect(stopped).toMatchObject({ phase: 'stopped', terminalReason: 'stopped', canContinue: true });
    expect(stopped.stopSettlement).not.toBeNull();
    f.controller.stop();
    expect(f.controller.getSnapshot()).toMatchObject({ phase: 'stopped', canContinue: true });
  });

  it('a ledger that does not answer within ten seconds sends no second try', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    onTestFinished(() => { vi.useRealTimers(); });
    const { f, outcome } = await waitingSecondTry(async () => { await vi.advanceTimersByTimeAsync(10_500); });
    expect(outcome()).toBe('refused-or-failed');
    expect(f.imageEdit).toHaveBeenCalledTimes(1);
  }, 15_000);

  it('a first call that never answered opens no second try', async () => {
    const { seen, calls } = await turn(screenControllerPaidOptions(), 'timeout');
    expect(calls).toBe(1);
    expect(seen).toMatchObject({ secondTry: false, second: 'refused-or-failed' });
  });

  it('a turn shown as one call sends one call', async () => {
    for (const options of [{}, screenControllerPaidOptions({ oneCall: true })]) {
      const { seen, calls } = await turn(options);
      expect(calls).toBe(1);
      expect(seen).toMatchObject({ secondTry: false, second: 'refused-or-failed' });
    }
  });
});
