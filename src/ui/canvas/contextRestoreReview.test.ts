import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument, setDocumentSelection } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState, pushCommand, type Command, type HistoryState } from '@/state/history';
import type { DocumentTabSession } from '@/lib/document/documentTabs';

import { restoreContextFromCheckpoint } from './contextRestoreApply';
import { planContextRestore } from './contextRestorePlan';
import { resourceCheckpointSignature } from './snapshot/snapshotEncode';

function cmd(label: string): Command {
  return { label, do: () => {}, undo: () => {} };
}

function makeFakeTab(id: string, docId: string, history: HistoryState) {
  return { id, session: { document: { id: docId }, history } };
}

function resetStoresWithDoc() {
  useEditorStore.setState({ savedSelections: {}, effectDraft: null, opacityDraft: null });
  useDocumentTabsStore.setState({
    tabs: [],
    activeTabId: null,
    busy: false,
    transitioning: false,
    automationLease: null,
    automationIsolation: null,
    savedDocumentByTabId: new Map(),
  });
  const layers = [
    createRasterLayer({ id: 'layer-1', name: 'Layer 1', width: 2, height: 1 }),
  ];
  const doc = setDocumentSelection(
    createDocument({ name: 'Photo', width: 2, height: 1, layers, activeLayerId: 'layer-1' }),
    createSelectionFromMask(2, 1, new Float32Array([1, 0])),
  );
  useEditorStore.getState().setDocument(doc);
  const session = useEditorStore.getState().captureDocumentSession();
  const tab: DocumentTabSession = {
    id: 'tab-1',
    title: 'Photo',
    kind: 'document',
    dirty: session.dirty,
    memoryBytes: 0,
    session,
  };
  useDocumentTabsStore.getState().publish([tab], 'tab-1');
  return tab;
}

describe('context restore review round 1 repros', () => {
  beforeEach(() => {
    resetStoresWithDoc();
  });

  it('Finding 1 (NO-DELETE / CRASH-BETWEEN-WRITES): failed publishActiveSession must not drain resourceOwner paged resources', () => {
    const baseHistory = pushCommand(createHistoryState(), cmd('Brush'));
    const capturedTabs = [makeFakeTab('a', 'doc-a', baseHistory), makeFakeTab('b', 'doc-b', createHistoryState())];
    const liveTabs = [makeFakeTab('a', 'doc-a', pushCommand(baseHistory, cmd('Invert'))), makeFakeTab('b', 'doc-b', createHistoryState())];

    const ownerPages = new Map<string, string>([['cold-layer-b', 'page-handle']]);
    const targetPages = new Map<string, string>();
    const owner = {
      pagedResourceSignature: () => JSON.stringify([true, ...[...ownerPages.keys()].sort()]),
      transferPagedResourcesTo: () => {
        for (const [k, v] of ownerPages) targetPages.set(k, v);
        ownerPages.clear();
      },
    };
    const pagedSigBefore = owner.pagedResourceSignature();

    const outcome = restoreContextFromCheckpoint({
      checkpoint: {
        signature: 'old',
        pagedSignature: pagedSigBefore,
        tabs: capturedTabs,
        activeTabId: 'a',
        snapshot: { id: 'snap' },
      },
      resourceOwner: owner,
      target: {
        restoreResourceSnapshot: () => {},
        adoptPagedResources: (o) => o.transferPagedResourcesTo(),
      },
      currentSignature: 'new',
      currentTabs: liveTabs,
      currentActiveTabId: 'a',
      currentActiveHistory: liveTabs[0]!.session.history,
      tabTransitionActive: false,
      publishActiveSession: () => {
        throw new Error('effect draft open');
      },
      publishTabs: () => {},
    });

    expect(outcome).toEqual({ kind: 'none', reason: 'restore-failed' });
    expect(ownerPages.has('cold-layer-b')).toBe(true);
    expect(owner.pagedResourceSignature()).toBe(pagedSigBefore);
    expect(targetPages.size).toBe(0);
  });

  it('Finding 2 (CRASH-BETWEEN-WRITES): failed publishTabs must not leave useEditorStore rolled back while tabs stay live', () => {
    const checkpointTab = useDocumentTabsStore.getState().tabs[0]!;
    const checkpointSig = resourceCheckpointSignature([checkpointTab]);
    const checkpointDoc = useEditorStore.getState().document!;

    useEditorStore.getState().setLayerOpacity('layer-1', 0.5);
    const liveSession = useEditorStore.getState().captureDocumentSession();
    const liveDoc = liveSession.document!;
    const liveTab: DocumentTabSession = { ...checkpointTab, dirty: liveSession.dirty, session: liveSession };
    useDocumentTabsStore.getState().publish([liveTab], 'tab-1');

    const outcome = restoreContextFromCheckpoint({
      checkpoint: {
        signature: checkpointSig,
        pagedSignature: '[false]',
        tabs: [checkpointTab],
        activeTabId: 'tab-1',
        snapshot: { id: 'snap' },
      },
      resourceOwner: { pagedResourceSignature: () => '[false]' },
      target: { restoreResourceSnapshot: () => {}, adoptPagedResources: () => {} },
      currentSignature: resourceCheckpointSignature([liveTab]),
      currentTabs: [liveTab],
      currentActiveTabId: 'tab-1',
      currentActiveHistory: useEditorStore.getState().history,
      tabTransitionActive: false,
      publishActiveSession: (session) => useEditorStore.getState().restoreDocumentSession(session),
      publishTabs: () => {
        throw new Error('tab store publish failed');
      },
    });

    expect(outcome).toEqual({ kind: 'none', reason: 'restore-failed' });
    expect(useDocumentTabsStore.getState().tabs[0]?.session?.document).toBe(liveDoc);
    expect(useEditorStore.getState().document).toBe(liveDoc);
    expect(useEditorStore.getState().document).not.toBe(checkpointDoc);
  });

  it('Finding 3 (LEASE-FENCE / RECOVER-NOT-DROP): lagging currentTabs/currentSignature must not bypass currentActiveHistory or tabTransitionActive via exact', () => {
    const h0 = pushCommand(pushCommand(createHistoryState(), cmd('One')), cmd('Two'));
    const capturedTabs = [makeFakeTab('a', 'doc-a', h0)];

    const afterUndo: HistoryState = { ...h0, undoStack: h0.undoStack.slice(0, 1), redoStack: [h0.undoStack[1]!] };
    const hLive = pushCommand(afterUndo, cmd('Three'));

    const plan = planContextRestore({
      checkpoint: { signature: 'sig-h0', pagedSignature: '[false]', tabs: capturedTabs, activeTabId: 'a' },
      hasResourceOwner: true,
      currentSignature: 'sig-h0',
      currentPagedSignature: '[false]',
      currentTabs: capturedTabs,
      currentActiveTabId: 'a',
      currentActiveHistory: hLive,
    });

    const calls: string[] = [];
    const outcome = restoreContextFromCheckpoint({
      checkpoint: { signature: 'sig-h0', pagedSignature: '[false]', tabs: capturedTabs, activeTabId: 'a', snapshot: {} },
      resourceOwner: { pagedResourceSignature: () => '[false]' },
      target: {
        restoreResourceSnapshot: () => { calls.push('snapshot'); },
        adoptPagedResources: () => { calls.push('paged'); },
      },
      currentSignature: 'sig-h0',
      currentTabs: capturedTabs,
      currentActiveTabId: 'a',
      currentActiveHistory: hLive,
      tabTransitionActive: true,
      publishActiveSession: () => { calls.push('active'); },
      publishTabs: () => { calls.push('tabs'); },
    });
    expect(outcome).toEqual({ kind: 'none', reason: 'tab-transition' });
    expect(calls).toEqual([]);
    expect(plan.kind).not.toBe('exact');
  });

  it('Finding 4 (NO-DELETE / RECOVER-NOT-DROP): checkpoint restore leaves savedSelections desynchronized and breaks Undo', () => {
    const store = useEditorStore.getState();
    expect(store.saveActiveSelection('Sky')).toBe('saved');
    const skyId = useEditorStore.getState().savedSelectionsForDocument()[0]!.id;
    const sessionAtCheckpoint = useEditorStore.getState().captureDocumentSession();
    const savedSelectionsAtCheckpoint = useEditorStore.getState().savedSelections;
    const checkpointTab: DocumentTabSession = {
      ...useDocumentTabsStore.getState().tabs[0]!,
      dirty: sessionAtCheckpoint.dirty,
      session: sessionAtCheckpoint,
    };
    useDocumentTabsStore.getState().publish([checkpointTab], 'tab-1');
    const checkpointSig = resourceCheckpointSignature([checkpointTab]);

    expect(useEditorStore.getState().deleteSavedSelection(skyId)).toBe('deleted');
    expect(useEditorStore.getState().savedSelectionsForDocument()).toHaveLength(0);
    const liveSession = useEditorStore.getState().captureDocumentSession();
    const liveTab: DocumentTabSession = { ...checkpointTab, dirty: liveSession.dirty, session: liveSession };
    useDocumentTabsStore.getState().publish([liveTab], 'tab-1');

    const outcome = restoreContextFromCheckpoint({
      checkpoint: {
        signature: checkpointSig,
        pagedSignature: '[false]',
        tabs: [checkpointTab],
        activeTabId: 'tab-1',
        snapshot: { id: 'snap' },
        savedSelections: savedSelectionsAtCheckpoint,
      },
      resourceOwner: { pagedResourceSignature: () => '[false]' },
      target: { restoreResourceSnapshot: () => {}, adoptPagedResources: () => {} },
      currentSignature: resourceCheckpointSignature([liveTab]),
      currentTabs: [liveTab],
      currentActiveTabId: 'tab-1',
      currentActiveHistory: useEditorStore.getState().history,
      currentSavedSelections: useEditorStore.getState().savedSelections,
      tabTransitionActive: false,
      publishActiveSession: (session) => useEditorStore.getState().restoreDocumentSession(session),
      publishTabs: (tabs, activeTabId) => useDocumentTabsStore.getState().publish(tabs, activeTabId),
    });

    // Saved selections live outside the session, so a window that changed them is not resumed:
    // the store keeps the live state and Undo keeps working.
    expect(outcome).toEqual({ kind: 'none', reason: 'saved-selections-changed' });
    expect(useEditorStore.getState().history).toBe(liveSession.history);
    expect(() => useEditorStore.getState().undo()).not.toThrow();
    expect(useEditorStore.getState().savedSelectionsForDocument()).toHaveLength(1);
  });
});