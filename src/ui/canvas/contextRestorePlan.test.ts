import { describe, expect, it } from 'vitest';

import { createHistoryState, pushCommand, type Command, type HistoryState } from '@/state/history';

import { restoreContextFromCheckpoint } from './contextRestoreApply';
import {
  CONTEXT_CHECKPOINT_EDIT_DELAY_MS,
  CONTEXT_CHECKPOINT_FIRST_DELAY_MS,
  checkpointHistoryStillReplayable,
  contextCheckpointDelayMs,
  contextRestoreStoreBusy,
  planContextRestore,
} from './contextRestorePlan';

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
    expect(result.activeSessions[0]).toBe(captured.session);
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
    expect(contextCheckpointDelayMs([tab('a', 'doc-b')], 'doc-a')).toBe(CONTEXT_CHECKPOINT_FIRST_DELAY_MS);
    expect(contextCheckpointDelayMs([tab('a', 'doc-a')], 'doc-a')).toBe(CONTEXT_CHECKPOINT_EDIT_DELAY_MS);
  });
});
