import { describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageFollowupController, generalImageFollowups, pinGeneralImageFollowupWorker } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';

type DiffFailure = 'invalid-json' | 'provider-unavailable' | 'admission-refused' | null;
type Control = { failure: DiffFailure; planFailure: DiffFailure; failAfterDraft: boolean; holdDiff: Promise<void> | null };

function modelFailure(failure: Exclude<DiffFailure, null>): GeneralImageModelTurnError {
  if (failure === 'invalid-json') return new GeneralImageModelTurnError('invalid-json');
  if (failure === 'provider-unavailable') return new GeneralImageModelTurnError('model-provider-unavailable');
  return new GeneralImageModelTurnError('provider-refused', null, null, 'request-too-large');
}

/** A completed first request (one whole-photo exposure layer), then a follow-up whose diff turn fails as `failure` says. */
function followupFixture() {
  const width = 4;
  const sourceBytes = new Uint8Array(width * 4);
  for (let offset = 0; offset < sourceBytes.length; offset += 4) sourceBytes.set([60, 70, 80, 255], offset);
  const source: GeneralImageAsset = { id: 'source', name: 'photo', role: 'source', ...encodeGeneralImagePixels(width, 1, sourceBytes)! };
  const input: GeneralImageTaskInput = { goal: 'Brighten the photo', assets: [source], binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'key', sharePreviews: false, maxImageCostMicros: 0, maxModelCostMicros: 2_000_000 };
  const control: Control = { failure: null, planFailure: null, failAfterDraft: false, holdDiff: null };
  const status = { version: GENERAL_IMAGE_PROTOCOL, workerId: 'fixture', runtime: 'ready' as const, provider: 'openai' as const, model: 'fixture', providerReady: true, modelRouting: GENERAL_IMAGE_TEST_POLICY, imageService: null };
  const worker: GeneralImageWorkerPort = {
    status: vi.fn().mockResolvedValue(status),
    propose: vi.fn(async request => {
      if (request.layerProgram?.mode === 'review') {
        return generalImageTestTurn(request, { kind: 'layer-program-review', findings: [], summary: 'Done.' });
      }
      if (request.layerProgram?.mode === 'diff') {
        if (control.holdDiff) await control.holdDiff;
        if (control.failure) throw modelFailure(control.failure);
        return generalImageTestTurn(request, {
          kind: 'layer-program-diff',
          intent: [...(request.layerProgram.currentProgram?.intent ?? []), { id: 'int-warm', say: 'Warmer.', layerId: 'l-warm' }],
          queries: [], removeLayerIds: [],
          upsertPre: [{ id: 'l-warm', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 0.4 }, opacity: 1 } }],
          reframe: null, keepReframe: true, upsertPost: [], summary: 'Warmer.',
        });
      }
      if (control.planFailure) throw modelFailure(control.planFailure);
      return generalImageTestTurn(request, {
        kind: 'layer-program-plan',
        intent: [{ id: 'int-1', say: 'Brighten it.', layerId: 'l-1' }],
        queries: [],
        pre: [{ id: 'l-1', kind: 'adjust', where: { part: 'whole-photo' }, node: { type: 'exposure', params: { exposure: 1.0 }, opacity: 1 } }],
        reframe: null, post: [], summary: 'Brighten it.',
      });
    }),
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn().mockResolvedValue(undefined),
  };
  const canvas: GeneralImageCanvasPort = {
    capture: vi.fn(async () => ({ asset: source, binding: input.binding!, sourceKey: 'key' })),
    registerCanonicalRegion: vi.fn(async () => 'fixture-canonical'),
    publish: vi.fn(async publication => ({ status: 'published' as const, historyEntryId: 'entry', layerId: 'layer', form: publication.form, binding: input.binding!, sourceKey: 'new-key' })),
  };
  const owners: GeneralImageTaskController[] = [];
  let task = 0;
  const pinned = pinGeneralImageFollowupWorker(worker, status);
  const controller = createGeneralImageFollowupController(() => {
    const owner = createGeneralImageTaskController(pinned, canvas, {
      createTaskId: () => `task-${++task}`,
      yieldAfterDraft: async () => { if (control.failAfterDraft) throw new Error('Worker process exited.'); },
      createPreview: async (pixels, assetId, role) => ({ assetId, role, width: pixels.width, height: pixels.height, dataUrl: 'data:image/png;base64,AA==' }),
    });
    owners.push(owner);
    return owner;
  }, canvas, GENERAL_IMAGE_TEST_POLICY.routine.maxCostMicrosPerCall);
  return { controller, session: generalImageFollowups(controller)!, input, worker, canvas, control, owners };
}

// Not a parametric nudge (those run at 0 model calls): this needs a model diff turn.
const FOLLOW_UP = 'Add a soft vignette around the edges';
const failures = ['invalid-json', 'provider-unavailable', 'admission-refused'] as const;

/** What a person sees of the owner task at a terminal state. */
const terminal = (view: ReturnType<GeneralImageTaskController['getSnapshot']>) => ({
  phase: view.phase, terminalReason: view.terminalReason, modelRefusalCause: view.modelRefusalCause, error: view.error, summary: view.summary,
  selected: view.selectedCandidateId, candidates: view.candidates.map(candidate => `${candidate.id}:${candidate.review}`),
});

describe('a follow-up whose diff turn fails leaves the earlier draft where it was', () => {
  for (const failure of failures) {
    it(`${failure}: earlier draft stays selected, keepable and reviewed; follow-up can be sent again`, async () => {
      const f = followupFixture();
      try {
        await f.controller.start(f.input);
        const owner = f.owners.at(-1)!;
        const before = owner.getSnapshot();
        expect(before.phase).toBe('ready');
        const draftId = before.selectedCandidateId!;
        const draft = before.candidates.find(candidate => candidate.id === draftId)!;
        const verdictBefore = before.layerProgramVerdict;
        f.control.failure = failure;
        const callsBefore = vi.mocked(f.worker.propose).mock.calls.length;
        await f.session.send(FOLLOW_UP);
        const inner = owner.getSnapshot();
        const outer = f.controller.getSnapshot();
        console.log(`[followupKeep] ${failure}: calls=${vi.mocked(f.worker.propose).mock.calls.length - callsBefore} inner phase=${inner.phase} reason=${inner.terminalReason} selected=${inner.selectedCandidateId === draftId} keepCheck=${String(inner.selectedKeepCheck)} summary=${JSON.stringify(inner.summary)} error=${JSON.stringify(inner.error)} | outer phase=${outer.phase} selected=${outer.selectedCandidateId === draftId} keepCheck=${String(outer.selectedKeepCheck)} notice=${JSON.stringify(f.session.snapshot().notice)} cause=${String(f.session.snapshot().failureCause)}`);
        // The earlier draft is still the task's selected, keepable result with its verdict.
        expect(inner.phase).toBe(before.phase);
        expect(inner.terminalReason).toBe(before.terminalReason);
        expect(inner.selectedCandidateId).toBe(draftId);
        expect(inner.selectedKeepCheck).toBeUndefined();
        expect(inner.layerProgramVerdict).toEqual(verdictBefore);
        expect(inner.layerProgram?.pre).toEqual(before.layerProgram?.pre);
        expect(inner.layerProgram?.intent).toEqual(before.layerProgram?.intent);
        expect(inner.delivery).toEqual(before.delivery);
        expect(inner.error).toBeNull();
        // One plain sentence: the existing copy for the reason the change could not be made.
        expect(inner.summary).toBe({
          'invalid-json': 'The model returned an edit plan the editor could not use. Try the request again.',
          'provider-unavailable': 'The selected model was unavailable or refused the request.',
          'admission-refused': 'The request and photo were too large for the model to read in one call.',
        }[failure]);
        expect(outer.phase).toBe('ready');
        expect(outer.selectedCandidateId).toBe(draftId);
        expect(outer.selectedKeepCheck).toBeUndefined();
        // Only the refused diff turn ran, as on main: the restore makes no model call.
        expect(vi.mocked(f.worker.propose).mock.calls.length - callsBefore).toBe(1);
        // The follow-up can be sent again and lands as a new step.
        f.control.failure = null;
        await f.session.send(FOLLOW_UP);
        const retried = owner.getSnapshot();
        expect(retried.selectedCandidateId).not.toBe(draftId);
        expect(f.session.snapshot().count).toBe(2);
        // Undo returns to the earlier draft, and Keep publishes it.
        await f.session.send('undo that');
        expect(f.controller.getSnapshot().selectedCandidateId).toBe(draftId);
        await expect(f.controller.keep('human')).resolves.toMatchObject({ status: 'published' });
        expect(vi.mocked(f.canvas.publish).mock.calls[0]![0].pixels.rgbaBase64).toBe(draft.pixels.rgbaBase64);
      } finally { f.controller.dispose(); }
    });
  }
});

describe('Keep right after a failed follow-up', () => {
  it('publishes the earlier draft with no extra model call', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      const before = f.owners.at(-1)!.getSnapshot();
      const draft = before.candidates.find(candidate => candidate.id === before.selectedCandidateId)!;
      f.control.failure = 'provider-unavailable';
      await f.session.send(FOLLOW_UP);
      const calls = vi.mocked(f.worker.propose).mock.calls.length;
      const kept = await f.controller.keep('human');
      console.log(`[followupKeep] keep after failed follow-up: ${kept.status}`);
      expect(kept.status).toBe('published');
      expect(vi.mocked(f.canvas.publish).mock.calls[0]![0].pixels.rgbaBase64).toBe(draft.pixels.rgbaBase64);
      expect(vi.mocked(f.worker.propose).mock.calls.length).toBe(calls);
    } finally { f.controller.dispose(); }
  });
});

describe('failures that are not a follow-up on a delivered draft end as on main', () => {
  for (const failure of failures) {
    it(`first request ${failure}: failed, with the same reason and copy`, async () => {
      const f = followupFixture();
      try {
        f.control.planFailure = failure;
        await f.controller.start(f.input);
        const state = terminal(f.owners.at(-1)!.getSnapshot());
        console.log(`[followupKeep] first ${failure}: ${JSON.stringify(state)}`);
        expect(state).toEqual(FIRST_REQUEST_ON_MAIN[failure]);
      } finally { f.controller.dispose(); }
    });
  }

  it('a follow-up that staged its own draft and then failed ends partial, as on main', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      f.control.failAfterDraft = true;
      await f.session.send(FOLLOW_UP);
      const state = terminal(f.owners.at(-1)!.getSnapshot());
      console.log(`[followupKeep] staged-then-failed: ${JSON.stringify(state)}`);
      expect(state).toEqual(STAGED_THEN_FAILED_ON_MAIN);
    } finally { f.controller.dispose(); }
  });

  it('a follow-up stopped while its diff turn is out is still a stop', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      let release!: () => void;
      f.control.holdDiff = new Promise<void>(resolve => { release = resolve; });
      f.control.failure = 'provider-unavailable';
      const owner = f.owners.at(-1)!;
      const sent = f.session.send(FOLLOW_UP);
      await vi.waitFor(() => expect(vi.mocked(f.worker.propose).mock.calls.some(([request]) => request.layerProgram?.mode === 'diff')).toBe(true));
      f.controller.stop();
      release();
      await sent;
      const state = owner.getSnapshot();
      console.log(`[followupKeep] stopped: phase=${state.phase} reason=${state.terminalReason}`);
      expect(state.phase).toBe('stopped');
      expect(state.terminalReason).toBe('stopped');
    } finally { f.controller.dispose(); }
  });
});

// Recorded on main at 5075213c89 (the owner task after the run ends).
const FIRST_REQUEST_ON_MAIN: Record<(typeof failures)[number], ReturnType<typeof terminal>> = {
  'invalid-json': { phase: 'failed', terminalReason: 'invalid-proposal', modelRefusalCause: null, error: 'The model returned an edit plan the editor could not use. Try the request again.', summary: '', selected: null, candidates: [] },
  'provider-unavailable': { phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: null, error: 'The selected model was unavailable or refused the request.', summary: '', selected: null, candidates: [] },
  'admission-refused': { phase: 'failed', terminalReason: 'provider-unavailable', modelRefusalCause: 'request-too-large', error: 'The request and photo were too large for the model to read in one call.', summary: '', selected: null, candidates: [] },
};
const STAGED_THEN_FAILED_ON_MAIN: ReturnType<typeof terminal> = {
  phase: 'partial', terminalReason: 'provider-unavailable', modelRefusalCause: null, error: null, summary: 'This is the best draft I could make.',
  selected: 'candidate-2', candidates: ['candidate-1:accepted', 'candidate-2:pending'],
};
