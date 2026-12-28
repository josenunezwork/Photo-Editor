// @vitest-environment jsdom
import { createElement, type ComponentProps } from 'react';
import { act, cleanup, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_ASSIGNMENT_REPLY_COPY_V1 } from '@/lib/automation/agent/creativePartner/replyLine';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCandidate, type GeneralImageTaskController, type GeneralImageTaskView, type GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { undoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { GENERAL_IMAGE_COPY } from '@/ui/automation/agentRun/generalImage/generalImageCopy';
import { GENERAL_IMAGE_SEND_CARD_COPY } from '@/ui/automation/agentRun/generalImage/generalImageSendCardCopy';
import { engineFailFastGuard } from '@/ui/automation/agentRun/generalImage/engineFailFastGuard';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import type { GeneralImageTaskPanel } from '@/ui/automation/agentRun/generalImage/GeneralImageTaskPanel';
import { ONE_PICTURE_COPY } from '@/ui/automation/agentRun/generalImage/onePictureCopy';
import { useOnePictureUndo } from '@/ui/automation/agentRun/generalImage/useOnePictureUndo';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { resetAskAreaState } from './area/askAreaState';
import { ASK_COPY } from './askCopy';
import { ASK_DOCUMENT_COPY } from './host/askDocumentCopy';
import { CreativePartnerWorkspaceHost } from './host/CreativePartnerWorkspaceHost';
import { renderStrict } from './testing/renderStrict';
import '@/test/askLateModules';

// Discard keeps the engine's turn open for ten seconds so it can offer Undo. The box used to refuse every send in that
// time, so the same words typed again did nothing. Everything here is real except the engine's worker and the photo.
const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  /** One controller per engine request, in order. */
  tasks: [] as { controller: GeneralImageTaskController; finish: () => void }[],
  goals: [] as string[],
  engineLost: false,
  /** What the host knows of the engine before its panel opens. */
  worker: null as GeneralImageWorkerStatus | null,
  dispatch: vi.fn(() => ({ code: 'accepted' as const })),
  /** Changes what Ask's session says about the photo. */
  changeView: (() => undefined) as (change: object) => void,
  pair: (() => { throw new Error('unset'); }) as () => { controller: GeneralImageTaskController; status: GeneralImageWorkerStatus },
}));
const asset: GeneralImageAsset = { id: 'source', name: 'photo.png', role: 'source', ...encodeGeneralImagePixels(2, 2, new Uint8Array(16).fill(255))! };
const status = (paid: boolean): GeneralImageWorkerStatus => ({
  version: GENERAL_IMAGE_PROTOCOL, workerId: 'same-words', runtime: 'ready', provider: 'openai', model: GENERAL_IMAGE_TEST_POLICY.routine.model, providerReady: true,
  modelRouting: GENERAL_IMAGE_TEST_POLICY,
  imageService: paid ? { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' } : null,
});
vi.mock('./host/afterNextPaint', () => ({ afterNextPaint: (work: () => void) => work() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  const connected = { phase: 'connected', worker: null, needsReconnect: false }, lost = { ...connected, phase: 'interrupted' };
  let known = { ...connected, worker: null as GeneralImageWorkerStatus | null };
  const withWorker = (worker: GeneralImageWorkerStatus) => (known.worker === worker ? known : (known = { ...connected, worker }));
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: async () => {}, get: () => (mocks.engineLost ? lost : mocks.worker ? withWorker(mocks.worker) : connected) } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: mocks.createSession, sampleMergedPixels: () => null, generalImage: { capture: async () => null } };
  return { useCanvasActions: () => actions };
});
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskHost', async () => {
  const { GeneralImageTaskPanel: Panel } = await import('@/ui/automation/agentRun/generalImage/GeneralImageTaskPanel');
  return { GeneralImageTaskHost: (props: ComponentProps<typeof GeneralImageTaskPanel>) => createElement(Panel, {
    ...props, pairWorker: async () => mocks.pair(), readAsset: async () => asset,
    captureCurrentPhoto: async () => ({ binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: 'photo', asset }),
  }) };
});

const idle: GeneralImageTaskView = {
  taskId: null, assignmentId: null, step: 0, requirements: [], steps: [], source: null, canContinue: false, canProceed: false, transitionPending: false, phase: 'idle',
  pace: 'until-accepted', holdRequested: false, holdPoint: null, pendingDirection: null, activeRequest: null, startedAt: null, deadlineAt: null, tasks: [], notice: null,
  activeRequirementIds: [], intentRevision: 0, goal: '', journal: [], observations: [], candidates: [], selectedCandidateId: null, incumbentCandidateId: null, attempts: [],
  noProgressStreak: 0, question: null, summary: '', unmet: [], experiments: 0, inspections: 0, modelCalls: 0, imageCostMicros: 0, modelCostMicros: 0, modelAllowanceMicros: 1_500_000,
  modelReceipts: [], error: null,
};
const result: GeneralImageCandidate = {
  id: 'result', pixels: asset, summary: 'The beach', measurement: { changedPixels: 1, totalPixels: 4, meanAbsoluteDelta: 1, maxOutsideMaskDelta: null, opaquePixels: 4 },
  hardChecks: 'passed', review: 'accepted', reviewSummary: '', reviewRevision: 0, requirementIds: [], metRequirementIds: [],
};

function newTask() {
  let view = idle;
  const listeners = new Set<() => void>();
  const set = (next: GeneralImageTaskView) => { view = next; listeners.forEach(listener => listener()); };
  const controller = {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    start: vi.fn(async (request: { goal: string }) => { mocks.goals.push(request.goal); set({ ...idle, taskId: 'task', assignmentId: 'assignment', phase: 'planning', source: asset, goal: request.goal }); }),
    answer: vi.fn(async () => undefined), correct: vi.fn(async () => undefined), steer: vi.fn(() => 'queued' as const), withdrawDirection: vi.fn(), hold: vi.fn(() => true),
    resume: vi.fn(async () => undefined), setPace: vi.fn(), selectCandidate: vi.fn(), keep: vi.fn(async () => ({ status: 'invalid' as const })), proceed: vi.fn(async () => undefined),
    continueAssignment: vi.fn(async () => undefined), stop: vi.fn(), dispose: vi.fn(),
  } as unknown as GeneralImageTaskController;
  return { controller, finish: () => act(() => set({ ...view, phase: 'ready', candidates: [result], selectedCandidateId: result.id })) };
}

function session(): CreativePartnerCanvasSessionV1 {
  const fixture = creativeAssignmentViewFixtureV1({ brief: null });
  // No draft of Ask's own: words for the engine go as a first request, not as a correction.
  const view = { ...fixture, actions: { ...fixture.actions, steer: { ...fixture.actions.steer, enabled: false } } } as typeof fixture;
  let shown = view;
  const listeners = new Set<() => void>();
  mocks.changeView = change => act(() => { shown = { ...shown, ...change, viewRevision: shown.viewRevision + 1 } as typeof fixture; listeners.forEach(listener => listener()); });
  const client = { getView: () => shown, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, getReviewedRegions: () => null, dispatch: mocks.dispatch };
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  return {
    client, getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: {
      admission: { begin: () => null }, recovery: { getView: () => recovery, subscribe: () => () => undefined, startFresh: async () => false },
      getConsumed: () => null, install: () => false, invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null,
    },
    demonstration: createCreativePartnerDemonstrationAdapterV1({ native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined,
      reconciled: () => false, assignment: { client, host: { notify: vi.fn(), dispose: vi.fn() } } }),
    provider: { getView: () => provider, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn() },
    protection: { getView: () => protection, subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false, acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false },
    admitSource: async () => ({ code: 'admitted' }), keep: async review => ({ code: 'refused', reviewId: review.reviewId, reason: 'publication-refused' }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false, dispose: vi.fn(),
  };
}

const WORDS = 'Turn it into a watercolor painting';
const box = () => document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]')!;
const type = (words: string) => fireEvent.change(box(), { target: { value: words } });
const enter = () => fireEvent.keyDown(box(), { key: 'Enter' });
const sendButton = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
const waiting = () => document.querySelector('[data-general-image-discard-pending]');
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 80)); });
const started = () => mocks.tasks.filter(task => vi.mocked(task.controller.start).mock.calls.length > 0);

/** Ask over an open photo, paired with the engine. */
async function openAsk(paid = false) {
  mocks.pair = () => { const task = newTask(); mocks.tasks.push(task); return { controller: task.controller, status: status(paid) }; };
  generalImageSessionSetup.set({ pairingAddress: `http://127.0.0.1:48732/#${'a'.repeat(64)}`, sharePreviews: true, maxModelCostMicros: 900_000, pace: 'until-accepted',
    allowImageServices: paid, maxImageCostMicros: paid ? 1_500_000 : 0, imageServiceName: paid ? 'gemini / gemini-nano-banana-2.1' : null });
  mocks.createSession.mockResolvedValue(session());
  useEditorStore.setState({ document: createBlankDocument(4, 4, 'Photo') });
  renderStrict(createElement(EditorCommandRegistryProvider, null, createElement(TooltipProvider, null, createElement(CreativePartnerWorkspaceHost, { active: true, presentation: 'column' }))));
  await screen.findByRole('textbox', { name: ASK_COPY.initialLabel });
  await settle();
}
/** Ask sends WORDS to the engine, a result arrives and the person discards it. */
async function discardFirstResult(paid = false) {
  await openAsk(paid);
  type(WORDS);
  enter();
  if (paid) await pressSendCard();
  await waitFor(() => expect(mocks.goals).toEqual([WORDS]));
  const first = started()[0]!;
  first.finish();
  fireEvent.click(await screen.findByRole('button', { name: GENERAL_IMAGE_COPY.discardResult }));
  await waitFor(() => expect(waiting()).not.toBeNull());
  return first;
}
async function pressSendCard() {
  const send = await screen.findByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto }) as HTMLButtonElement;
  await waitFor(() => expect(send.disabled).toBe(false));
  fireEvent.click(send);
}

// The host loads the engine's panel on first use; loading it here keeps that time out of the waits below.
beforeAll(async () => { await import('@/ui/automation/agentRun/generalImage/GeneralImageTaskHost'); });
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
afterEach(() => {
  cleanup();
  mocks.tasks.length = 0;
  mocks.goals.length = 0;
  mocks.engineLost = false;
  mocks.worker = null;
  mocks.dispatch.mockClear();
  generalImageSessionSetup.clear();
  resetAskAreaState();
  useEditorStore.setState({ document: null });
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('the same words after Discard', () => {
  it.each([
    ['Enter', () => enter()],
    ['the Send button', () => fireEvent.click(sendButton())],
    ['a double Enter', () => { enter(); enter(); }],
    ['a double press of Send', () => { const button = sendButton(); fireEvent.click(button); fireEvent.click(button); }],
  ])('runs one new request by %s while Discard still offers Undo', async (_how, send) => {
    const first = await discardFirstResult();
    expect(first.controller.stop).not.toHaveBeenCalled();
    type(WORDS);
    expect(screen.queryByText(ASK_COPY.engineIdleComposer)).toBeNull();
    send();
    await waitFor(() => expect(mocks.goals).toEqual([WORDS, WORDS]));
    await settle();
    expect(mocks.goals).toEqual([WORDS, WORDS]);
    expect(started()).toHaveLength(2);
    expect(started()[1]).not.toBe(first);
    expect(first.controller.stop).toHaveBeenCalledTimes(1);
    expect(first.controller.steer).not.toHaveBeenCalled();
    expect(waiting()).toBeNull();
    expect(box().value).toBe('');
  });

  it('asks on the Send card again before anything paid starts', async () => {
    await discardFirstResult(true);
    type(WORDS);
    enter();
    const send = await screen.findByRole('button', { name: GENERAL_IMAGE_SEND_CARD_COPY.sendWithPhoto });
    await settle();
    expect(mocks.goals).toEqual([WORDS]);
    expect(send.isConnected).toBe(true);
    await pressSendCard();
    await waitFor(() => expect(mocks.goals).toEqual([WORDS, WORDS]));
  });

  it('keeps the discarded result for Undo while words are only typed', async () => {
    const first = await discardFirstResult();
    type(WORDS);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_COPY.undoDiscard }));
    expect(await screen.findByRole('button', { name: GENERAL_IMAGE_COPY.discardResult })).toBeTruthy();
    expect(first.controller.stop).not.toHaveBeenCalled();
    expect(mocks.goals).toEqual([WORDS]);
    expect(box().value).toBe(WORDS);
  });

  const undoOffered = () => screen.queryByRole('button', { name: GENERAL_IMAGE_COPY.undoDiscard });

  it.each(['keep it', 'never mind', 'Scrap that'])('says the result was discarded for "%s" and leaves Undo waiting', async words => {
    const first = await discardFirstResult(true);
    type(words);
    enter();
    fireEvent.click(sendButton());
    await settle();
    expect(first.controller.stop).not.toHaveBeenCalled();
    expect(screen.getByText(ASK_COPY.discardedResult)).toBeTruthy();
    expect(box().value).toBe(words);
    fireEvent.click(undoOffered()!);
    expect(await screen.findByRole('button', { name: GENERAL_IMAGE_COPY.discardResult })).toBeTruthy();
    expect(mocks.goals).toEqual([WORDS]);
  });

  it.each(['undo', 'Oops, wrong button. Bring it back', 'I didn’t mean to discard it'])('brings the result back for "%s", as Undo does', async words => {
    const first = await discardFirstResult(true);
    type(words);
    enter();
    expect(await screen.findByRole('button', { name: GENERAL_IMAGE_COPY.discardResult })).toBeTruthy();
    await settle();
    expect(waiting()).toBeNull();
    expect(first.controller.stop).not.toHaveBeenCalled();
    expect(mocks.goals).toEqual([WORDS]);
    expect(box().value).toBe('');
  });

  it.each([
    ['a question that is not about the photo', 'What is the weather today?', () => ASK_COPY.photoEditsOnly],
    ['a question about what Ask can do', 'what can you do?', () => CREATIVE_ASSIGNMENT_REPLY_COPY_V1.askCapabilities],
    ['an order to show the original', 'show me the original', () => ASK_COPY.photoEditsOnly],
    ['an order to the app itself', 'delete this layer', () => ASK_COPY.photoEditsOnly],
    ['a repeat with no edit to repeat', 'do the same to the others', () => ASK_DOCUMENT_COPY.noEditToRepeat],
    ['an undo with a new request behind it', 'undo that and make it warmer', () => ASK_COPY.discardedResult],
    ['an undo with a change behind "but"', 'undo that but warmer', () => ASK_COPY.discardedResult],
    ['asking for it back with a change', 'bring it back but warmer', () => ASK_COPY.discardedResult],
    ['keeping it with a change', 'keep the result but warmer', () => ASK_COPY.discardedResult],
    ['an undo that names another edit', 'undo the crop', () => ASK_COPY.discardedOtherUndo],
    ['a photo extension, which Ask only answers', 'extend the photo to the left', () => ASK_COPY.discardedExtension],
  ])('leaves Undo waiting for %s', async (_what, words, reason) => {
    const first = await discardFirstResult();
    type(words);
    enter();
    await settle();
    expect(first.controller.stop).not.toHaveBeenCalled();
    expect(undoOffered()).not.toBeNull();
    expect(screen.getByText(reason())).toBeTruthy();
    expect(box().value).toBe(words);
  });

  it('leaves Undo waiting when the engine is no longer connected', async () => {
    const first = await discardFirstResult();
    mocks.engineLost = true;
    type(WORDS);
    enter();
    await settle();
    expect(first.controller.stop).not.toHaveBeenCalled();
    expect(undoOffered()).not.toBeNull();
    expect(screen.getByText(ASK_COPY.discardedEngineLost)).toBeTruthy();
    expect(box().value).toBe(WORDS);
  });

  it.each([WORDS, 'make the glass look real'])('leaves Undo waiting while the engine is paused after three failures, for "%s"', async words => {
    const first = await discardFirstResult();
    act(() => { for (let failure = 0; failure < 3; failure += 1) engineFailFastGuard.recordFailure(); });
    try {
      type(words);
      enter();
      await settle();
      expect(first.controller.stop).not.toHaveBeenCalled();
      expect(undoOffered()).not.toBeNull();
      expect(screen.getByText(ASK_COPY.discardedEnginePaused)).toBeTruthy();
      expect(box().value).toBe(words);
      // The person's own engine words are never held by the pause, so they still go.
      type('Use the image engine to turn it into a watercolor painting');
      enter();
      await waitFor(() => expect(first.controller.stop).toHaveBeenCalledTimes(1));
    } finally { act(() => engineFailFastGuard.clear()); }
  });

  it.each(['bring back the sky', 'not that, turn it into a watercolor painting'])('still sends "%s" as a request', async words => {
    const first = await discardFirstResult();
    type(words);
    enter();
    await waitFor(() => expect(first.controller.stop).toHaveBeenCalledTimes(1));
  });

  // "Project" and "folder" are the app's own words, but these name a set of photos to edit.
  it.each(['brighten all photos in this project', 'straighten the photos in my folder'])('still takes words about a set of photos: %s', async words => {
    const before = useDocumentTabsStore.getState();
    useDocumentTabsStore.setState({ tabs: ['a', 'b'].map(id => ({ id, title: id, kind: 'document' as const, dirty: false, memoryBytes: 0, session: {} as never })) });
    try {
      const first = await discardFirstResult();
      type(words);
      enter();
      await waitFor(() => expect(first.controller.stop).toHaveBeenCalledTimes(1));
    } finally { useDocumentTabsStore.setState(before, true); }
  });

  it.each([
    ['the photo is unavailable', { sourceStatus: 'unavailable' }],
    ['Ask is still saving', { publication: 'uncertain' }],
  ])('leaves Undo waiting when %s', async (_what, change) => {
    const first = await discardFirstResult();
    mocks.changeView(change);
    type(WORDS);
    enter();
    await settle();
    expect(first.controller.stop).not.toHaveBeenCalled();
    expect(undoOffered()).not.toBeNull();
    expect(box().value).toBe(WORDS);
  });

  it.each(['   '])('leaves Undo waiting for an empty box (%j)', async words => {
    const first = await discardFirstResult();
    type('x');
    type(words);
    enter();
    await settle();
    expect(first.controller.stop).not.toHaveBeenCalled();
    expect(undoOffered()).not.toBeNull();
  });

  // The wait's refusals and Ask's ordinary send are two readings of the same words. They must agree: words that start
  // something on an ordinary send end the wait, and words that only get an answer leave it.
  it.each([
    WORDS, 'make it warmer', 'What is the weather today?', 'do the same to the others',
  ])('holds "%s" exactly when an ordinary send would start nothing', async words => {
    await openAsk();
    type(words);
    enter();
    await settle();
    const didStart = () => mocks.dispatch.mock.calls.length > 0 || document.querySelector('[data-general-image-task]') !== null;
    await waitFor(() => expect(didStart()).toBe(true), { timeout: 600 }).catch(() => undefined);
    const starts = didStart();
    cleanup();
    mocks.tasks.length = 0;
    mocks.goals.length = 0;
    const first = await discardFirstResult();
    type(words);
    enter();
    await settle();
    expect(vi.mocked(first.controller.stop).mock.calls.length > 0, document.body.textContent ?? '').toBe(starts);
  });
});

describe('a request this engine cannot make', () => {
  it('says why, and takes the next request without a way back first', async () => {
    await openAsk();
    type('Place it in a kitchen scene');
    enter();
    await screen.findByText(ONE_PICTURE_COPY.closed['no-picture']);
    expect(screen.queryByText(ASK_COPY.engineIdleComposer)).toBeNull();
    expect(mocks.goals).toEqual([]);
    type(WORDS);
    enter();
    await waitFor(() => expect(mocks.goals).toEqual([WORDS]));
    expect(box().value).toBe('');
  });
});

describe('a paid picture on offer', () => {
  const card = () => document.querySelector('[data-general-image-task]');
  const ask = async (words: string) => {
    mocks.worker = { ...status(true), directPicture: true, imageService: { provider: 'gemini', model: 'gemini-nano-banana-3', maxCostMicrosPerCall: 1_500_000, executionRevision: 'gemini-image-jpeg-v4' } };
    await openAsk(true);
    type(words);
    enter();
    await settle();
  };

  it('opens its card for what only a new picture can show', async () => {
    await ask('remove the lamp');
    expect(card()).not.toBeNull();
    expect(mocks.dispatch).not.toHaveBeenCalled();
  });

  it.each([
    ...['take the color out', 'put it in a folder'].map(words => [words, ASK_COPY.clarification(words)] as const),
    // A place Ask cannot find by itself is marked by the person, with no paid picture in between.
    ['make the red darker', `${CREATIVE_ASSIGNMENT_REPLY_COPY_V1.dragOverPart('the red')}.`] as const,
    ...['do you delete my photos?', 'you removed the wrong lamp'].map(words => [words, ASK_COPY.photoEditsOnly] as const),
    ['delete this layer', CREATIVE_ASSIGNMENT_REPLY_COPY_V1.nearestLayer] as const,
  ])('stays closed for "%s", which Ask answers for nothing', async (words, answer) => {
    await ask(words);
    expect(screen.getAllByText(answer)).not.toHaveLength(0);
    expect(card()).toBeNull();
    expect(mocks.goals).toEqual([]);
  });

  it('after closing a paid Send card with Back to Ask, the next plain wish runs on this device', async () => {
    await ask('remove the lamp');
    expect(card()).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: GENERAL_IMAGE_COPY.backToAsk }));
    await waitFor(() => expect(card()).toBeNull());
    mocks.dispatch.mockClear();
    type('make it brighter');
    enter();
    await waitFor(() => expect(mocks.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'submit', text: 'make it brighter' })));
    expect(card()).toBeNull();
    expect(mocks.goals).toEqual([]);
  });
});

describe('Undo over one picture that waits for Keep', () => {
  it('takes back that picture and not the edit below it, and Redo returns it while its Discard can be undone', () => {
    useEditorStore.setState({ document: createBlankDocument(4, 4, 'Photo') });
    act(() => useEditorStore.getState().addLayer());
    let offersUndo = false;
    const takeBack = vi.fn(() => { offersUndo = true; return true; }), bringBack = vi.fn();
    const { rerender } = renderHook((at: { picture: string | null; discarded: boolean }) => useOnePictureUndo({ ...at, takeBack, bringBack, canReturn: () => offersUndo }),
      { initialProps: { picture: 'task' as string | null, discarded: false } });
    // Where the focus is when the picture arrives; the photo's own keys stop there.
    const ask = document.body.appendChild(document.createElement('div'));
    ask.setAttribute('data-automation-workspace-host', 'true');
    expect(fireEvent.keyDown(ask, { key: 'z', metaKey: true })).toBe(false);
    expect(takeBack).toHaveBeenCalledTimes(1);
    rerender({ picture: null, discarded: true });
    expect(undoCanvasDraft()).toBe(false);
    expect(fireEvent.keyDown(ask, { key: 'z', metaKey: true, shiftKey: true })).toBe(false);
    expect(bringBack).toHaveBeenCalledTimes(1);
    // Back on the photo, then another photo opens: its Undo is its own.
    rerender({ picture: 'task', discarded: false });
    rerender({ picture: null, discarded: false });
    expect(undoCanvasDraft()).toBe(false);
    expect(takeBack).toHaveBeenCalledTimes(1);
    ask.remove();
  });
});
