import { describe, expect, it } from 'vitest';

import { createGL } from '@/engine/gl/context';
import { errorMessage } from '@/lib/platform/errors';
import { createHistoryState, pushCommand, type Command, type HistoryState } from '@/state/history';

import { restoreContextFromCheckpoint } from './contextRestoreApply';
import {
  CONTEXT_CHECKPOINT_EDIT_DELAY_MS,
  CONTEXT_CHECKPOINT_FIRST_DELAY_MS,
  CONTEXT_CHECKPOINT_GESTURE_POLL_MS,
  CONTEXT_CHECKPOINT_VIEWPORT_QUIET_MS,
  checkpointHistoryStillReplayable,
  contextCheckpointDeferMs,
  contextCheckpointDelayMs,
  contextRestoreStoreBusy,
  planContextRestore,
  viewportChangeIsUserActivity,
} from './contextRestorePlan';
import { engineInitFailureState } from './engineErrorCopy';

interface FakeSession { document: { id: string } | null; history: HistoryState; label: string }
interface FakeTab { id: string; session: FakeSession | null }

function command(label: string): Command {
  return { label, do: () => {}, undo: () => {} };
}

function tab(id: string, documentId: string | null, history = createHistoryState(), label = 'live'): FakeTab {
  return { id, session: documentId === null ? null : { document: { id: documentId }, history, label } };
}

function withCommand(history: HistoryState, label: string): HistoryState {
  return pushCommand(history, command(label));
}

function checkpoint(tabs: FakeTab[], activeTabId: string, signature = 'old', pagedSignature = 'paged') {
  return { signature, pagedSignature, tabs, activeTabId, snapshot: { id: 'snapshot' } };
}

function harness(overrides: {
  checkpoint?: ReturnType<typeof checkpoint> | null;
  currentTabs: FakeTab[];
  currentSignature?: string;
  pagedSignature?: string;
  restoreThrows?: boolean;
  adoptThrows?: boolean;
  activeHistory?: HistoryState | null;
  publishThrows?: boolean;
  tabTransitionActive?: boolean;
  storeBusy?: boolean;
}) {
  const calls: string[] = [];
  const published: { tabs: FakeTab[]; active: string }[] = [];
  const activeSessions: FakeSession[] = [];
  const outcome = restoreContextFromCheckpoint({
    checkpoint: overrides.checkpoint === undefined ? null : overrides.checkpoint,
    resourceOwner: { pagedResourceSignature: () => overrides.pagedSignature ?? 'paged' },
    target: {
      restoreResourceSnapshot: () => {
        calls.push('snapshot');
        if (overrides.restoreThrows) throw new Error('too large');
      },
      adoptPagedResources: () => {
        calls.push('paged');
        if (overrides.adoptThrows) throw new Error('overlap');
      },
      clearRestoredResources: () => {},
    },
    currentSignature: overrides.currentSignature ?? 'new',
    currentTabs: overrides.currentTabs,
    currentActiveTabId: 'a',
    currentActiveHistory: overrides.activeHistory !== undefined
      ? overrides.activeHistory
      : overrides.currentTabs.find((entry) => entry.id === 'a')?.session?.history ?? null,
    captureActiveSession: () => {
      const live = overrides.currentTabs.find((entry) => entry.id === 'a')?.session;
      return live ? { ...live, label: 'live-store' } : { document: null, history: createHistoryState(), label: 'live-store' };
    },
    tabTransitionActive: overrides.tabTransitionActive ?? false,
    storeBusy: overrides.storeBusy ?? false,
    publishActiveSession: (session: FakeSession) => {
      calls.push('active');
      if (overrides.publishThrows) throw new Error('effect draft open');
      activeSessions.push(session);
    },
    publishTabs: (tabs: FakeTab[], active: string) => { calls.push('tabs'); published.push({ tabs, active }); },
  });
  return { outcome, calls, published, activeSessions };
}

describe('planContextRestore', () => {
  it('keeps the exact restore when the signature still matches', () => {
    const tabs = [tab('a', 'doc-a')];
    const result = harness({ checkpoint: checkpoint(tabs, 'a', 'same'), currentTabs: tabs, currentSignature: 'same' });
    expect(result.outcome).toEqual({ kind: 'exact' });
    expect(result.calls).toEqual(['snapshot', 'paged']);
    expect(result.published).toEqual([]);
  });

  it('resumes a stale checkpoint with its sessions and keeps Undo when the newer edit was only pushed on top', () => {
    const base = withCommand(createHistoryState(), 'Brush');
    const captured = tab('a', 'doc-a', base, 'checkpoint');
    const other = tab('b', 'doc-b', createHistoryState(), 'checkpoint-b');
    const live = [tab('a', 'doc-a', withCommand(base, 'Invert')), tab('b', 'doc-b')];
    const result = harness({ checkpoint: checkpoint([captured, other], 'a'), currentTabs: live });

    expect(result.outcome).toEqual({ kind: 'checkpoint', undoCleared: false });
    expect(result.calls).toEqual(['snapshot', 'active', 'tabs', 'paged']);
    expect(result.activeSessions[0]).toEqual({ ...captured.session, dirty: true });
    expect(result.activeSessions[0]!.document).toBe(captured.session!.document);
    expect(result.activeSessions[0]!.history.undoStack.map((entry) => entry.label)).toEqual(['Brush']);
    expect(result.published[0]!.tabs.map((entry) => entry.session?.label)).toEqual(['checkpoint', 'checkpoint-b']);
    expect(result.published[0]!.active).toBe('a');
  });

  it('clears Undo for a tab whose checkpointed steps were disposed since (undo then a new edit)', () => {
    const base = withCommand(withCommand(createHistoryState(), 'One'), 'Two');
    const captured = tab('a', 'doc-a', base, 'checkpoint');
    // Undo "Two", then a new push: "Two" leaves the redo branch and is disposed.
    const afterUndo: HistoryState = { ...base, undoStack: base.undoStack.slice(0, 1), redoStack: [base.undoStack[1]!] };
    const live = [tab('a', 'doc-a', withCommand(afterUndo, 'Three'))];
    const result = harness({ checkpoint: checkpoint([captured], 'a'), currentTabs: live });

    expect(result.outcome).toEqual({ kind: 'checkpoint', undoCleared: true });
    expect(result.activeSessions[0]!.document).toBe(captured.session!.document);
    expect(result.activeSessions[0]!.history.undoStack).toEqual([]);
    expect(result.activeSessions[0]!.history.maxDepth).toBe(base.maxDepth);
  });

  it('refuses when a tab now holds a different document, rather than swapping the photo back', () => {
    const result = harness({ checkpoint: checkpoint([tab('a', null)], 'a'), currentTabs: [tab('a', 'doc-new')] });
    expect(result.outcome).toEqual({ kind: 'none', reason: 'document-replaced' });
    expect(result.calls).toEqual([]);
  });

  it('refuses when tabs were opened or closed, the active tab moved, or cold tabs changed', () => {
    const captured = [tab('a', 'doc-a')];
    expect(harness({ checkpoint: checkpoint(captured, 'a'), currentTabs: [tab('a', 'doc-a'), tab('b', 'doc-b')] }).outcome)
      .toEqual({ kind: 'none', reason: 'tabs-changed' });
    expect(planContextRestore({
      checkpoint: checkpoint([tab('a', 'doc-a'), tab('b', 'doc-b')], 'b'),
      hasResourceOwner: true,
      currentSignature: 'new',
      currentPagedSignature: 'paged',
      currentTabs: [tab('a', 'doc-a'), tab('b', 'doc-b')],
      currentActiveTabId: 'a',
      currentActiveHistory: null,
    })).toEqual({ kind: 'none', reason: 'active-tab-changed' });
    expect(harness({ checkpoint: checkpoint(captured, 'a'), currentTabs: captured, pagedSignature: 'other' }).outcome)
      .toEqual({ kind: 'none', reason: 'paged-tabs-changed' });
    expect(harness({ checkpoint: null, currentTabs: captured }).outcome).toEqual({ kind: 'none', reason: 'no-checkpoint' });
  });

  it('refuses during a tab change and when the snapshot or session publication fails', () => {
    const captured = [tab('a', 'doc-a')];
    const live = [tab('a', 'doc-a', withCommand(createHistoryState(), 'Invert'))];
    expect(harness({ checkpoint: checkpoint(captured, 'a'), currentTabs: live, tabTransitionActive: true }).outcome)
      .toEqual({ kind: 'none', reason: 'tab-transition' });
    const refused = harness({ checkpoint: checkpoint(captured, 'a'), currentTabs: live, restoreThrows: true });
    expect(refused.outcome).toEqual({ kind: 'none', reason: 'restore-failed' });
    expect(refused.published).toEqual([]);
    const blocked = harness({ checkpoint: checkpoint(captured, 'a'), currentTabs: live, publishThrows: true });
    expect(blocked.outcome).toEqual({ kind: 'none', reason: 'restore-failed' });
    // The store refused first, so the tab list was never touched, the live
    // session put-back was attempted, and the cold pages never moved.
    expect(blocked.published).toEqual([]);
    expect(blocked.calls).toEqual(['snapshot', 'active', 'active']);
  });
});

describe('restore rollback and the exact fence', () => {
  it('puts the store session and the tab list back when the cold pages refuse to move', () => {
    const captured = [tab('a', 'doc-a')];
    const live = [tab('a', 'doc-a', withCommand(createHistoryState(), 'Invert'))];
    const result = harness({ checkpoint: checkpoint(captured, 'a'), currentTabs: live, adoptThrows: true });
    expect(result.outcome).toEqual({ kind: 'none', reason: 'restore-failed' });
    expect(result.activeSessions.at(-1)!.label).toBe('live-store');
    expect(result.published.at(-1)!.tabs).toEqual(live);
  });

  it('publishes nothing while a draft or an isolation lease owns the store', () => {
    const captured = [tab('a', 'doc-a')];
    const busy = harness({ checkpoint: checkpoint(captured, 'a', 'same'), currentTabs: captured, currentSignature: 'same', storeBusy: true });
    expect(busy.outcome).toEqual({ kind: 'none', reason: 'store-busy' });
    expect(busy.calls).toEqual([]);
    expect(contextRestoreStoreBusy({ opacityDraft: null, effectDraft: null, automationDocumentIsolationActive: false })).toBe(false);
    expect(contextRestoreStoreBusy({ opacityDraft: {}, effectDraft: null, automationDocumentIsolationActive: false })).toBe(true);
    expect(contextRestoreStoreBusy({ opacityDraft: null, effectDraft: {}, automationDocumentIsolationActive: false })).toBe(true);
    expect(contextRestoreStoreBusy({ opacityDraft: null, effectDraft: null, automationDocumentIsolationActive: true })).toBe(true);
  });

  it('keeps an empty active tab on the exact path even though its store history is its own object', () => {
    const tabs = [tab('a', null), tab('b', 'doc-b')];
    const result = harness({ checkpoint: checkpoint(tabs, 'a', 'same'), currentTabs: tabs, currentSignature: 'same', activeHistory: createHistoryState() });
    expect(result.outcome).toEqual({ kind: 'exact' });
  });
});

describe('checkpointHistoryStillReplayable', () => {
  it('accepts pushes on top and rejects trimmed, coalesced or rewritten steps', () => {
    const one = withCommand(createHistoryState(), 'One');
    expect(checkpointHistoryStillReplayable(one, withCommand(one, 'Two'))).toBe(true);
    expect(checkpointHistoryStillReplayable(one, createHistoryState())).toBe(false);
    expect(checkpointHistoryStillReplayable(one, { ...one, undoStack: [command('Replaced')] })).toBe(false);
    const withRedo: HistoryState = { ...one, undoStack: [], redoStack: [one.undoStack[0]!] };
    expect(checkpointHistoryStillReplayable(withRedo, { ...withRedo })).toBe(true);
    expect(checkpointHistoryStillReplayable(withRedo, withCommand(withRedo, 'Branch'))).toBe(false);
  });
});

describe('contextCheckpointDelayMs', () => {
  it('takes the first checkpoint of a newly landed document early and debounces edits after that', () => {
    expect(contextCheckpointDelayMs(null, 'doc-a')).toBe(CONTEXT_CHECKPOINT_FIRST_DELAY_MS);
    expect(contextCheckpointDelayMs({ activeTabId: 'a', tabs: [tab('a', 'doc-b')] }, 'doc-a')).toBe(CONTEXT_CHECKPOINT_FIRST_DELAY_MS);
    expect(contextCheckpointDelayMs({ activeTabId: 'a', tabs: [tab('a', 'doc-a')] }, 'doc-a')).toBe(CONTEXT_CHECKPOINT_EDIT_DELAY_MS);
  });

  // 2026-12-28: for seconds after every change of photo a lost graphics card ended in Reload, with Undo gone.
  it('takes one early for a photo that rested behind another at the last checkpoint, which cannot resume it in front', () => {
    const checkpoint = { activeTabId: 'b', tabs: [tab('a', 'doc-a'), tab('b', 'doc-b')] };
    expect(contextCheckpointDelayMs(checkpoint, 'doc-a')).toBe(CONTEXT_CHECKPOINT_FIRST_DELAY_MS);
    expect(contextCheckpointDelayMs(checkpoint, 'doc-b')).toBe(CONTEXT_CHECKPOINT_EDIT_DELAY_MS);
  });
});

describe('first checkpoint timing after a document lands', () => {
  const view = (documentId: string | null, zoom = 1, panX = 0, panY = 0) => ({ panX, panY, zoom, documentId });

  it('does not count the fit of a newly landed or still-following view as viewport activity', () => {
    // The first render has nothing to compare with.
    expect(viewportChangeIsUserActivity(null, view('doc-a', 0.4), true)).toBe(false);
    // A newly opened document lands with its fit in the same render.
    expect(viewportChangeIsUserActivity(view(null), view('doc-a', 0.4, 120, 80), true)).toBe(false);
    expect(viewportChangeIsUserActivity(view('doc-a', 1), view('doc-b', 0.4, 120, 80), false)).toBe(false);
    // The canvas box settles after the open and the following view re-fits.
    expect(viewportChangeIsUserActivity(view('doc-a', 0.4, 120, 80), view('doc-a', 0.38, 110, 70), true)).toBe(false);
  });

  it('counts the person panning or zooming the same document', () => {
    expect(viewportChangeIsUserActivity(view('doc-a', 0.4, 120, 80), view('doc-a', 0.4, 140, 80), false)).toBe(true);
    expect(viewportChangeIsUserActivity(view('doc-a', 0.4), view('doc-a', 0.5), false)).toBe(true);
    expect(viewportChangeIsUserActivity(view('doc-a', 0.4), view('doc-a', 0.4), false)).toBe(false);
  });

  it('waits only for what is left of the quiet window, and polls a held gesture', () => {
    expect(contextCheckpointDeferMs({ now: 10_000, lastViewportActivityAt: -Infinity, gestureActive: false })).toBe(0);
    expect(contextCheckpointDeferMs({ now: 10_000, lastViewportActivityAt: 10_000 - CONTEXT_CHECKPOINT_VIEWPORT_QUIET_MS, gestureActive: false })).toBe(0);
    expect(contextCheckpointDeferMs({ now: 10_000, lastViewportActivityAt: 9_000, gestureActive: false })).toBe(CONTEXT_CHECKPOINT_VIEWPORT_QUIET_MS - 1_000);
    expect(contextCheckpointDeferMs({ now: 10_000, lastViewportActivityAt: 9_999.5, gestureActive: false })).toBe(CONTEXT_CHECKPOINT_VIEWPORT_QUIET_MS);
    expect(contextCheckpointDeferMs({ now: 10_000, lastViewportActivityAt: -Infinity, gestureActive: true })).toBe(CONTEXT_CHECKPOINT_GESTURE_POLL_MS);
  });

  it('lands the first checkpoint of a freshly opened document within the first delay', () => {
    // Replays the open: the document lands with its fit, the box re-fits, then the timer fires.
    let lastActivity = -Infinity;
    let previous = null as ReturnType<typeof view> | null;
    const render = (at: number, sample: ReturnType<typeof view>, follows: boolean) => {
      if (viewportChangeIsUserActivity(previous, sample, follows)) lastActivity = at;
      previous = sample;
    };
    render(0, view(null), false);
    render(16, view('doc-a', 0.4, 120, 80), true);
    render(80, view('doc-a', 0.38, 110, 70), true);
    let at = 16 + contextCheckpointDelayMs(null, 'doc-a');
    for (let defer = contextCheckpointDeferMs({ now: at, lastViewportActivityAt: lastActivity, gestureActive: false }); defer > 0;
      defer = contextCheckpointDeferMs({ now: at, lastViewportActivityAt: lastActivity, gestureActive: false })) at += defer;
    expect(at - 16).toBeLessThanOrEqual(CONTEXT_CHECKPOINT_FIRST_DELAY_MS + 100);
  });
});

it('recognises the refusal of a browser without WebGL2, the one failed start a person can mend, and answers a second try', () => {
  let refusal = '';
  try { createGL({ getContext: () => null } as unknown as HTMLCanvasElement); } catch (error) { refusal = errorMessage(error, ''); }
  const first = engineInitFailureState(refusal);
  expect(first.kind).toBe('unsupported');
  expect(engineInitFailureState(refusal, first).attempt).not.toBe(first.attempt);
});
