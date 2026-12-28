// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForWitness, useEditorStore } from '@/state/editorStore';
import { canvasDraftRedoLabel, redoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_HOST_WIRE_COPY } from './askHostWireCopy';
import { ASK_KEPT_PILL_COPY } from '@/ui/automation/agentRun/creative/partner/askKeptPillCopy';
import { ASK_STEP_COPY } from '@/ui/automation/agentRun/creative/partner/askStepCopy';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';
import '@/test/askLateModules';

const effects = vi.hoisted(() => ({ createSession: vi.fn() }));
// The hold on a control that has just changed meaning has its own tests (AskSwapHold); here each press comes at once.
vi.mock('@/ui/primitives/startHeldAfterStop', async original => ({ ...await original<object>(), useHeldAfterSwap: () => false }));

vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/automation/agentRun/generalImage/generalImageConnection')>();
  return { ...actual, probeEngineOnAskOpen: async () => {}, generalImageConnection: { ...actual.generalImageConnection, discover: vi.fn(async () => {}) } };
});
vi.mock('@/ui/canvas/CanvasActionsContext', () => {
  const actions = { createCreativePartnerSession: effects.createSession, sampleMergedPixels: () => null, generalImage: { capture: vi.fn(async () => null) } };
  return { useCanvasActions: () => actions };
});
vi.mock('@/ui/automation/agentRun/generalImage/GeneralImageTaskEntry', () => ({ GeneralImageTaskEntry: () => null }));
vi.mock('@/lib/automation/generalImage/pixelPreparationClient', () => ({ canPreparePixelsInWorker: () => false }));

beforeAll(() => preloadAskOpenSurfaces());
beforeEach(() => {
  // The thread's quiet Keep and Undo words are drawn in Pro as in Essentials; Pro keeps this file off Essentials' tour.
  useEditorStore.setState({ experienceMode: 'pro' });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(document, 'hasFocus').mockReturnValue(true);
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockImplementation(function (this: HTMLElement) {
    return (this.isConnected && !this.closest('[hidden]') ? [new DOMRect(0, 0, 100, 40)] : []) as unknown as DOMRectList;
  });
});
afterEach(() => {
  cleanup();
  useEditorStore.setState({ document: null, experienceMode: 'essentials' });
  useEditorStore.getState().clearHistory();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

/** The canvas's Keep: one native History command, as the real canvas publishes it. */
function commitKeepCommand() {
  const state = useEditorStore.getState();
  const before = state.document!;
  const layer = createRasterLayer({ name: 'Ask edit', width: before.width, height: before.height });
  const command = commandPublishedForWitness(state.commitDocumentChange('Ask edit', before, { ...before, layers: [...before.layers, layer], activeLayerId: layer.id }));
  if (!command) throw new Error('Test Keep did not publish.');
  return command;
}

/** A resource-only Keep (like on-device spot removal): bumps revision without replacing layers. */
function commitResourceKeepCommand() {
  const state = useEditorStore.getState();
  const command = commandPublishedForWitness(state.commitCompletedResourceCommand('Ask spot', () => {}, () => {}));
  if (!command) throw new Error('Test resource Keep did not publish.');
  return command;
}

/**
 * A session that answers as the real canvas does: any change to the photo it did not publish itself (an Undo, a Redo)
 * leaves its source changed while retaining any unkept draft until dismissed or reconciled, and only admission makes it current again.
 */
async function liveSession(drafted = true, commit: () => ReturnType<typeof commitKeepCommand> = commitKeepCommand) {
  const restores = { on: false };
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  let view: CreativeAssignmentViewV1 = drafted ? checked : { ...checked, currentDraft: null, displayedFrame: null, publicationReview: null,
    reply: null, presentation: 'live-document' };
  const listeners = new Set<() => void>();
  const publish = (next: CreativeAssignmentViewV1) => { view = { ...next, viewRevision: view.viewRevision + 1 }; for (const listener of [...listeners]) listener(); };
  let publishing = false;
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (publishing || !previous.document || next.document === previous.document || !view.source) return;
    publish({ ...view, sourceStatus: 'changed', publication: 'none', displayedFrame: null, publicationReview: null,
      actions: { ...view.actions, 'reconcile-source': { enabled: true } },
      presentation: 'live-document', refusal: 'stale-source', announcement: { id: `changed-${view.viewRevision}`, code: 'source-changed' } });
  });
  // Words sent draft on the next task, as the device's quick edits answer.
  const dispatch = vi.fn((input: { type: string; text?: string }) => {
    if (input.type === 'dismiss-preview') {
      publish({ ...view, currentDraft: null, displayedFrame: null, publicationReview: null, presentation: 'live-document' });
      return { code: 'accepted' as const };
    }
    const words = input.text;
    if ((input.type === 'submit' || input.type === 'steer') && words) {
      publish({ ...view, execution: 'interpreting' });
      setTimeout(() => publish({ ...checked, publication: 'none', reply: { kind: 'draft', text: `${words[0]!.toUpperCase()}${words.slice(1)}.`, parts: [] },
        announcement: { id: `drafted-${view.viewRevision}`, code: 'draft-ready' } }));
    }
    return { code: 'accepted' as const };
  });
  const client = { getView: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getReviewedRegions: () => null, dispatch };
  const admitSource = vi.fn<CreativePartnerCanvasSessionV1['admitSource']>(async () => {
    publish({ ...view, source: view.source ?? checked.source, sourceStatus: 'current', publication: 'none', currentDraft: null, displayedFrame: null, publicationReview: null, reply: null,
      refusal: null, brief: view.brief ? { ...view.brief, clauses: [] } : null, announcement: { id: `admitted-${view.viewRevision}`, code: 'idle' } });
    return { code: 'admitted' };
  });
  const recovery = { retirement: null, busy: false, failure: null, notice: null };
  const provider = { route: 'local', provider: 'openai', model: 'test', available: false, status: 'idle', failure: null, review: null } as const;
  const protection = { held: null, pending: null, canProtect: false, canUpdate: false, unavailable: 'no-area', failure: null, working: false } as const;
  const session: CreativePartnerCanvasSessionV1 = {
    client,
    getTasteReview: () => null,
    reviewedAreas: { getSnapshot: () => null, isCurrent: () => false, inspect: () => ({ code: 'unavailable' }), releasePreview: vi.fn() },
    context: {
      admission: { begin: () => null },
      recovery: { getView: () => recovery, subscribe: () => () => undefined, startFresh: async () => false },
      getConsumed: () => null, install: () => false, invalidate: vi.fn(), canCaptureDirection: () => false, captureDirection: async () => null,
    },
    demonstration: createCreativePartnerDemonstrationAdapterV1({
      native: () => null, readEnvironment: () => null, subscribeInvalidation: () => () => undefined, reconciled: () => false,
      assignment: { client, host: { notify: vi.fn(), dispose: vi.fn() } },
    }),
    provider: { getView: () => provider, subscribe: () => () => undefined, setRoute: vi.fn(), setProvider: vi.fn(), approve: () => false, cancel: vi.fn() },
    protection: {
      getView: () => protection, subscribe: () => () => undefined, protect: async () => false, proposeUpdate: async () => false,
      acceptUpdate: async () => false, cancelUpdate: vi.fn(), release: () => false,
    },
    admitSource,
    keep: vi.fn(async review => {
      publishing = true;
      const historyCommand = commit();
      publishing = false;
      publish({ ...checked, currentDraft: null, publication: 'committed', publicationReview: null, displayedFrame: null, presentation: 'live-document',
        announcement: { id: 'kept', code: 'committed' } });
      return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
    }),
    // Once `restores.on`, Undo of a Keep brings its edit back as the draft, as the canvas does.
    restoreUndoneKeep: vi.fn(() => {
      if (!restores.on) return false;
      publish({ ...checked, publication: 'none', announcement: { id: `restored-${view.viewRevision}`, code: 'draft-ready' } });
      return true;
    }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(() => unsubscribe()),
  };
  effects.createSession.mockResolvedValue(session);
  return { checked, admitSource, dispatch, publish, restores, session, view: () => view };
}

async function mount(photo = createBlankDocument(20, 10, 'Product')) {
  useEditorStore.getState().clearHistory();
  act(() => useEditorStore.setState({ document: photo }));
  render(<EditorCommandRegistryProvider><TooltipProvider>
    <CreativePartnerWorkspaceHost active presentation="column" />
  </TooltipProvider></EditorCommandRegistryProvider>);
}

describe('Keep again is Ask\'s own Redo, never an outside change', () => {
  it('after Keep and Undo, Keep again returns the edit as kept, with Undo, and never says the photo changed', async () => {
    const live = await liveSession();
    await mount();
    const keepButton = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keepButton); });
    const keep = useEditorStore.getState().history.undoStack.at(-1);
    const keptLine = () => screen.getByText(ASK_COPY.keptReceipt).parentElement!.textContent;
    const keptName = keptLine();
    expect(keptName).toContain('Warmer');
    const undo = await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    await act(async () => { fireEvent.click(undo); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));
    const keepAgain = await screen.findByRole('button', { name: ASK_KEPT_PILL_COPY.keepAgain });
    await act(async () => { fireEvent.click(keepAgain); });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    // At once, and after Ask has read the photo again: Kept with its Undo, no "photo changed", no Continue.
    const settled = () => {
      expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
      expect(screen.queryByRole('button', { name: ASK_COPY.reconcile })).toBeNull();
      expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
      expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
      expect(keptLine()).toBe(keptName);
    };
    settled();
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(2));
    settled();
    // And that Undo is the editor's Undo of the same Keep.
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: ASK_COPY.undoKeep })); });
    expect(useEditorStore.getState().history.redoStack.at(-1)).toBe(keep);
  });

  /** Keep, Undo, then Keep again; returns the Keep and its kept line as first said. */
  async function keptUndoneKeptAgain(live: Awaited<ReturnType<typeof liveSession>>, beforeKeepAgain?: () => void) {
    await mount();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    const keep = useEditorStore.getState().history.undoStack.at(-1);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.undoKeep })); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));
    const keepAgain = await screen.findByRole('button', { name: ASK_KEPT_PILL_COPY.keepAgain });
    beforeKeepAgain?.();
    await act(async () => { fireEvent.click(keepAgain); });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    return keep;
  }
  /** The photo reads changed, with Continue From This Photo: the person is never left on "Checking this photo…". */
  const expectPhotoChangedWithContinue = async () => {
    await waitFor(() => expect(screen.getByRole('button', { name: ASK_COPY.reconcile })).toBeTruthy());
    expect(screen.getAllByText(ASK_COPY.sourceChanged).length).toBeGreaterThan(0);
    expect(screen.queryByText(ASK_COPY.checkingPhoto)).toBeNull();
  };

  it('while Ask reads the photo Keep again put back, the stage and the box both say it is checking the photo', async () => {
    const live = await liveSession();
    let finishRead: (() => void) | null = null;
    await keptUndoneKeptAgain(live, () => {
      live.admitSource.mockImplementationOnce(() => new Promise(resolve => { finishRead = () => resolve({ code: 'admitted' }); }));
    });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(2));
    expect(screen.getAllByText(ASK_COPY.checkingPhoto).length).toBeGreaterThan(0);
    expect(screen.queryByText(ASK_COPY.readyNext)).toBeNull();
    expect(screen.queryByRole('button', { name: ASK_COPY.reconcile })).toBeNull();
    await act(async () => { finishRead?.(); });
  });

  it('a refused read of the photo Keep again put back ends Ask\'s own change: the photo reads changed, with Continue', async () => {
    const live = await liveSession();
    await keptUndoneKeptAgain(live, () => { live.admitSource.mockImplementationOnce(async () => ({ code: 'refused', reason: 'unsupported' })); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(2));
    await expectPhotoChangedWithContinue();
  });

  it('an outside change to the photo inside the read\'s delay is never admitted as Ask\'s own', async () => {
    const live = await liveSession();
    await keptUndoneKeptAgain(live);
    // A new photo object with no History step, before Ask's read starts.
    act(() => { const current = useEditorStore.getState().document!; useEditorStore.setState({ document: { ...current, name: 'Outside' } }); });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(live.admitSource).toHaveBeenCalledTimes(1);
    await expectPhotoChangedWithContinue();
  });

  it('the editor\'s own Redo after Keep again and Cmd+Z dismisses the restored draft, admits the photo and offers Undo', async () => {
    const live = await liveSession();
    const keep = await keptUndoneKeptAgain(live);
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(2));
    live.restores.on = true;
    await act(async () => { useEditorStore.getState().undo(); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(3));
    // Cmd+Z brought the kept edit back as the draft, so that turn no longer reads Undone.
    await screen.findByRole('button', { name: ASK_COPY.keep });
    live.dispatch.mockClear();
    await act(async () => { useEditorStore.getState().redo(); });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    expect(live.dispatch).toHaveBeenCalledWith({ type: 'dismiss-preview' });
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: ASK_COPY.reconcile })).toBeNull();
    expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(4));
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: ASK_COPY.reconcile })).toBeNull();
    expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
  });

  it('external Redo of a resource-only Keep (spot removal) admits the redone photo as Ask\'s own change', async () => {
    const live = await liveSession(true, commitResourceKeepCommand);
    await mount();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    const keep = useEditorStore.getState().history.undoStack.at(-1);
    await act(async () => { useEditorStore.getState().undo(); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));
    await act(async () => { useEditorStore.getState().redo(); });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(2));
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
  });

  it('rapid Undo then Redo waits for an in-flight Undo admission and cancels superseded Redo timers', async () => {
    const live = await liveSession();
    await mount();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    let finishUndoRead: (() => void) | null = null;
    live.admitSource.mockImplementationOnce(() => new Promise(resolve => { finishUndoRead = () => resolve({ code: 'admitted' }); }));
    await act(async () => { useEditorStore.getState().undo(); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));
    // Redo while the Undo's admission is still running, then bounce Undo -> Redo within 50 ms so the first Redo timer is cancelled.
    await act(async () => { useEditorStore.getState().redo(); });
    await act(async () => { useEditorStore.getState().undo(); });
    await act(async () => { useEditorStore.getState().redo(); });
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: ASK_COPY.reconcile })).toBeNull();
    // Once the slow Undo read ends, the latest Redo proceeds cleanly and admits the redone photo once.
    await act(async () => { finishUndoRead?.(); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(2));
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.getByText(ASK_COPY.keptReceipt)).toBeTruthy();
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
  });

  it('forward History jump accepts all-Ask Keeps and rejects jumps that step over a non-Ask edit', async () => {
    const live = await liveSession(false);
    await mount();
    const askAndKeep = async (words: string) => {
      const box = await screen.findByRole('textbox');
      fireEvent.change(box, { target: { value: words } });
      await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
      const [keepButton] = await screen.findAllByRole('button', { name: ASK_COPY.keep });
      await act(async () => { fireEvent.click(keepButton!); });
    };
    await askAndKeep('warmer');
    await askAndKeep('brighter');
    await act(async () => { useEditorStore.getState().undo(); });
    await act(async () => { useEditorStore.getState().undo(); });
    // Multi-step forward jump across two Ask Keeps reads as Ask's own change.
    await act(async () => { useEditorStore.getState().jumpToHistory(1); });
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.getByRole('button', { name: ASK_COPY.undoKeep })).toBeTruthy();
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));

    // Now place a non-Ask edit between Keeps, undo Keep3 then undo Brush, and jump straight to Keep3: must read as outside change.
    await act(async () => { commitKeepCommand(); });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.reconcile })); });
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(2));
    await askAndKeep('cooler');
    await act(async () => { useEditorStore.getState().undo(); }); // undoes Keep3
    await act(async () => { useEditorStore.getState().undo(); }); // undoes Brush (clears redoableKeep)
    await act(async () => { useEditorStore.getState().jumpToHistory(3); }); // jumps over Brush to Keep3
    await expectPhotoChangedWithContinue();
  });

  it('external Redo still reads as Ask\'s own change after switching to another photo tab and back (even on a fresh unadmitted session)', async () => {
    const live = await liveSession(false);
    const photoA = createBlankDocument(20, 10, 'Photo A');
    const photoB = createBlankDocument(20, 10, 'Photo B');
    useDocumentTabsStore.setState({
      activeTabId: photoA.id,
      tabs: [photoA, photoB].map(doc => ({ ...createEmptyDocumentTab(doc.id), kind: 'document', session: { ...useEditorStore.getState().captureDocumentSession(), document: doc } })),
    });
    try {
      await mount(photoA);
      const box = await screen.findByRole('textbox');
      fireEvent.change(box, { target: { value: 'make it warmer' } });
      await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
      const keep = useEditorStore.getState().history.undoStack.at(-1);
      await act(async () => { useEditorStore.getState().undo(); });
      await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));
      const savedA = useEditorStore.getState().captureDocumentSession();
      // Switch to Photo B (unmounts Photo A's host), then return to Photo A (remounts with a fresh session whose source is null).
      await act(async () => { useEditorStore.setState({ document: photoB }); });
      const freshAfterTabReturn = await liveSession(false);
      freshAfterTabReturn.publish({ ...freshAfterTabReturn.view(), source: null, sourceStatus: 'unavailable', brief: null, inputContext: null });
      await act(async () => { useEditorStore.getState().restoreDocumentSession(savedA); });
      await waitFor(() => expect(effects.createSession).toHaveBeenCalledTimes(3));
      await act(async () => { useEditorStore.getState().redo(); });
      expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
      expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
      await screen.findByRole('button', { name: ASK_COPY.undoKeep });
      await waitFor(() => expect(freshAfterTabReturn.admitSource).toHaveBeenCalledTimes(1));
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    }
  });

  it('external Redo after discarding Undo\'s restored draft clears Discarded on the Keep\'s turn and offers Kept + Undo', async () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.appendChild(workspace);
    try {
      const live = await liveSession(false);
      live.restores.on = true;
      await mount();
      const box = await screen.findByRole('textbox');
      fireEvent.change(box, { target: { value: 'make it warmer' } });
      await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
      const [keepButton] = await screen.findAllByRole('button', { name: ASK_COPY.keep });
      await act(async () => { fireEvent.click(keepButton!); });
      const keep = useEditorStore.getState().history.undoStack.at(-1);
      await act(async () => { useEditorStore.getState().undo(); });
      await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));
      const discardButton = await screen.findByRole('button', { name: ASK_COPY.discard });
      await act(async () => { fireEvent.click(discardButton); });
      expect((await screen.findAllByRole('button', { name: ASK_KEPT_PILL_COPY.bringBack })).length).toBeGreaterThan(0);
      await act(async () => { useEditorStore.getState().redo(); });
      expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
      expect(screen.queryAllByRole('button', { name: ASK_KEPT_PILL_COPY.bringBack })).toHaveLength(0);
      expect(screen.queryByText(ASK_COPY.discarded)).toBeNull();
      expect(screen.getAllByRole('button', { name: ASK_COPY.undoKeep }).length).toBeGreaterThan(0);
    } finally {
      workspace.remove();
    }
  });

  it('the editor\'s own Redo of a non-Ask edit still reads as an outside change with Continue', async () => {
    const live = await liveSession();
    await mount();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    await act(async () => { commitKeepCommand(); });
    await act(async () => { useEditorStore.getState().undo(); });
    await act(async () => { useEditorStore.getState().redo(); });
    await new Promise(resolve => setTimeout(resolve, 400));
    expect(live.admitSource).toHaveBeenCalledTimes(0);
    await expectPhotoChangedWithContinue();
  });

  it.each([
    ['folding a layer group', () => useEditorStore.getState().toggleGroupCollapsed('folder'), { collapsed: true, visible: true }],
    ['hiding a layer group', () => useEditorStore.getState().setLayerVisibility('folder', false, false), { collapsed: false, visible: false }],
  ])('Cmd+Z of a Keep after %s still brings the kept edit back as the draft', async (_name, change, folder) => {
    const live = await liveSession();
    live.restores.on = true;
    const photo = createBlankDocument(20, 10, 'Product'), size = { width: 20, height: 10 };
    const group = createGroupLayer({ ...size, id: 'folder', name: 'Folder', collapsed: false });
    await mount({ ...photo, layers: [...photo.layers, group, createRasterLayer({ ...size, name: 'Inside', parentId: group.id })] });
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    const keep = useEditorStore.getState().history.undoStack.at(-1);
    act(change);
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    await act(async () => { useEditorStore.getState().undo(); });
    const undone = useEditorStore.getState();
    expect(undone.history.redoStack).toEqual([keep]);
    expect(undone.document!.layers.find(layer => layer.id === 'folder')).toMatchObject(folder);
    await waitFor(() => expect(live.admitSource).toHaveBeenCalledTimes(1));
    await screen.findByRole('button', { name: ASK_COPY.keep });
    // Reading the photo and restoring the draft leave the one undone Keep in Redo.
    expect(useEditorStore.getState().history).toBe(undone.history);
  });

  /** Keep, then a second request whose draft is on the photo when a step row's Undo or Redo is pressed. */
  async function keptThenDrafted(live: Awaited<ReturnType<typeof liveSession>>) {
    await mount();
    const ask = async (words: string) => {
      const box = await screen.findByRole('textbox');
      fireEvent.change(box, { target: { value: words } });
      await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
      await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: words })));
      await screen.findByRole('button', { name: ASK_COPY.keep });
    };
    await ask('warmer');
    const keepButton = await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(keepButton); });
    await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    await ask('brighter');
    await waitFor(() => expect(document.querySelector('[data-ask-step-undo]')).not.toBeNull());
    live.dispatch.mockClear();
  }

  it('a step row\'s Undo while a draft is up keeps that draft: its words draft again on the photo the Undo restored', async () => {
    const live = await liveSession(false);
    await keptThenDrafted(live);
    const keep = useEditorStore.getState().history.undoStack.at(-1);
    await act(async () => { fireEvent.click(document.querySelector('[data-ask-step-undo]')!); });
    expect(useEditorStore.getState().history.redoStack.at(-1)).toBe(keep);
    // The draft's turn was never kept: it never reads "Undone." or offers Redo on the reply or pill.
    expect(screen.queryByText(ASK_COPY.replyUndone)).toBeNull();
    expect(document.querySelector('[data-ask-kept-redo], [data-ask-kept-pill-action="redo"]')).toBeNull();
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' })));
    expect(screen.queryByText(ASK_COPY.replyUndone)).toBeNull();
    expect(document.querySelector('[data-ask-kept-redo], [data-ask-kept-pill-action="redo"]')).toBeNull();
    // The undone row still offers its Redo.
    const stepRedo = screen.getByRole('button', { name: ASK_STEP_COPY.redo });
    expect(stepRedo.getAttribute('data-ask-step-redo')).toBe('true');
    expect(stepRedo.textContent).toBe('Redo');
  });

  it('a step row\'s Redo while a draft is up puts the Keep back and drafts the words again, and the draft\'s turn stays a draft', async () => {
    const live = await liveSession(false);
    await keptThenDrafted(live);
    const keep = useEditorStore.getState().history.undoStack.at(-1);
    await act(async () => { fireEvent.click(document.querySelector('[data-ask-step-undo]')!); });
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' })));
    // The words drafted again on the restored photo; then the undone row's Redo.
    await screen.findByRole('button', { name: ASK_COPY.keep });
    live.dispatch.mockClear();
    const redo = await screen.findByRole('button', { name: ASK_STEP_COPY.redo });
    await act(async () => { fireEvent.click(redo); });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    // The draft's turn is not the Keep's: no kept line under it, and its words draft again on the redone photo.
    expect(screen.queryByText(ASK_COPY.keptReceipt)).toBeNull();
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' })));
    expect(screen.queryByText(ASK_COPY.keptReceipt)).toBeNull();
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
  });

  /** Ask could not read the photo again: its draft's words come back in the box, and Ask says so. */
  const expectHeldWordsGivenBack = async (live: Awaited<ReturnType<typeof liveSession>>) => {
    await waitFor(() => expect(screen.getAllByText(ASK_HOST_WIRE_COPY.heldDraftUnavailable).length).toBeGreaterThan(0));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('brighter');
    expect(live.dispatch).not.toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' }));
    // The draft's turn is no longer a draft waiting on the photo: it never reads "Kept." either.
    expect(screen.queryByText(ASK_COPY.keptReceipt)).toBeNull();
  };

  it('a step row\'s Undo whose photo Ask cannot read again gives the draft\'s words back and says so', async () => {
    const live = await liveSession(false);
    await keptThenDrafted(live);
    live.admitSource.mockImplementationOnce(async () => ({ code: 'refused', reason: 'unsupported' }));
    await act(async () => { fireEvent.click(document.querySelector('[data-ask-step-undo]')!); });
    await expectHeldWordsGivenBack(live);
  });

  it('a step row\'s Redo whose photo Ask cannot read again gives the draft\'s words back and says so', async () => {
    const live = await liveSession(false);
    await keptThenDrafted(live);
    await act(async () => { fireEvent.click(document.querySelector('[data-ask-step-undo]')!); });
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' })));
    await screen.findByRole('button', { name: ASK_COPY.keep });
    live.dispatch.mockClear();
    live.admitSource.mockImplementationOnce(async () => ({ code: 'refused', reason: 'unsupported' }));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_STEP_COPY.redo })); });
    await expectHeldWordsGivenBack(live);
  });

  it('external Redo while a separate unkept draft is up holds and re-drafts it without showing Kept under it', async () => {
    const live = await liveSession(false);
    await keptThenDrafted(live);
    const keep = useEditorStore.getState().history.undoStack.at(-1);
    await act(async () => { fireEvent.click(document.querySelector('[data-ask-step-undo]')!); });
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' })));
    await screen.findByRole('button', { name: ASK_COPY.keep });
    live.dispatch.mockClear();
    await act(async () => { useEditorStore.getState().redo(); });
    expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(keep);
    expect(live.dispatch).toHaveBeenCalledWith({ type: 'dismiss-preview' });
    expect(screen.queryByText(ASK_COPY.keptReceipt)).toBeNull();
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' })));
    expect(screen.queryByText(ASK_COPY.keptReceipt)).toBeNull();
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    // And if Ask cannot read the redone photo, the held draft's words go back in the box and Kept never renders under the discarded turn.
    await screen.findByRole('button', { name: ASK_COPY.keep });
    await act(async () => { fireEvent.click(document.querySelector('[data-ask-step-undo]')!); });
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ text: 'brighter' })));
    await screen.findByRole('button', { name: ASK_COPY.keep });
    live.dispatch.mockClear();
    live.admitSource.mockImplementationOnce(async () => ({ code: 'refused', reason: 'unsupported' }));
    await act(async () => { useEditorStore.getState().redo(); });
    await expectHeldWordsGivenBack(live);
  });

  it('keeps words typed before external Undo stale after Undo re-admits and restores the undone Keep', async () => {
    const live = await liveSession();
    const restoredContext = { ...live.checked.inputContext!, sourceDigest: 'e'.repeat(64), workEpoch: live.checked.inputContext!.workEpoch + 2 };
    live.admitSource.mockImplementationOnce(async () => {
      live.publish({ ...live.view(), sourceStatus: 'current', publication: 'none', currentDraft: null, displayedFrame: null,
        publicationReview: null, reply: null, refusal: null, inputContext: null,
        brief: live.view().brief ? { ...live.view().brief!, clauses: [] } : null,
        announcement: { id: 'admitted-undo', code: 'idle' } });
      return { code: 'admitted' };
    });
    live.session.restoreUndoneKeep = vi.fn(() => {
      live.publish({ ...live.checked, publication: 'none', inputContext: restoredContext,
        announcement: { id: 'restored-undo', code: 'draft-ready' } });
      return true;
    });
    await mount();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Old words written BEFORE undo' } });
    live.dispatch.mockClear();
    await act(async () => { useEditorStore.getState().undo(); });
    await waitFor(() => expect(live.session.restoreUndoneKeep).toHaveBeenCalledOnce());
    expect(box.value).toBe('Old words written BEFORE undo');
    expect(screen.getByText(ASK_COPY.staleDraft)).toBeTruthy();
    expect((screen.getByTestId('drive-ask-send') as HTMLButtonElement).disabled).toBe(true);
    expect(live.dispatch).not.toHaveBeenCalled();
  });

  it('holds Enter pressed during external Undo across an async restoreUndoneKeep without dispatching early', async () => {
    const live = await liveSession();
    const restoredContext = { ...live.checked.inputContext!, sourceDigest: 'e'.repeat(64), workEpoch: live.checked.inputContext!.workEpoch + 2 };
    live.admitSource.mockImplementationOnce(async () => {
      live.publish({ ...live.view(), sourceStatus: 'current', publication: 'none', currentDraft: null, displayedFrame: null,
        publicationReview: null, reply: null, refusal: null, inputContext: null,
        brief: live.view().brief ? { ...live.view().brief!, clauses: [] } : null,
        announcement: { id: 'admitted-undo-async', code: 'idle' } });
      return { code: 'admitted' };
    });
    let resolveRestore!: (restored: boolean) => void;
    live.session.restoreUndoneKeep = vi.fn(() => new Promise<boolean>(resolve => { resolveRestore = resolve; }));
    await mount();
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.keep })); });
    await screen.findByRole('button', { name: ASK_COPY.undoKeep });
    live.dispatch.mockClear();
    await act(async () => { useEditorStore.getState().undo(); });
    // Ask's own Undo renewal is already in flight: never flash "The photo changed" or "Continue From This Photo".
    expect(screen.queryAllByText(ASK_COPY.sourceChanged)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: ASK_COPY.reconcile })).toBeNull();
    const box = screen.getByRole('textbox') as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'More contrast' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() => expect(live.session.restoreUndoneKeep).toHaveBeenCalledOnce());
    // While async restoreUndoneKeep is still pending after reconcile-source, Enter must NOT dispatch early.
    expect(live.dispatch).not.toHaveBeenCalled();
    await act(async () => {
      live.publish({ ...live.checked, publication: 'none', inputContext: restoredContext,
        announcement: { id: 'restored-undo-async', code: 'draft-ready' } });
      resolveRestore(true);
    });
    await waitFor(() => expect(live.dispatch).toHaveBeenCalledOnce());
    expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'steer', text: 'More contrast', context: restoredContext }));
  });

  it('steering while a slow async restoreUndoneKeep is rendering ends Redo immediately without mutating History', async () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.appendChild(workspace);
    try {
      const live = await liveSession();
      const restorable = {
        width: live.checked.source!.width,
        height: live.checked.source!.height,
        graph: live.checked.currentDraft!.graph,
        steps: [],
        clauses: live.checked.brief!.clauses,
        originalText: live.checked.brief!.originalText,
        text: 'Make it warmer',
      };
      live.session.peekRestorableKeep = () => restorable;
      live.session.restoreUndoneKeep = vi.fn(() => true); // async render in flight: currentDraft stays null!
      await mount();
      const [keepButton] = await screen.findAllByRole('button', { name: ASK_COPY.keep });
      await act(async () => { fireEvent.click(keepButton!); });
      const keep = useEditorStore.getState().history.undoStack.at(-1)!;
      await act(async () => { useEditorStore.getState().undo(); });
      await waitFor(() => expect(live.session.restoreUndoneKeep).toHaveBeenCalledOnce());
      const historyAfterUndo = useEditorStore.getState().history;
      expect(historyAfterUndo.redoStack).toEqual([keep]);
      expect(canvasDraftRedoLabel()).toBeNull();
      expect(redoCanvasDraft()).toBe(false);

      // Submit a change while restore is still rendering (currentDraft is still null).
      const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
      await act(async () => {
        fireEvent.change(box, { target: { value: 'Make it cooler' } });
        fireEvent.keyDown(box, { key: 'Enter' });
      });
      // Redo ends immediately—before rendering finishes—without mutating History.
      expect(useEditorStore.getState().history).toBe(historyAfterUndo);
      expect(canvasDraftRedoLabel()).toBe('');
      expect(redoCanvasDraft()).toBe(true);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally {
      workspace.remove();
    }
  });

  it('retains restored-draft tracking across photo tab switches so a strength edit ends Redo', async () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.appendChild(workspace);
    const photoA = createBlankDocument(20, 10, 'Photo A');
    const photoB = createBlankDocument(20, 10, 'Photo B');
    useDocumentTabsStore.setState({
      activeTabId: photoA.id,
      tabs: [photoA, photoB].map(doc => ({ ...createEmptyDocumentTab(doc.id), kind: 'document', session: { ...useEditorStore.getState().captureDocumentSession(), document: doc } })),
    });
    try {
      const liveA = await liveSession(false);
      const withStrength = (base: CreativeAssignmentViewV1): CreativeAssignmentViewV1 => ({
        ...base,
        strength: { percent: 100 },
        actions: { ...base.actions, 'set-strength': { enabled: true } },
      });
      liveA.session.restoreUndoneKeep = vi.fn(() => {
        liveA.publish({ ...withStrength(liveA.checked), publication: 'none', announcement: { id: 'restored-strength', code: 'draft-ready' } });
        return true;
      });
      await mount(photoA);
      const box = await screen.findByRole('textbox');
      fireEvent.change(box, { target: { value: 'make it warmer' } });
      await act(async () => { fireEvent.keyDown(box, { key: 'Enter' }); });
      const keepBtn = (await screen.findAllByRole('button', { name: ASK_COPY.keep }))[0]!;
      await act(async () => { fireEvent.click(keepBtn); });
      const keep = useEditorStore.getState().history.undoStack.at(-1)!;
      await act(async () => { useEditorStore.getState().undo(); });
      await waitFor(() => expect(liveA.session.restoreUndoneKeep).toHaveBeenCalledOnce());
      expect(canvasDraftRedoLabel()).toBeNull();
      const savedA = useEditorStore.getState().captureDocumentSession();

      // Switch to Photo B (unmounts Photo A's host), then return to Photo A (remounts with a fresh unadmitted session).
      await act(async () => { useEditorStore.setState({ document: photoB }); });
      const freshAfterReturn = await liveSession(false);
      freshAfterReturn.publish({ ...freshAfterReturn.view(), source: null, sourceStatus: 'unavailable', brief: null, inputContext: null });
      freshAfterReturn.dispatch.mockImplementation((input: { type: string; text?: string }) => {
        if (input.type === 'dismiss-preview') {
          freshAfterReturn.publish({ ...freshAfterReturn.view(), currentDraft: null, displayedFrame: null, publicationReview: null, presentation: 'live-document' });
          return { code: 'accepted' as const };
        }
        if (input.type === 'submit' || input.type === 'steer') {
          freshAfterReturn.publish({ ...withStrength(freshAfterReturn.checked), publication: 'none', announcement: { id: 'replayed', code: 'draft-ready' } });
        }
        return { code: 'accepted' as const };
      });
      await act(async () => { useEditorStore.getState().restoreDocumentSession(savedA); });
      // Wait for tab-switch replay to show the strength slider; still unchanged, so Redo stays available.
      const slider = await screen.findByRole('slider');
      // External Undo must not re-fire after returning to a tab whose Undo was already settled.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)); });
      expect(freshAfterReturn.session.restoreUndoneKeep).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history.redoStack).toEqual([keep]);
      expect(canvasDraftRedoLabel()).toBeNull();

      // Adjust strength via slider on the reopened draft after returning to the tab -> Redo ends immediately.
      await act(async () => { fireEvent.keyDown(slider, { key: 'ArrowLeft' }); });
      expect(canvasDraftRedoLabel()).toBe('');
      expect(redoCanvasDraft()).toBe(true);
      expect(useEditorStore.getState().history.redoStack).toEqual([keep]);

      // Even after discarding the changed draft, Redo stays over as after any new step.
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.discard })); });
      expect(canvasDraftRedoLabel()).toBe('');
      expect(redoCanvasDraft()).toBe(true);
    } finally {
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
      workspace.remove();
    }
  });

  it('keeps Redo enabled when Undo rebinds a marked-area Keep with fresh region/source ids', async () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.appendChild(workspace);
    try {
      const live = await liveSession();
      const keptGraph = live.checked.currentDraft!.graph;
      const originalRegion = keptGraph.regions[0]!;
      const reboundRegionId = 'region-rebound-after-undo';
      const reboundGraph = {
        ...keptGraph,
        sourceDigest: '9'.repeat(64),
        regions: [{
          ...originalRegion,
          regionId: reboundRegionId,
          acceptanceId: 'acceptance-rebound',
          referenceBranchId: 'branch-rebound',
          referenceFrameId: 'frame-rebound',
          source: { ...originalRegion.source, revision: originalRegion.source.revision + 2, historyEpoch: originalRegion.source.historyEpoch + 2 },
        }],
        operations: keptGraph.operations.map(op => op.scope.kind === 'region' ? { ...op, scope: { kind: 'region' as const, regionId: reboundRegionId } } : op),
      };
      live.session.peekRestorableKeep = () => ({
        width: live.checked.source!.width,
        height: live.checked.source!.height,
        graph: keptGraph,
        steps: [],
        clauses: live.checked.brief!.clauses,
        originalText: live.checked.brief!.originalText,
        text: 'Make it cooler inside',
      });
      live.session.restoreUndoneKeep = vi.fn(() => {
        live.publish({
          ...live.checked,
          publication: 'none',
          currentDraft: { ...live.checked.currentDraft!, graphDigest: 'd'.repeat(64), graph: reboundGraph },
          announcement: { id: 'restored-area', code: 'draft-ready' },
        });
        return true;
      });
      await mount();
      const [keepButton] = await screen.findAllByRole('button', { name: ASK_COPY.keep });
      await act(async () => { fireEvent.click(keepButton!); });
      await act(async () => { useEditorStore.getState().undo(); });
      await waitFor(() => expect(live.session.restoreUndoneKeep).toHaveBeenCalledOnce());
      // Rebinding region/source ids is the exact same Keep restored, so Redo stays enabled.
      expect(canvasDraftRedoLabel()).toBeNull();
      expect(redoCanvasDraft()).toBe(false);
    } finally {
      workspace.remove();
    }
  });

  it('Discard then Bring back re-attaches restored-draft tracking so a later steer ends Redo', async () => {
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.appendChild(workspace);
    try {
      const live = await liveSession();
      live.restores.on = true;
      await mount();
      // Submit first so conversation.pending holds the request that Discard records for Bring back.
      const box = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
      await act(async () => {
        fireEvent.change(box, { target: { value: 'Make it warmer' } });
        fireEvent.keyDown(box, { key: 'Enter' });
      });
      await waitFor(() => expect(live.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'steer', text: 'Make it warmer' })));
      await act(async () => {
        live.publish({ ...live.checked, publication: 'none', announcement: { id: 'ready-1', code: 'draft-ready' } });
      });
      const keepButton = (await screen.findAllByRole('button', { name: ASK_COPY.keep }))[0]!;
      await act(async () => { fireEvent.click(keepButton); });
      const keep = useEditorStore.getState().history.undoStack.at(-1)!;
      await act(async () => { useEditorStore.getState().undo(); });
      await waitFor(() => expect(live.session.restoreUndoneKeep).toHaveBeenCalledOnce());
      expect(useEditorStore.getState().history.redoStack).toEqual([keep]);
      expect(canvasDraftRedoLabel()).toBeNull();

      // Discard without editing -> Redo remains available.
      await act(async () => { fireEvent.click(await screen.findByRole('button', { name: ASK_COPY.discard })); });
      expect(canvasDraftRedoLabel()).toBeNull();

      // Bring back the discarded draft -> Redo still available until the person edits it.
      const bringBack = await screen.findByRole('button', { name: ASK_KEPT_PILL_COPY.bringBack });
      await act(async () => { fireEvent.click(bringBack); });
      await waitFor(() => expect(live.view().currentDraft).not.toBeNull());
      expect(canvasDraftRedoLabel()).toBeNull();

      // Editing the brought-back draft ends Redo without mutating History.
      await act(async () => {
        fireEvent.change(box, { target: { value: 'Make it cooler' } });
        fireEvent.keyDown(box, { key: 'Enter' });
      });
      expect(canvasDraftRedoLabel()).toBe('');
      expect(redoCanvasDraft()).toBe(true);
      expect(useEditorStore.getState().history.redoStack).toEqual([keep]);
    } finally {
      workspace.remove();
    }
  });
});
