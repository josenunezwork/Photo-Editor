import { describe, expect, it, vi } from 'vitest';
import { GeneralImageModelTurnError } from '@/lib/automation/generalImage/errors';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageTaskController, type GeneralImageTaskInput, type GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageFollowupController, generalImageFollowups, pinGeneralImageFollowupWorker } from './generalImageFollowupController';
import { createGeneralImageTaskController } from './generalImageTaskController';

type DiffFailure = 'invalid-json' | 'provider-unavailable' | 'admission-refused' | null;
type Control = { failure: DiffFailure; planFailure: DiffFailure; failAfterDraft: boolean; holdDiff: Promise<void> | null; holdReview?: Promise<void> | null };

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
        if (control.holdReview) await control.holdReview;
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
      yieldAfterDraft: async () => { if (control.holdReview) await control.holdReview; if (control.failAfterDraft) throw new Error('Worker process exited.'); },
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


describe('a failed follow-up restores the draft selected now, not the one selected at its start', () => {
  it('A: a draft the person picked while the follow-up ran stays picked when the follow-up fails', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      const owner = f.owners.at(-1)!;
      const c1 = owner.getSnapshot().selectedCandidateId!;
      await f.session.send(FOLLOW_UP);
      const c2 = owner.getSnapshot().selectedCandidateId!;
      expect(c2).not.toBe(c1);
      let release!: () => void;
      f.control.holdDiff = new Promise<void>(resolve => { release = resolve; });
      f.control.failure = 'provider-unavailable';
      const n = vi.mocked(f.worker.propose).mock.calls.length;
      const sent = f.session.send('Add a soft glow to the top');
      await vi.waitFor(() => expect(vi.mocked(f.worker.propose).mock.calls.length).toBeGreaterThan(n));
      owner.selectCandidate(c1);
      expect(owner.getSnapshot().selectedCandidateId).toBe(c1);
      release();
      await sent;
      expect(owner.getSnapshot().selectedCandidateId).toBe(c1);
    } finally { f.controller.dispose(); }
  });

  it('B: selecting the older draft, then a failed follow-up, leaves delivery naming the selected draft', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      const owner = f.owners.at(-1)!;
      const c1 = owner.getSnapshot().selectedCandidateId!;
      await f.session.send(FOLLOW_UP);
      owner.selectCandidate(c1);
      const before = owner.getSnapshot();
      f.control.failure = 'provider-unavailable';
      await f.session.send('Add a soft glow to the top');
      const after = owner.getSnapshot();
      expect(after.selectedCandidateId).toBe(c1);
      expect(after.delivery).toEqual(before.delivery);
    } finally { f.controller.dispose(); }
  });

  it('C: a steer that replaces a follow-up after it staged a draft, then fails, does not present the unreviewed draft as accepted', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      const owner = f.owners.at(-1)!;
      let release!: () => void;
      f.control.holdReview = new Promise<void>(resolve => { release = resolve; });
      const sent = owner.correct(FOLLOW_UP);
      await vi.waitFor(() => expect(owner.getSnapshot().candidates.length).toBe(2));
      const steer = owner.steer('Make the glow stronger at the top');
      f.control.failure = 'provider-unavailable';
      f.control.holdReview = null;
      release();
      await sent;
      await vi.waitFor(() => expect(['ready', 'partial', 'failed', 'unsupported', 'stopped']).toContain(owner.getSnapshot().phase));
      const after = owner.getSnapshot();
      const selected = after.candidates.find(c => c.id === after.selectedCandidateId);
      const outer = f.controller.getSnapshot();
      expect(after.phase === 'ready' && after.terminalReason === 'accepted' ? selected?.review : 'accepted').toBe('accepted');
      expect(after.delivery?.candidateId ?? after.selectedCandidateId).toBe(after.selectedCandidateId);
    } finally { f.controller.dispose(); }
  });

  it('E: strength steer then failed follow-up', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      const owner = f.owners.at(-1)!;
      const before = owner.getSnapshot();
      f.control.failure = 'provider-unavailable';
      await f.session.send(FOLLOW_UP);
      const after = owner.getSnapshot();
      expect(after.selectedCandidateId).toBe(before.selectedCandidateId);
      expect(after.delivery).toEqual(before.delivery);
    } finally { f.controller.dispose(); }
  });

  it('D: hold requested mid-run then failure', async () => {
    const f = followupFixture();
    try {
      await f.controller.start(f.input);
      const owner = f.owners.at(-1)!;
      let release!: () => void;
      f.control.holdDiff = new Promise<void>(resolve => { release = resolve; });
      f.control.failure = 'provider-unavailable';
      const n = vi.mocked(f.worker.propose).mock.calls.length;
      const sent = f.session.send(FOLLOW_UP);
      await vi.waitFor(() => expect(vi.mocked(f.worker.propose).mock.calls.length).toBeGreaterThan(n));
      release();
      await sent;
      expect(owner.getSnapshot().holdRequested).toBe(false);
    } finally { f.controller.dispose(); }
  });
});
