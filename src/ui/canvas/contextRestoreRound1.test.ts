import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type DocumentTransitionToken } from '@/state/editorStore';
import type { DocumentTabSession } from '@/lib/document/documentTabs';

import { restoreContextFromCheckpoint, type ContextRestoreRequest } from './contextRestoreApply';
import * as plan from './contextRestorePlan';
import { resourceCheckpointSignature } from './snapshot/snapshotEncode';

// Review round 1 regressions: a refused restore must leave no checkpoint pixels
// on the new context, every owner of the live session must refuse a restore and
// a capture, and a capture is recorded only against the store's live state.

let heldToken = null as DocumentTransitionToken | null;

function resetStores() {
  if (heldToken) {
    try {
      if (useEditorStore.getState().studioPublicationTransitionQuarantine) useEditorStore.getState().recoverStudioPublicationTransition(heldToken);
      else useEditorStore.getState().releaseDocumentTransition(heldToken);
    } catch { /* Best effort. */ }
    heldToken = null;
  }
  useEditorStore.setState({ savedSelections: {}, effectDraft: null, opacityDraft: null, resourceBridge: null });
  useDocumentTabsStore.setState({
    tabs: [], activeTabId: null, busy: false, transitioning: false, automationLease: null, automationIsolation: null,
    savedDocumentByTabId: new Map(),
  });
}

function makeDocTab(id: string, name: string) {
  const layer = createRasterLayer({ id: `${id}-layer-1`, name: 'Layer 1', width: 2, height: 1 });
  const doc = createDocument({ name, width: 2, height: 1, layers: [layer], activeLayerId: layer.id });
  useEditorStore.getState().setDocument(doc);
  const session = useEditorStore.getState().captureDocumentSession();
  const tab: DocumentTabSession = { id, title: name, kind: 'document', dirty: session.dirty, memoryBytes: 0, session };
  return { tab, layerId: layer.id };
}

type Snapshot = Record<string, Uint8Array>;
type Owner = { pagedResourceSignature(): string };

/** A request against the real stores, with a fake compositor that records what it holds. */
function liveRequest(input: {
  checkpointTabs: DocumentTabSession[];
  activeTabId: string;
  snapshot: Snapshot;
  installed: Map<string, Uint8Array>;
  adoptThrows?: boolean;
}): ContextRestoreRequest<Snapshot, Owner, DocumentTabSession> {
  const tabs = useDocumentTabsStore.getState();
  return {
    checkpoint: {
      signature: resourceCheckpointSignature(input.checkpointTabs),
      pagedSignature: '[false]',
      tabs: input.checkpointTabs,
      activeTabId: input.activeTabId,
      snapshot: input.snapshot,
      savedSelections: useEditorStore.getState().savedSelections,
    },
    resourceOwner: { pagedResourceSignature: () => '[false]' },
    target: {
      restoreResourceSnapshot: (snapshot) => { for (const [id, px] of Object.entries(snapshot)) input.installed.set(id, px); },
      adoptPagedResources: () => { if (input.adoptThrows) throw new Error('The restored photo resources overlap a local page.'); },
      clearRestoredResources: () => input.installed.clear(),
    },
    currentSignature: resourceCheckpointSignature(tabs.tabs),
    currentTabs: tabs.tabs,
    currentActiveTabId: tabs.activeTabId!,
    currentActiveHistory: useEditorStore.getState().history,
    currentActiveDocument: useEditorStore.getState().document,
    currentSavedSelections: useEditorStore.getState().savedSelections,
    tabTransitionActive: tabs.transitioning,
    storeBusy: plan.contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState()),
    publishActiveSession: (session) => useEditorStore.getState().restoreDocumentSession(session),
    captureActiveSession: () => useEditorStore.getState().captureDocumentSession(),
    publishTabs: (next, activeTabId) => useDocumentTabsStore.getState().publish(next, activeTabId),
  };
}

const canvasSource = () => readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');

describe('finding 1: a refused restore leaves nothing on the new context', () => {
  beforeEach(resetStores);
  afterEach(resetStores);

  it('clears the checkpoint pixels when a later step of the fallback refuses', () => {
    const { tab: checkpointTab, layerId } = makeDocTab('tab-1', 'Photo');
    useDocumentTabsStore.getState().publish([checkpointTab], 'tab-1');
    useEditorStore.getState().setLayerOpacity(layerId, 0.5);
    const liveSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([{ ...checkpointTab, dirty: liveSession.dirty, session: liveSession }], 'tab-1');

    const installed = new Map<string, Uint8Array>();
    const outcome = restoreContextFromCheckpoint(liveRequest({
      checkpointTabs: [checkpointTab], activeTabId: 'tab-1', snapshot: { [layerId]: new Uint8Array([0, 0, 255, 255]) }, installed, adoptThrows: true,
    }));

    expect(outcome).toEqual({ kind: 'none', reason: 'restore-failed' });
    expect(useEditorStore.getState().document).toBe(liveSession.document);
    expect(installed.size).toBe(0);
  });

  it('clears the checkpoint pixels when the exact restore cannot adopt the cold pages', () => {
    const { tab, layerId } = makeDocTab('tab-1', 'Photo');
    useDocumentTabsStore.getState().publish([tab], 'tab-1');
    const installed = new Map<string, Uint8Array>();
    const request = liveRequest({ checkpointTabs: [tab], activeTabId: 'tab-1', snapshot: { [layerId]: new Uint8Array(4) }, installed, adoptThrows: true });
    expect(restoreContextFromCheckpoint(request)).toEqual({ kind: 'none', reason: 'restore-failed' });
    expect(installed.size).toBe(0);
  });

  it('never autosaves or checkpoints from a halted or restoring context', () => {
    const source = canvasSource();
    const start = source.indexOf('const autosaveRecovery = useCallback(async (): Promise<RecoveryCheckpointResult> => {');
    expect(start).toBeGreaterThan(-1);
    const firstGuard = source.slice(start, source.indexOf("await import('./hooks/documentTabPaging')", start));
    expect(firstGuard).toContain('renderHaltedRef.current || contextRestorePendingRef.current');
    expect(source).toContain('clearRestoredResources: () => compositor.resources.disposeAll(),');
  });
});

describe('finding 2: every owner of the live session refuses a restore', () => {
  beforeEach(resetStores);
  afterEach(resetStores);

  it('refuses the fallback under a studio publication quarantine with an empty active tab', () => {
    const { tab: tabB0, layerId: layerB } = makeDocTab('tab-b', 'Photo B');
    const emptyA: DocumentTabSession = { id: 'tab-a', title: 'Untitled', kind: 'empty', dirty: false, memoryBytes: 0, session: null };
    const checkpointTabs = [emptyA, tabB0];
    useEditorStore.getState().setLayerOpacity(layerB, 0.4);
    const liveB = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(null);
    useDocumentTabsStore.getState().publish([emptyA, { ...tabB0, dirty: liveB.dirty, session: liveB }], 'tab-a');
    heldToken = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().quarantineStudioPublicationTransition(heldToken, 'publishing', 'publication-integrity-failed');

    const installed = new Map<string, Uint8Array>();
    const outcome = restoreContextFromCheckpoint(liveRequest({ checkpointTabs, activeTabId: 'tab-a', snapshot: {}, installed }));
    expect(outcome).toEqual({ kind: 'none', reason: 'store-busy' });
    expect(useDocumentTabsStore.getState().tabs[1]?.session?.document).toBe(liveB.document);
  });

  it('refuses even the exact restore under a quarantine, before touching the context', () => {
    const { tab, layerId } = makeDocTab('tab-1', 'Photo');
    useDocumentTabsStore.getState().publish([tab], 'tab-1');
    heldToken = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().quarantineStudioPublicationTransition(heldToken, 'publishing', 'publication-integrity-failed');
    const installed = new Map<string, Uint8Array>();
    expect(restoreContextFromCheckpoint(liveRequest({ checkpointTabs: [tab], activeTabId: 'tab-1', snapshot: { [layerId]: new Uint8Array(4) }, installed })))
      .toEqual({ kind: 'none', reason: 'store-busy' });
    expect(installed.size).toBe(0);
  });

  it('refuses while a document-transition token is held (a save or a transient open)', () => {
    const { tab, layerId } = makeDocTab('tab-1', 'Photo');
    useDocumentTabsStore.getState().publish([tab], 'tab-1');
    useEditorStore.getState().setLayerOpacity(layerId, 0.5);
    heldToken = useEditorStore.getState().acquireDocumentTransition();
    expect(useDocumentTabsStore.getState().transitioning).toBe(false);
    const installed = new Map<string, Uint8Array>();
    expect(restoreContextFromCheckpoint(liveRequest({ checkpointTabs: [tab], activeTabId: 'tab-1', snapshot: { [layerId]: new Uint8Array(4) }, installed })))
      .toEqual({ kind: 'none', reason: 'store-busy' });
    expect(installed.size).toBe(0);
  });

  it('counts every quarantine, held token and tab-list lease as busy', () => {
    const idle = { opacityDraft: null, effectDraft: null, automationDocumentIsolationActive: false };
    const tabsIdle = { busy: false, transitioning: false, automationLease: null, automationIsolation: null };
    expect(plan.contextRestoreStoreBusy(idle, tabsIdle)).toBe(false);
    expect(plan.contextRestoreStoreBusy({ ...idle, studioPublicationTransitionQuarantine: {} }, tabsIdle)).toBe(true);
    expect(plan.contextRestoreStoreBusy({ ...idle, automationIsolationQuarantine: {} }, tabsIdle)).toBe(true);
    expect(plan.contextRestoreStoreBusy({ ...idle, assertDocumentTransitionIdle: () => { throw new Error('loading'); } }, tabsIdle)).toBe(true);
    expect(plan.contextRestoreStoreBusy({ ...idle, assertDocumentTransitionIdle: () => {} }, tabsIdle)).toBe(false);
    for (const key of ['busy', 'transitioning'] as const) expect(plan.contextRestoreStoreBusy(idle, { ...tabsIdle, [key]: true })).toBe(true);
    for (const key of ['automationLease', 'automationIsolation'] as const) expect(plan.contextRestoreStoreBusy(idle, { ...tabsIdle, [key]: {} })).toBe(true);
  });

  it('wires the tab store into the restore refusal, the capture skip and the defer', () => {
    const source = canvasSource();
    expect(source).toContain('storeBusy: contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState()),');
    expect(source).toContain('storeBusy: contextRestoreStoreBusy(store, useDocumentTabsStore.getState()),');
    expect(source).toContain('|| contextRestoreStoreBusy(useEditorStore.getState(), useDocumentTabsStore.getState()),');
  });
});

describe('finding 3: a capture is recorded only against the live state it started from', () => {
  const basis = { signature: 's', pagedSignature: 'p', activeTabId: 'a', savedSelections: {}, document: {}, history: {} };
  const now = (over: Partial<plan.ContextCheckpointCaptureNow> = {}): plan.ContextCheckpointCaptureNow => ({
    ...basis, compositorLive: true, halted: false, tabTransitionActive: false, sourceEditActive: false, storeBusy: false, ...over,
  });

  it('drops a capture when the store moved while the tab list still matches', () => {
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now())).toBe(true);
    // An edit lands in the store a render before the tab list catches up.
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ document: {} }))).toBe(false);
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ history: {} }))).toBe(false);
    for (const flag of ['halted', 'tabTransitionActive', 'sourceEditActive', 'storeBusy'] as const) {
      expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ [flag]: true }))).toBe(false);
    }
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ compositorLive: false }))).toBe(false);
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ pagedSignature: 'q' }))).toBe(false);
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ activeTabId: 'b' }))).toBe(false);
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ savedSelections: {} }))).toBe(false);
    expect(plan.contextCheckpointCaptureStillCurrent(basis, now({ signature: 't' }))).toBe(false);
  });

  it('re-checks the live state after the typing wait and again before recording', () => {
    const source = canvasSource();
    const yieldAt = source.indexOf('await yieldToAskInput(undefined, { background: true });');
    const captureAt = source.indexOf('await compositor.captureResidentResourceSnapshotAsync(CONTEXT_RESOURCE_SNAPSHOT_MAX_BYTES,', yieldAt);
    const recordAt = source.indexOf('resourceCheckpointRef.current = {', captureAt);
    expect(yieldAt).toBeGreaterThan(-1);
    expect(source.slice(yieldAt, captureAt)).toContain('if (captureStillCurrent()) try {');
    expect(source.slice(captureAt, recordAt)).toContain('if (captureStillCurrent()) {');
    expect(source).toContain('document: store.document,');
    expect(source).toContain('history: store.history,');
  });

  it('keeps the last checkpoint until the capture is about to rewrite its pixels, and through a refused capture', () => {
    const source = canvasSource();
    const start = source.indexOf('if (captureStillCurrent()) try {');
    const capture = source.slice(start, source.indexOf('if (captureStillCurrent()) {', start));
    // The only drop is inside the callback: before it, a refused or interrupted capture leaves a restorable checkpoint.
    expect(capture.split('resourceCheckpointRef.current = null')).toHaveLength(2);
    expect(capture).toContain('undefined, () => { resourceCheckpointRef.current = null; })');
    const inner = source.slice(source.indexOf("performance.measure('gimpshop:context-checkpoint'", start), source.indexOf('return { ok: false, saved: 0,', start));
    expect(inner.split('resourceCheckpointRef.current = null')).toHaveLength(2);
  });
});
