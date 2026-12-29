import { describe, expect, it } from 'vitest';

import { createHistoryState, pushCommand, type HistoryState } from '@/state/history';

import { reopenContextFromSources, type ContextReopenRequest, type ContextReopenState } from './contextRestoreApply';
import { planContextReopen, type ContextReopenInput } from './contextRestorePlan';

interface FakeDocument { id: string; revision: number }
interface FakeSession { document: FakeDocument | null; history: HistoryState; label: string }
interface FakeTab { id: string; session: FakeSession | null }

const edited = (history = createHistoryState()) => pushCommand(history, { label: 'Brush', do: () => {}, undo: () => {} });

function tab(id: string, documentId: string | null, options: { revision?: number; history?: HistoryState; label?: string } = {}): FakeTab {
  return {
    id,
    session: documentId === null ? null : {
      document: { id: documentId, revision: options.revision ?? 1 },
      history: options.history ?? createHistoryState(),
      label: options.label ?? 'live',
    },
  };
}

function checkpointOf(tabs: FakeTab[], activeTabId: string, pagedSignature = 'paged') {
  return { signature: 'old', pagedSignature, tabs, activeTabId, snapshot: { id: 'snapshot' } };
}

function input(overrides: Partial<ContextReopenInput<FakeTab>> & { currentTabs: FakeTab[]; sources?: Record<string, number> }): ContextReopenInput<FakeTab> {
  const active = overrides.currentTabs.find((candidate) => candidate.id === (overrides.currentActiveTabId ?? overrides.currentTabs[0]?.id));
  const sources = overrides.sources ?? {};
  return {
    checkpoint: null,
    hasResourceOwner: true,
    currentPagedSignature: 'paged',
    currentActiveTabId: active?.id ?? '',
    currentActiveDocument: active?.session?.document ?? null,
    currentActiveHistory: active?.session?.history ?? null,
    reopenSourceRevision: (documentId) => sources[documentId] ?? null,
    ...overrides,
  };
}

describe('planContextReopen', () => {
  it('re-opens a clean, uncovered tab with a recorded source when no checkpoint exists', () => {
    const live = tab('tab-1', 'doc-1');
    const plan = planContextReopen(input({ currentTabs: [live], sources: { 'doc-1': 1 } }));
    expect(plan).toMatchObject({ kind: 'reopen', restoreSnapshot: false, publish: false, activeTabId: 'tab-1' });
    expect(plan.kind === 'reopen' && plan.reopen.map((entry) => [entry.tabId, entry.document.id])).toEqual([['tab-1', 'doc-1']]);
  });

  it('never guesses: a tab with an undo step, a moved revision or no source degrades', () => {
    expect(planContextReopen(input({ currentTabs: [tab('tab-1', 'doc-1', { history: edited() })], sources: { 'doc-1': 1 } })))
      .toEqual({ kind: 'none', reason: 'tab-not-reopenable' });
    expect(planContextReopen(input({ currentTabs: [tab('tab-1', 'doc-1', { revision: 2 })], sources: { 'doc-1': 1 } })))
      .toEqual({ kind: 'none', reason: 'tab-not-reopenable' });
    expect(planContextReopen(input({ currentTabs: [tab('tab-1', 'doc-1')] })))
      .toEqual({ kind: 'none', reason: 'tab-not-reopenable' });
  });

  it('judges the active tab by the store, not the lagging tab list', () => {
    const live = tab('tab-1', 'doc-1');
    const storeHistory = edited();
    expect(planContextReopen(input({ currentTabs: [live], currentActiveHistory: storeHistory, sources: { 'doc-1': 1 } })))
      .toEqual({ kind: 'none', reason: 'tab-not-reopenable' });
    const replaced = { id: 'doc-2', revision: 1 };
    const plan = planContextReopen(input({ currentTabs: [live], currentActiveDocument: replaced, sources: { 'doc-2': 1 } }));
    expect(plan.kind === 'reopen' && plan.reopen[0]?.document).toBe(replaced);
  });

  it('mixed: covered tabs come from the checkpoint and only the uncovered clean tab re-opens', () => {
    const capturedA = tab('tab-a', 'doc-a', { label: 'captured' });
    const liveA = tab('tab-a', 'doc-a', { label: 'live-after-edit', history: edited(capturedA.session!.history) });
    const liveB = tab('tab-b', 'doc-b');
    const plan = planContextReopen(input({
      checkpoint: checkpointOf([capturedA], 'tab-a'),
      currentTabs: [liveA, liveB],
      currentActiveTabId: 'tab-b',
      sources: { 'doc-b': 1 },
    }));
    expect(plan.kind).toBe('reopen');
    if (plan.kind !== 'reopen') return;
    expect(plan.restoreSnapshot).toBe(true);
    expect(plan.publish).toBe(true);
    expect(plan.tabs.map((entry) => entry.session?.label)).toEqual(['captured', 'live']);
    expect(plan.reopen.map((entry) => entry.tabId)).toEqual(['tab-b']);
    expect(plan.activeTabId).toBe('tab-b');
  });

  it('mixed: unchanged covered tabs need no publication', () => {
    const a = tab('tab-a', 'doc-a');
    const plan = planContextReopen(input({
      checkpoint: checkpointOf([a], 'tab-a'), currentTabs: [a, tab('tab-b', 'doc-b')], currentActiveTabId: 'tab-b', sources: { 'doc-b': 1 },
    }));
    expect(plan).toMatchObject({ kind: 'reopen', restoreSnapshot: true, publish: false });
  });

  it('mixed: refuses when cold pages moved, a captured tab closed or its photo was replaced', () => {
    const a = tab('tab-a', 'doc-a');
    const base = { currentActiveTabId: 'tab-b', sources: { 'doc-b': 1, 'doc-a2': 1 } };
    expect(planContextReopen(input({ ...base, checkpoint: checkpointOf([a], 'tab-a', 'other'), currentTabs: [a, tab('tab-b', 'doc-b')] })))
      .toEqual({ kind: 'none', reason: 'paged-tabs-changed' });
    expect(planContextReopen(input({ ...base, checkpoint: checkpointOf([a, tab('tab-c', 'doc-c')], 'tab-a'), currentTabs: [a, tab('tab-b', 'doc-b')] })))
      .toEqual({ kind: 'none', reason: 'tabs-changed' });
    expect(planContextReopen(input({
      ...base, checkpoint: checkpointOf([a, tab('tab-b', 'doc-old')], 'tab-a'), currentTabs: [a, tab('tab-b', 'doc-b')],
    }))).toEqual({ kind: 'none', reason: 'document-replaced' });
  });

  it('a single tab whose photo was replaced since the checkpoint re-opens without the snapshot', () => {
    const plan = planContextReopen(input({
      checkpoint: checkpointOf([tab('tab-1', 'doc-old')], 'tab-1', 'different'),
      currentTabs: [tab('tab-1', 'doc-new')],
      sources: { 'doc-new': 1 },
    }));
    expect(plan).toMatchObject({ kind: 'reopen', restoreSnapshot: false, publish: false });
  });

  it('nothing to re-open leaves the decision to the checkpoint path', () => {
    const a = tab('tab-a', 'doc-a');
    expect(planContextReopen(input({ checkpoint: checkpointOf([a], 'tab-a'), currentTabs: [a] })))
      .toEqual({ kind: 'none', reason: 'nothing-to-reopen' });
    expect(planContextReopen(input({ currentTabs: [tab('tab-1', null)] })))
      .toEqual({ kind: 'none', reason: 'nothing-to-reopen' });
  });
});

interface Prepared { documentId: string; released: boolean }

function reopenHarness(options: {
  tabs: FakeTab[];
  activeTabId?: string;
  checkpoint?: ReturnType<typeof checkpointOf> | null;
  sources?: Record<string, number>;
  mutateDuringAwait?: (state: { tabs: FakeTab[]; signature: string; busy: boolean; transition: boolean; allowed: boolean; activeHistory: HistoryState | null }) => void;
  prepareThrows?: boolean;
  installThrows?: string;
  publishTabsThrows?: boolean;
  adoptThrows?: boolean;
  storeBusy?: boolean;
  /** The store's live active session when the tab list lags it. */
  activeDocument?: FakeDocument | null;
  activeHistory?: HistoryState;
  /** Runs when the store session is captured: a pending raster commit flushing into the store. */
  captureFlush?: (state: { activeHistory: HistoryState | null }) => void;
}) {
  const calls: string[] = [];
  const prepared: Prepared[] = [];
  const activeTabId = options.activeTabId ?? options.tabs[0]!.id;
  const live = {
    tabs: options.tabs,
    signature: 'sig',
    busy: options.storeBusy ?? false,
    transition: false,
    allowed: true,
    activeHistory: options.activeHistory ?? options.tabs.find((candidate) => candidate.id === activeTabId)?.session?.history ?? null,
    activeDocument: options.activeDocument !== undefined
      ? options.activeDocument
      : options.tabs.find((candidate) => candidate.id === activeTabId)?.session?.document ?? null,
  };
  const sources = options.sources ?? {};
  const publishedTabs: FakeTab[][] = [];
  const publishedSessions: FakeSession[] = [];
  const readState = (): ContextReopenState<{ id: string }, FakeTab> => {
    const active = live.tabs.find((candidate) => candidate.id === activeTabId);
    return {
      checkpoint: options.checkpoint ?? null,
      signature: live.signature,
      currentTabs: live.tabs,
      currentActiveTabId: activeTabId,
      currentActiveDocument: active ? live.activeDocument : null,
      currentActiveHistory: live.activeHistory,
      tabTransitionActive: live.transition,
      storeBusy: live.busy,
    };
  };
  const request: ContextReopenRequest<{ id: string }, 'owner', FakeTab, Prepared> = {
    readState,
    stillAllowed: () => live.allowed,
    resourceOwner: Object.assign('owner' as const, { pagedResourceSignature: () => 'paged' }) as never,
    target: {
      restoreResourceSnapshot: () => { calls.push('snapshot'); },
      adoptPagedResources: () => { calls.push('adopt'); if (options.adoptThrows) throw new Error('overlap'); },
      clearRestoredResources: () => { calls.push('clear'); },
    },
    reopenSourceRevision: (documentId) => sources[documentId] ?? null,
    prepare: async (documentId) => {
      calls.push(`prepare:${documentId}`);
      await Promise.resolve();
      options.mutateDuringAwait?.(live);
      if (options.prepareThrows) throw new Error('decode failed');
      const entry = { documentId, released: false };
      prepared.push(entry);
      return entry;
    },
    install: (entry, document) => {
      calls.push(`install:${document.id}`);
      if (options.installThrows === document.id) throw new Error('mismatch');
    },
    release: (entry) => { entry.released = true; },
    publishActiveSession: (session) => { calls.push('session'); publishedSessions.push(session); },
    captureActiveSession: () => {
      options.captureFlush?.(live);
      return { document: live.activeDocument, history: live.activeHistory ?? createHistoryState(), label: 'store' };
    },
    publishTabs: (tabs) => {
      calls.push('tabs');
      publishedTabs.push(tabs);
      if (options.publishTabsThrows && publishedTabs.length === 1) throw new Error('lease');
    },
  };
  return { request, calls, prepared, publishedTabs, publishedSessions, live };
}

describe('reopenContextFromSources', () => {
  it('re-opens a clean tab: installs its source under the live document and publishes nothing', async () => {
    const h = reopenHarness({ tabs: [tab('tab-1', 'doc-1')], sources: { 'doc-1': 1 } });
    const outcome = await reopenContextFromSources(h.request);
    expect(outcome).toEqual({ kind: 'reopened', reopenedTabIds: ['tab-1'], undoCleared: false, resumedAtCheckpoint: false });
    expect(h.calls).toEqual(['prepare:doc-1', 'install:doc-1', 'adopt']);
    expect(h.prepared.every((entry) => entry.released)).toBe(true);
  });

  it('mixed: snapshot first, re-open installs, then the covered tabs publish and cold pages move', async () => {
    const capturedA = tab('tab-a', 'doc-a', { label: 'captured' });
    const liveA = tab('tab-a', 'doc-a', { label: 'later', history: edited(capturedA.session!.history) });
    const h = reopenHarness({
      tabs: [liveA, tab('tab-b', 'doc-b')], activeTabId: 'tab-b', checkpoint: checkpointOf([capturedA], 'tab-a'), sources: { 'doc-b': 1 },
    });
    const outcome = await reopenContextFromSources(h.request);
    expect(outcome).toEqual({ kind: 'reopened', reopenedTabIds: ['tab-b'], undoCleared: false, resumedAtCheckpoint: true });
    expect(h.calls).toEqual(['prepare:doc-b', 'snapshot', 'install:doc-b', 'tabs', 'adopt']);
    expect(h.publishedTabs[0]?.map((entry) => entry.session?.label)).toEqual(['captured', 'live']);
    // The one that came back older counts as unsaved; the one read again from its file does not.
    expect(h.publishedTabs[0]?.map((entry) => 'dirty' in entry)).toEqual([true, false]);
    expect(h.publishedSessions).toEqual([]);
  });

  for (const [name, mutate] of [
    ['the context halted or was lost again', (state: { allowed: boolean }) => { state.allowed = false; }],
    ['a tab change started', (state: { transition: boolean }) => { state.transition = true; }],
    ['a draft or lease took the store', (state: { busy: boolean }) => { state.busy = true; }],
    ['the live tab signature moved', (state: { signature: string }) => { state.signature = 'moved'; }],
    ['the tab took an edit', (state: { activeHistory: HistoryState | null }) => { state.activeHistory = edited(); }],
  ] as const) {
    it(`aborts with no write when ${name} during the decode await`, async () => {
      const h = reopenHarness({ tabs: [tab('tab-1', 'doc-1')], sources: { 'doc-1': 1 }, mutateDuringAwait: mutate as never });
      const outcome = await reopenContextFromSources(h.request);
      expect(outcome.kind).toBe('none');
      expect(h.calls).toEqual(['prepare:doc-1']);
      expect(h.prepared.every((entry) => entry.released)).toBe(true);
    });
  }

  it('refuses up front while the store is busy or a tab change is in flight', async () => {
    const busy = reopenHarness({ tabs: [tab('tab-1', 'doc-1')], sources: { 'doc-1': 1 }, storeBusy: true });
    expect(await reopenContextFromSources(busy.request)).toEqual({ kind: 'none', reason: 'store-busy' });
    expect(busy.calls).toEqual([]);
  });

  it('a decode failure degrades without touching the context', async () => {
    const h = reopenHarness({ tabs: [tab('tab-1', 'doc-1')], sources: { 'doc-1': 1 }, prepareThrows: true });
    expect(await reopenContextFromSources(h.request)).toEqual({ kind: 'none', reason: 'reopen-failed' });
    expect(h.calls).toEqual(['prepare:doc-1']);
  });

  it('all or nothing: a second install refusing clears every resource, including the first install', async () => {
    const h = reopenHarness({
      tabs: [tab('tab-1', 'doc-1'), tab('tab-2', 'doc-2')], sources: { 'doc-1': 1, 'doc-2': 1 }, installThrows: 'doc-2',
    });
    expect(await reopenContextFromSources(h.request)).toEqual({ kind: 'none', reason: 'reopen-failed' });
    expect(h.calls.slice(-3)).toEqual(['install:doc-1', 'install:doc-2', 'clear']);
    expect(h.prepared.every((entry) => entry.released)).toBe(true);
  });

  it('all or nothing: a refused tab publication or page move puts the live tab list back', async () => {
    const capturedA = tab('tab-a', 'doc-a', { label: 'captured' });
    const liveA = tab('tab-a', 'doc-a', { label: 'later', history: edited(capturedA.session!.history) });
    const liveB = tab('tab-b', 'doc-b');
    for (const failure of ['publishTabsThrows', 'adoptThrows'] as const) {
      const h = reopenHarness({
        tabs: [liveA, liveB], activeTabId: 'tab-b', checkpoint: checkpointOf([capturedA], 'tab-a'), sources: { 'doc-b': 1 }, [failure]: true,
      });
      expect(await reopenContextFromSources(h.request)).toEqual({ kind: 'none', reason: 'reopen-failed' });
      expect(h.publishedTabs.at(-1)).toEqual([liveA, liveB]);
      expect(h.calls.at(-1)).toBe('clear');
    }
  });
});

describe('review round 1', () => {
  const command = (label: string) => ({ label, do: () => {}, undo: () => {} });

  it('finding 1: an active covered tab edited in the store (tab list lagging) is put back from the checkpoint', async () => {
    const capturedA = tab('tab-a', 'doc-a', { label: 'captured' });
    // The tab list still holds the captured object; only the store moved on.
    const h = reopenHarness({
      tabs: [capturedA, tab('tab-b', 'doc-b')], activeTabId: 'tab-a', checkpoint: checkpointOf([capturedA], 'tab-a'),
      sources: { 'doc-b': 1 }, activeHistory: edited(capturedA.session!.history),
    });
    const outcome = await reopenContextFromSources(h.request);
    expect(outcome).toMatchObject({ kind: 'reopened', resumedAtCheckpoint: true });
    expect(h.publishedSessions.map((session) => session.label)).toEqual(['captured']);
    expect(h.publishedTabs[0]?.map((entry) => entry.session?.label)).toEqual(['captured', 'live']);
  });

  it('finding 2a: a pending commit flushed on the covered active tab disposes the checkpoint redo, so Undo is cleared', async () => {
    const capturedHistory = { ...createHistoryState(), redoStack: [command('Redo me')] } as HistoryState;
    const capturedA = tab('tab-a', 'doc-a', { label: 'captured', history: capturedHistory });
    const h = reopenHarness({
      tabs: [capturedA, tab('tab-b', 'doc-b')], activeTabId: 'tab-a', checkpoint: checkpointOf([capturedA], 'tab-a'),
      sources: { 'doc-b': 1 },
      captureFlush: (state) => { if (state.activeHistory === capturedHistory) state.activeHistory = pushCommand(capturedHistory, command('Pending stroke')); },
    });
    expect(await reopenContextFromSources(h.request)).toMatchObject({ kind: 'reopened', undoCleared: true, resumedAtCheckpoint: true });
    expect(h.publishedSessions[0]?.history.redoStack).toEqual([]);
  });

  it('finding 2b: a pending commit flushed on an uncovered tab makes it edited, so it is not re-opened', async () => {
    const h = reopenHarness({
      tabs: [tab('tab-1', 'doc-1')], sources: { 'doc-1': 1 },
      captureFlush: (state) => { if (state.activeHistory?.undoStack.length === 0) state.activeHistory = edited(state.activeHistory); },
    });
    expect(await reopenContextFromSources(h.request)).toEqual({ kind: 'none', reason: 'tab-not-reopenable' });
    expect(h.calls).toEqual([]);
  });

  it('finding 4: a captured tab that is now empty refuses the mixed path', () => {
    const a = tab('tab-a', 'doc-a');
    expect(planContextReopen(input({
      checkpoint: checkpointOf([a, tab('tab-c', 'doc-c')], 'tab-a'),
      currentTabs: [a, tab('tab-b', 'doc-b'), tab('tab-c', null)],
      currentActiveTabId: 'tab-a',
      sources: { 'doc-b': 1 },
    }))).toEqual({ kind: 'none', reason: 'document-replaced' });
  });

  it('finding 4: an empty current tab with no captured photo is still fine', () => {
    const a = tab('tab-a', 'doc-a');
    expect(planContextReopen(input({
      checkpoint: checkpointOf([a, tab('tab-c', null)], 'tab-a'),
      currentTabs: [a, tab('tab-b', 'doc-b'), tab('tab-c', null)],
      currentActiveTabId: 'tab-a',
      sources: { 'doc-b': 1 },
    }))).toMatchObject({ kind: 'reopen', restoreSnapshot: true });
  });
});

describe('re-open wiring', async () => {
  const { readFileSync } = await import('node:fs');
  const canvasView = readFileSync(new URL('./CanvasView.tsx', import.meta.url), 'utf8');
  const documentIO = readFileSync(new URL('./hooks/useDocumentIO.ts', import.meta.url), 'utf8');

  it('starts a re-open only when the checkpoint path refused, and keeps the context halted and pending meanwhile', () => {
    const initialize = canvasView.slice(canvasView.indexOf('const initialize = ({ Compositor }'), canvasView.indexOf('initializeRendererRef.current = initialize;'));
    expect(initialize).toContain('const contextReopen = restoringContext && !exactContextRestore ? contextReopenRequestFor(compositor) : null;');
    expect(initialize).toContain('|| settleContextRestore(contextRestoreRefs, exactContextRestore, compositor.isContextLost());');
    // A restore that waits for a change of photo is not a failure either: it is asked for again when the change is over.
    expect(initialize).toContain('} else if (!reopening && !restoreWaits) {\n        setEngineError(engineDegradedState());');
    const settle = initialize.slice(initialize.indexOf('const settleReopen'));
    // The one in preparation stands apart from the one that draws, so nothing uses it before it is settled.
    expect(initialize).toContain('const compositor = new Compositor(canvas); pendingCompositor = compositor;');
    expect(settle).toContain('if (pendingCompositor !== compositor || !contextRestorePendingRef.current) return;');
    expect(settle.indexOf('setEngineError(engineDegradedState());')).toBeGreaterThan(settle.indexOf('settleContextRestore('));
  });

  it('re-checks the live context, halt, pending restore and both stores after the await', () => {
    const request = canvasView.slice(canvasView.indexOf('const contextReopenRequestFor = ('), canvasView.indexOf('const initialize = ({ Compositor }'));
    expect(request).toContain('stillAllowed: () => pendingCompositor === compositor && !compositor.isContextLost()\n        && renderHaltedRef.current && contextRestorePendingRef.current,');
    expect(request).toContain('signature: resourceCheckpointSignature(documentTabsRef.current),');
    expect(request).toContain('storeBusy: contextRestoreStoreBusy(editor, useDocumentTabsStore.getState()),');
    expect(request).toContain('tabTransitionActive: tabTransitionRef.current,');
  });

  it('finding 3: a second loss during a pending re-open keeps the first lost context as the page owner', () => {
    const lost = canvasView.slice(canvasView.indexOf('const handleContextLost ='), canvasView.indexOf('const handleContextRestored ='));
    // The rule itself (owner kept while pending) is tested in contextRestoreSettle.test.ts.
    expect(lost).toContain('noteContextLost(contextRestoreRefs, compositorRef.current?.resources ?? null);');
    // The re-open that was under way is let go, so its late result settles nothing.
    expect(lost).toContain('pendingCompositor = null; compositorRef.current = null;');
  });

  it('round 2: a settle on a context lost again keeps it halted and pending; only a live re-open clears pending', () => {
    const settle = canvasView.slice(canvasView.indexOf('const settleReopen'), canvasView.indexOf('} catch (error) {', canvasView.indexOf('const settleReopen')));
    // Round 4 moved the rule into settleContextRestore (table-tested in contextRestoreSettle.test.ts).
    expect(settle).toContain("if (settleContextRestore(contextRestoreRefs, outcome.kind === 'reopened', compositor.isContextLost())) {");
    expect(settle).not.toMatch(/contextRestorePendingRef\.current = /);
    const initialize = canvasView.slice(canvasView.indexOf('const initialize = ({ Compositor }'), canvasView.indexOf('const applyGpuBrushDabs'));
    expect(initialize).not.toMatch(/contextRestorePendingRef\.current = /);
  });

  it('finding 5: a re-open that put covered tabs back at the checkpoint tells the person, Undo included', () => {
    const settle = canvasView.slice(canvasView.indexOf('const settleReopen'), canvasView.indexOf('} catch (error) {', canvasView.indexOf('const settleReopen')));
    expect(settle).toContain("if (outcome.kind === 'reopened' && outcome.resumedAtCheckpoint) contextRestoreNoticeRef.current?.(engineResumedAtCheckpointNotice(outcome.undoCleared));");
  });

  it('drops open sources once a checkpoint covers their documents', () => {
    const record = canvasView.indexOf('resourceCheckpointRef.current = {\n              capturedAt: Date.now(),');
    expect(canvasView.indexOf('forgetContextReopenSources(coveredDocumentIds);', record)).toBeGreaterThan(record);
  });

  it('records a source at the file, sample and new-canvas open paths', () => {
    expect(documentIO).toContain("reopenSource: { kind: 'image', file, allowTextureLimitResize: options.allowTextureLimitResize },");
    expect(documentIO).toContain("reopenSource: { kind: 'sample' } });");
    expect(documentIO).toContain("reopenSource: { kind: 'blank', width: safeWidth, height: safeHeight,");
    expect(documentIO).toContain('if (options?.reopenSource) recordContextReopenSource(nextDocument, options.reopenSource);');
  });
});
