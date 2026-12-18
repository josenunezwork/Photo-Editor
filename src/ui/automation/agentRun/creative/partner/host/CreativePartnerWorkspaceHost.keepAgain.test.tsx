// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { commandPublishedForWitness, useEditorStore } from '@/state/editorStore';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_KEPT_PILL_COPY } from '@/ui/automation/agentRun/creative/partner/askKeptPillCopy';
import { preloadAskOpenSurfaces } from '@/ui/automation/agentRun/creative/partner/AskExperience';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { createCreativePartnerDemonstrationAdapterV1 } from '@/ui/canvas/agent/partner/creativePartnerDemonstrationAdapter';
import type { CreativePartnerCanvasSessionV1 } from '@/ui/canvas/agent/partner/creativePartnerCanvasTypes';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { CreativePartnerWorkspaceHost } from './CreativePartnerWorkspaceHost';

const effects = vi.hoisted(() => ({ createSession: vi.fn() }));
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

/**
 * A session that answers as the real canvas does: any change to the photo it did not publish itself (an Undo, a Redo)
 * leaves its source changed, and only an admission of the photo makes it current again, with an empty graph.
 */
async function liveSession() {
  const checked = await creativeAssignmentCheckedViewFixtureV1();
  let view: CreativeAssignmentViewV1 = checked;
  const listeners = new Set<() => void>();
  const publish = (next: CreativeAssignmentViewV1) => { view = { ...next, viewRevision: view.viewRevision + 1 }; for (const listener of [...listeners]) listener(); };
  let publishing = false;
  const unsubscribe = useEditorStore.subscribe((next, previous) => {
    if (publishing || !previous.document || next.document === previous.document || !view.source) return;
    publish({ ...view, sourceStatus: 'changed', publication: 'none', currentDraft: null, displayedFrame: null, publicationReview: null,
      presentation: 'live-document', refusal: 'stale-source', announcement: { id: `changed-${view.viewRevision}`, code: 'source-changed' } });
  });
  const dispatch = vi.fn(() => ({ code: 'accepted' as const }));
  const client = { getView: () => view, subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    getReviewedRegions: () => null, dispatch };
  const admitSource = vi.fn<CreativePartnerCanvasSessionV1['admitSource']>(async () => {
    publish({ ...view, sourceStatus: 'current', publication: 'none', currentDraft: null, displayedFrame: null, publicationReview: null, reply: null,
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
      const historyCommand = commitKeepCommand();
      publishing = false;
      publish({ ...checked, publication: 'committed', publicationReview: null, displayedFrame: null, presentation: 'live-document',
        announcement: { id: 'kept', code: 'committed' } });
      return { code: 'committed' as const, reviewId: review.reviewId, branchId: review.branchId, anchor: {} as never, historyCommand };
    }),
    createRegionReview: () => null, markRegion: async () => false, cancelRegionReview: vi.fn(), cancelRegionMark: () => false,
    dispose: vi.fn(() => unsubscribe()),
  };
  effects.createSession.mockResolvedValue(session);
  return { checked, admitSource, dispatch, publish, view: () => view };
}

async function mount() {
  useEditorStore.getState().clearHistory();
  act(() => useEditorStore.setState({ document: createBlankDocument(20, 10, 'Product') }));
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
});
