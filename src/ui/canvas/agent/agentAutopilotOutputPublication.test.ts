// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor, DocumentResourceResidencyWitnessV1, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import { createEmptyDocumentTab, estimateDocumentSessionBytes, type DocumentTabSession } from '@/lib/document/documentTabs';
import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { createHistoryState } from '@/state/history';
import { useEditorStore, type EditorDocumentSession } from '@/state/editorStore';
import { useDocumentLifecycle, type DocumentLifecyclePorts } from '@/ui/canvas/hooks/useDocumentIO';
import {
  consumeAgentAutopilotOutputReceiptV1,
  publishAgentAutopilotOutputV1,
} from './agentAutopilotOutputPublication';

type TransitionQuarantineToken = Parameters<ReturnType<typeof useEditorStore.getState>['quarantineStudioPublicationTransition']>[0];

interface FakeRendererOptions {
  readonly failDuplicateAt?: number;
  readonly leaveFailedResourcesResident?: boolean;
  readonly throwOnDispose?: boolean;
  readonly invalidateSourceAfterDuplicate?: boolean;
  readonly abortAfterDuplicate?: AbortController;
}

interface FakeRenderer {
  readonly compositor: Compositor;
  readonly resident: Set<string>;
  readonly disposed: string[];
  readonly sourceWitnessInvalidated: () => boolean;
  readonly setCurrent: (current: boolean) => void;
  readonly isCurrent: () => boolean;
}

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: session.document?.name ?? id,
    dirty: session.dirty,
    memoryBytes: estimateDocumentSessionBytes(session),
    session,
  };
}

function fakeRenderer(documents: readonly Document[], options: FakeRendererOptions = {}): FakeRenderer {
  const resident = new Set(documents.flatMap((document) => document.layers.map((layer) => layer.id)));
  const disposed: string[] = [];
  const documentWitnesses = new WeakMap<object, Document>();
  const layerWitnesses = new WeakMap<object, string>();
  let duplicateCount = 0;
  let sourceInvalidated = false;
  let current = true;
  const resources = { disposeAll: vi.fn(() => { resident.clear(); }) };
  const compositor = {
    resources,
    isContextLost: () => false,
    captureDocumentResourceWitness: (document: Document): DocumentResourceResidencyWitnessV1 | null => {
      if (!document.layers.every((layer) => resident.has(layer.id))) return null;
      const witness = Object.freeze({});
      documentWitnesses.set(witness, document);
      return witness as DocumentResourceResidencyWitnessV1;
    },
    documentResourceWitnessMatches: (witness: DocumentResourceResidencyWitnessV1): boolean => {
      const document = documentWitnesses.get(witness as object);
      if (!document || (sourceInvalidated && documents[0] === document)) return false;
      return document.layers.every((layer) => resident.has(layer.id));
    },
    captureLayerResourceWitness: (layerId: string): LayerResourceResidencyWitnessV1 | null => {
      if (!resident.has(layerId)) return null;
      const witness = Object.freeze({});
      layerWitnesses.set(witness, layerId);
      return witness as LayerResourceResidencyWitnessV1;
    },
    layerResourceWitnessMatches: (witness: LayerResourceResidencyWitnessV1): boolean => {
      const layerId = layerWitnesses.get(witness as object);
      return layerId !== undefined && resident.has(layerId);
    },
    layerResourceAbsent: (layerId: string): boolean => !resident.has(layerId),
    duplicateLayerResourceChecked: (_source: { readonly id: string }, target: { readonly id: string }): LayerResourceResidencyWitnessV1 | null => {
      const index = duplicateCount;
      duplicateCount += 1;
      if (options.failDuplicateAt === index) throw new Error(`duplicate failed at ${index}`);
      resident.add(target.id);
      if (options.invalidateSourceAfterDuplicate) sourceInvalidated = true;
      options.abortAfterDuplicate?.abort();
      return compositor.captureLayerResourceWitness(target.id, 8, 8);
    },
    disposeLayerResource: (layerId: string): void => {
      disposed.push(layerId);
      if (options.throwOnDispose) throw new Error(`dispose failed for ${layerId}`);
      if (!options.leaveFailedResourcesResident) resident.delete(layerId);
    },
    createLayerTexture: (layer: { readonly id: string }): void => { resident.add(layer.id); },
    invalidate: vi.fn(),
  } as unknown as Compositor;
  return { compositor, resident, disposed, sourceWitnessInvalidated: () => sourceInvalidated, setCurrent: (next) => { current = next; }, isCurrent: () => current };
}

function lifecyclePorts(document: Document | null, renderer: FakeRenderer, showToast = vi.fn()): DocumentLifecyclePorts {
  return {
    document,
    activeDocumentTabIdRef: { current: 'source' },
    activeSpatialContentAwareFillLeaseRef: { current: null },
    activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() },
    latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() },
    cloneRef: { current: null },
    closeLoadedProjectLayers: vi.fn(),
    compositorRef: { current: renderer.compositor },
    confirmDiscardIfNeeded: vi.fn().mockResolvedValue(true),
    deferHeavyWorkRef: { current: new Set() },
    dirtyRef: { current: false },
    documentTabsRef: {
      get current() { return useDocumentTabsStore.getState().tabs; },
      set current(tabs) { useDocumentTabsStore.getState().publish(tabs); },
    },
    documentFileHandlesRef: { current: new Map() },
    documentFileHandleDocumentsRef: { current: new Map() },
    saveInFlightRef: { current: new Set() },
    fileInputRef: { current: null },
    filePickerModeRef: { current: 'open' },
    inlineTextEditRef: { current: null },
    interactionRef: { current: null },
    isPhotoshop: () => false,
    liquifyRef: { current: null },
    moveRef: { current: null },
    normalizeProjectFileName: (name) => name,
    remapImportedProjectIds: (nextDocument) => ({ document: nextDocument, sourceLayerIdByRuntimeId: new Map() }),
    setCloseDocumentRequest: vi.fn(),
    showToast,
    sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive: () => false,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  };
}

function resetStores(): void {
  useDocumentTabsStore.setState({
    tabs: [], activeTabId: null, busy: false, transitioning: false,
    automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map(),
  });
  useEditorStore.setState({
    history: createHistoryState(), dirty: false, savedProjectName: null,
    savedProjectDestination: null, studioPublicationTransitionQuarantine: null,
  });
  useEditorStore.getState().setDocument(null);
}

function sourceFixture(twoLayers = false): { source: Document; session: EditorDocumentSession } {
  const source = createBlankDocument(8, 8, 'Source');
  if (twoLayers) source.layers.push(createRasterLayer({ id: 'source-second', name: 'Second', width: 8, height: 8 }));
  useEditorStore.getState().setDocument(source, { dirty: false });
  const session = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
  return { source, session };
}

function sourceAndInactiveFixture(): {
  source: Document;
  sourceSession: EditorDocumentSession;
  inactiveSession: EditorDocumentSession;
  documents: Document[];
} {
  const source = sourceFixture();
  const inactive = createBlankDocument(8, 8, 'Inactive');
  useEditorStore.getState().setDocument(inactive, { dirty: true });
  const inactiveSession = useEditorStore.getState().captureDocumentSession();
  useEditorStore.getState().restoreDocumentSession(source.session);
  useDocumentTabsStore.getState().publish([
    sessionTab('source', source.session),
    sessionTab('inactive', inactiveSession),
  ], 'source');
  useDocumentTabsStore.setState({ savedDocumentByTabId: new Map([['source', source.source]]) });
  return { source: source.source, sourceSession: source.session, inactiveSession, documents: [source.source, inactive] };
}

function rendererCurrent(renderer: FakeRenderer): boolean {
  return renderer.isCurrent();
}

function publicationPorts(
  result: { current: ReturnType<typeof useDocumentLifecycle> },
  renderer: FakeRenderer,
  setLoadedDocument?: ReturnType<typeof vi.fn>,
) {
  return {
    compositor: renderer.compositor,
    isCurrentCompositor: () => rendererCurrent(renderer),
    runAsNewDocumentTab: result.current.runAsNewDocumentTab,
    setLoadedDocument: setLoadedDocument ?? result.current.setLoadedDocument,
  };
}


function quarantineCapture(): { readonly token: () => TransitionQuarantineToken | null; readonly finish: () => void } {
  const original = useEditorStore.getState().quarantineStudioPublicationTransition;
  const spy = vi.spyOn(useEditorStore.getState(), 'quarantineStudioPublicationTransition');
  let captured: TransitionQuarantineToken | null = null;
  spy.mockImplementation((nextToken, phase, reason) => {
    captured = nextToken;
    original(nextToken, phase, reason);
  });
  return {
    token: () => captured,
    finish: () => {
      spy.mockRestore();
      if (captured && useEditorStore.getState().studioPublicationTransitionQuarantine !== null) {
        useEditorStore.getState().recoverStudioPublicationTransition(captured);
      }
    },
  };
}


beforeEach(resetStores);
afterEach(() => {
  resetStores();
});

describe('publishAgentAutopilotOutputV1', () => {
  it('publishes an editable output, preserves inactive tabs, and mints a current one-use receipt', async () => {
    const { source, sourceSession, inactiveSession, documents } = sourceAndInactiveFixture();
    const renderer = fakeRenderer(documents);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));

    expect(published.code).toBe('prepared');
    if (published.code !== 'prepared') return;
    expect(published.stopped).toBe(false);
    expect(published.document).not.toBe(source);
    expect(useEditorStore.getState().document).toBe(published.document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    const baselineTabs = useDocumentTabsStore.getState().tabs;
    expect(baselineTabs.map((tab) => tab.id)).toEqual(['source', 'inactive', published.tabId]);
    expect(baselineTabs.find((tab) => tab.id === 'source')).toMatchObject({ title: 'Source', dirty: false, memoryBytes: expect.any(Number), session: sourceSession });
    expect(baselineTabs.find((tab) => tab.id === 'inactive')).toMatchObject({ title: 'Inactive', dirty: true, memoryBytes: expect.any(Number), session: inactiveSession });
    expect(useDocumentTabsStore.getState().savedDocumentByTabId.get('source')).toBe(source);
    const outputTab = baselineTabs.find((tab) => tab.id === published.tabId);
    expect(outputTab).toBeDefined();
    expect(consumeAgentAutopilotOutputReceiptV1(published.receipt, {
      sourceDocument: source, sourceTabId: 'source', document: published.document, tabId: published.tabId,
    })).toBe(true);
    expect(consumeAgentAutopilotOutputReceiptV1(published.receipt, {
      sourceDocument: source, sourceTabId: 'source', document: published.document, tabId: published.tabId,
    })).toBe(false);
    expect(consumeAgentAutopilotOutputReceiptV1(published.receipt, {
      sourceDocument: source, sourceTabId: 'source', document: published.document, tabId: published.tabId,
    })).toBe(false);
  });

  it('rejects a receipt after tab reorder, output rename, or an extra tab changes the published manifest', async () => {
    const { source, documents } = sourceAndInactiveFixture();
    const renderer = fakeRenderer(documents);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));
    expect(published.code).toBe('prepared');
    if (published.code !== 'prepared') return;
    const tabs = useDocumentTabsStore.getState().tabs;
    const outputTab = tabs.find((tab) => tab.id === published.tabId);
    expect(outputTab).toBeDefined();
    useDocumentTabsStore.getState().publish([
      tabs[1]!, { ...outputTab!, title: 'Renamed output' }, tabs[0]!, createEmptyDocumentTab('extra'),
    ], published.tabId);
    expect(consumeAgentAutopilotOutputReceiptV1(published.receipt, {
      sourceDocument: source, sourceTabId: 'source', document: published.document, tabId: published.tabId,
    })).toBe(false);
  });

  it('rejects a valid receipt after the output tab is no longer current', async () => {
    const { source } = sourceFixture();
    const renderer = fakeRenderer([source]);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));
    expect(published.code).toBe('prepared');
    if (published.code !== 'prepared') return;
    useDocumentTabsStore.getState().publish(useDocumentTabsStore.getState().tabs, 'source');
    expect(consumeAgentAutopilotOutputReceiptV1(published.receipt, {
      sourceDocument: source, sourceTabId: 'source', document: published.document, tabId: published.tabId,
    })).toBe(false);
  });

  it.each(['source model', 'output model', 'output session', 'renderer'] as const)('rejects a receipt after an in-place %s mutation', async (mutation) => {
    const { source } = sourceFixture();
    const renderer = fakeRenderer([source]);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));
    expect(published.code).toBe('prepared');
    if (published.code !== 'prepared') return;
    if (mutation === 'source model') source.name = 'Source mutated in place';
    if (mutation === 'output model') published.document.layers[0]!.name = 'Output mutated in place';
    if (mutation === 'output session') useEditorStore.setState({ dirty: false });
    if (mutation === 'renderer') renderer.setCurrent(false);
    expect(consumeAgentAutopilotOutputReceiptV1(published.receipt, {
      sourceDocument: source, sourceTabId: 'source', document: published.document, tabId: published.tabId,
    })).toBe(false);
  });

  it('publishes into an active empty tab without dropping inactive document residency', async () => {
    const inactive = sourceFixture();
    useEditorStore.getState().setDocument(null);
    useDocumentTabsStore.getState().publish([
      createEmptyDocumentTab('source'),
      sessionTab('inactive', inactive.session),
    ], 'source');
    const renderer = fakeRenderer([inactive.source]);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(null, renderer)));
    const quarantine = quarantineCapture();

    try {
      const published = await publishAgentAutopilotOutputV1({
        sourceDocument: null, sourceTabId: null, signal: new AbortController().signal,
      }, publicationPorts(result, renderer));

      expect(published.code).toBe('prepared');
      expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source', 'inactive']);
      expect(useDocumentTabsStore.getState().tabs.find((tab) => tab.id === 'inactive')?.session).toEqual(inactive.session);
      expect(useEditorStore.getState().document).not.toBeNull();
    } finally {
      quarantine.finish();
    }
  });

  it('cleans all owned resources after an install failure proven absent', async () => {
    const { source } = sourceFixture(true);
    const renderer = fakeRenderer([source], { failDuplicateAt: 1 });
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));

    expect(published.code).toBe('publication-failed');
    expect(renderer.disposed.length).toBeGreaterThan(0);
    expect(renderer.resident).toEqual(new Set(source.layers.map((layer) => layer.id)));
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBeNull();
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('quarantines an install whose failed cleanup cannot prove absence', async () => {
    const { source } = sourceFixture(true);
    const renderer = fakeRenderer([source], { failDuplicateAt: 1, leaveFailedResourcesResident: true });
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const quarantineOriginal = useEditorStore.getState().quarantineStudioPublicationTransition;
    const quarantine = vi.spyOn(useEditorStore.getState(), 'quarantineStudioPublicationTransition');
    let token: TransitionQuarantineToken | null = null;
    quarantine.mockImplementation((nextToken, phase, reason) => {
      token = nextToken;
      quarantineOriginal(nextToken, phase, reason);
    });

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));

    expect(published.code).toBe('recovery-required');
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toMatchObject({ kind: 'studio-publication' });
    expect(token).not.toBeNull();
    quarantine.mockRestore();
    useEditorStore.getState().recoverStudioPublicationTransition(token!);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('quarantines when a post-install source witness fails and disposal cannot prove absence', async () => {
    const { source } = sourceFixture();
    const renderer = fakeRenderer([source], { invalidateSourceAfterDuplicate: true, throwOnDispose: true });
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const quarantineOriginal = useEditorStore.getState().quarantineStudioPublicationTransition;
    const quarantine = vi.spyOn(useEditorStore.getState(), 'quarantineStudioPublicationTransition');
    let token: TransitionQuarantineToken | null = null;
    quarantine.mockImplementation((nextToken, phase, reason) => {
      token = nextToken;
      quarantineOriginal(nextToken, phase, reason);
    });

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));

    expect(published.code).toBe('recovery-required');
    expect(renderer.sourceWitnessInvalidated()).toBe(true);
    quarantine.mockRestore();
    useEditorStore.getState().recoverStudioPublicationTransition(token!);
  });

  it('returns cancelled after Stop arrives during installation and proves cleanup', async () => {
    const { source } = sourceFixture();
    const stop = new AbortController();
    const renderer = fakeRenderer([source], { abortAfterDuplicate: stop });
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: stop.signal,
    }, publicationPorts(result, renderer));

    expect(published.code).toBe('cancelled');
    expect(renderer.disposed.length).toBeGreaterThan(0);
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBeNull();
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('returns recovery-required when setLoadedDocument throws before mutation because publication is uncertain', async () => {
    const { source } = sourceFixture();
    const renderer = fakeRenderer([source]);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const quarantineOriginal = useEditorStore.getState().quarantineStudioPublicationTransition;
    const quarantine = vi.spyOn(useEditorStore.getState(), 'quarantineStudioPublicationTransition');
    let token: TransitionQuarantineToken | null = null;
    quarantine.mockImplementation((nextToken, phase, reason) => {
      token = nextToken;
      quarantineOriginal(nextToken, phase, reason);
    });
    const setLoadedDocument = vi.fn(() => { throw new Error('installation rejected'); });

    try {
      const published = await publishAgentAutopilotOutputV1({
        sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
      }, publicationPorts(result, renderer, setLoadedDocument));

      expect(published.code).toBe('recovery-required');
      expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toMatchObject({ kind: 'studio-publication', phase: 'restoring' });
      expect(useEditorStore.getState().document).toBe(source);
    } finally {
      quarantine.mockRestore();
      if (token && useEditorStore.getState().studioPublicationTransitionQuarantine !== null) {
        useEditorStore.getState().recoverStudioPublicationTransition(token);
      }
    }
  });

  it('quarantines when setLoadedDocument mutates then throws', async () => {
    const { source } = sourceFixture();
    const renderer = fakeRenderer([source]);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const quarantineOriginal = useEditorStore.getState().quarantineStudioPublicationTransition;
    const quarantine = vi.spyOn(useEditorStore.getState(), 'quarantineStudioPublicationTransition');
    let token: TransitionQuarantineToken | null = null;
    quarantine.mockImplementation((nextToken, phase, reason) => {
      token = nextToken;
      quarantineOriginal(nextToken, phase, reason);
    });
    const setLoadedDocument = vi.fn((document: Document, options: { transitionToken?: TransitionQuarantineToken }) => {
      result.current.setLoadedDocument(document, options);
      throw new Error('subscriber failed after mutation');
    });

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer, setLoadedDocument));

    expect(published.code).toBe('recovery-required');
    expect(token).not.toBeNull();
    quarantine.mockRestore();
    useEditorStore.getState().recoverStudioPublicationTransition(token!);
    expect(useEditorStore.getState().document).toBe(source);
  });

  it('quarantines a throwing final tab capture after output mutation', async () => {
    const { source } = sourceFixture();
    const renderer = fakeRenderer([source]);
    const ports = lifecyclePorts(source, renderer);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const quarantineOriginal = useEditorStore.getState().quarantineStudioPublicationTransition;
    const quarantine = vi.spyOn(useEditorStore.getState(), 'quarantineStudioPublicationTransition');
    let token: TransitionQuarantineToken | null = null;
    quarantine.mockImplementation((nextToken, phase, reason) => {
      token = nextToken;
      quarantineOriginal(nextToken, phase, reason);
    });
    let output: Document | null = null;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (output && state.tabs.some((tab) => tab.session?.document === output)) throw new Error('final tab capture subscriber failed');
    });
    const setLoadedDocument = vi.fn((document: Document, options: Parameters<typeof result.current.setLoadedDocument>[1]) => {
      output = document;
      result.current.setLoadedDocument(document, options);
    });

    try {
      const published = await publishAgentAutopilotOutputV1({
        sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
      }, publicationPorts(result, renderer, setLoadedDocument));
      expect(published.code).toBe('recovery-required');
      expect(token).not.toBeNull();
      quarantine.mockRestore();
      useEditorStore.getState().recoverStudioPublicationTransition(token!);
      expect(useEditorStore.getState().document).toBe(source);
    } finally {
      unsubscribe();
    }
  });

  it('returns a prepared stopped output when Stop arrives after publication', async () => {
    const { source } = sourceFixture();
    const stop = new AbortController();
    const renderer = fakeRenderer([source]);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));
    const setLoadedDocument = vi.fn((document: Document, options: Parameters<typeof result.current.setLoadedDocument>[1]) => {
      result.current.setLoadedDocument(document, options);
      stop.abort();
    });

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: stop.signal,
    }, publicationPorts(result, renderer, setLoadedDocument));

    expect(published.code).toBe('prepared');
    if (published.code !== 'prepared') return;
    expect(published.stopped).toBe(true);
    expect(useEditorStore.getState().document).toBe(published.document);
  });

  it('refuses an over-capacity source before allocating output resources', async () => {
    const source = createBlankDocument(12000, 12000, 'Large source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const renderer = fakeRenderer([source]);
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, renderer)));

    const published = await publishAgentAutopilotOutputV1({
      sourceDocument: source, sourceTabId: 'source', signal: new AbortController().signal,
    }, publicationPorts(result, renderer));

    expect(published.code).toBe('memory-capacity-exceeded');
    expect(renderer.disposed).toEqual([]);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source']);
    expect(useEditorStore.getState().document).toBe(source);
  });
});
