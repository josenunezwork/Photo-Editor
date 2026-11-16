import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type * as TS from 'typescript';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CreativeStudioSelectedIntentV1 } from '@/automationRuntime/creativeStudioArtifactController';
import type { DocumentResourceResidencyWitnessV1, LayerResourceResidencyWitnessV1 } from '@/engine/Compositor';
import type { StudioDigest, StudioReceiptV1, CreativeStudioSessionV1 } from '@/lib/automation/studio/contracts';
import { automationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { estimateDocumentRetainedBytes, estimateDocumentSessionBytes, MAX_DOCUMENT_TABS_SESSION_BYTES } from '@/lib/document/documentTabs';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore, type DocumentTransitionToken } from '@/state/editorStore';

const host = vi.hoisted(() => ({
  prepare: vi.fn(),
  claim: vi.fn(),
  seal: vi.fn(),
  complete: vi.fn(),
  release: vi.fn(),
}));

vi.mock('./creativeStudioCanvasArtifactHost', () => ({
  prepareCreativeStudioCanvasPublicationV1: host.prepare,
  claimCreativeStudioCanvasPublicationV1: host.claim,
  sealCreativeStudioCanvasPublicationV1: host.seal,
  completeCreativeStudioCanvasPublicationV1: host.complete,
  releaseCreativeStudioCanvasPublicationV1: host.release,
}));

import { publishCreativeStudioCanvasSelectionV1 } from './creativeStudioCanvasPublication';
import type { ClaimedCreativeStudioCanvasPublicationV1, CreativeStudioCanvasEnvironmentV1 } from './creativeStudioCanvasArtifactHost';

const digest = (value: string): StudioDigest => value.repeat(64) as StudioDigest;
const intent = Object.freeze(Object.create(null)) as CreativeStudioSelectedIntentV1;
const capability = Object.freeze(Object.create(null));

function fixture() {
  const source = createDocument({ id: 'source-document', name: 'Source', width: 1, height: 1, layers: [], layoutFrames: [] });
  useEditorStore.getState().setDocument(source, { dirty: true });
  const resourceBridge = Object.freeze({ bridge: true });
  useEditorStore.getState().setResourceBridge(resourceBridge as never);
  const sourceSession = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({
    tabs: [{ id: 'source-tab', title: 'Source', kind: 'document', dirty: true, memoryBytes: 0, session: sourceSession }],
    activeTabId: 'source-tab',
    busy: false,
    transitioning: false,
    automationLease: null,
    automationIsolation: null,
    savedDocumentByTabId: new Map(),
  });

  const first = createRasterLayer({ id: 'studio-runtime-a-image', name: 'Image', width: 1, height: 1 });
  const second = createRasterLayer({ id: 'studio-runtime-a-body', name: 'Body', width: 1, height: 1 });
  const document = createDocument({
    id: 'studio-document-a',
    name: 'Creative Studio Composition',
    width: 1,
    height: 1,
    layers: [first, second],
    activeLayerId: second.id,
    layoutFrames: [],
  });
  const resident = new Map<string, Readonly<{ width: number; height: number }>>();
  let failInstallAt = Number.POSITIVE_INFINITY;
  let candidateResourceDrift = false;
  let installs = 0;
  const compositor = {
    captureCompositeSample: vi.fn(),
    captureDocumentResourceWitness: vi.fn(() => Object.freeze(Object.create(null)) as DocumentResourceResidencyWitnessV1),
    captureLayerResourceWitness: vi.fn((id: string) => resident.has(id)
      ? Object.freeze({ id }) as unknown as LayerResourceResidencyWitnessV1
      : null),
    disposeLayerResource: vi.fn((id: string) => { resident.delete(id); }),
    documentResourceWitnessMatches: vi.fn(() => true),
    installLayerPixelsChecked: vi.fn((layer: typeof first, width: number, height: number) => {
      installs += 1;
      if (installs === failInstallAt) return false;
      resident.set(layer.id, { width, height });
      return true;
    }),
    isContextLost: vi.fn(() => false),
    layerResourceAbsent: vi.fn((id: string) => !resident.has(id)),
    layerResourceMatches: vi.fn((id: string, width: number, height: number) => {
      const entry = resident.get(id);
      return entry?.width === width && entry.height === height;
    }),
    layerResourceWitnessMatches: vi.fn((witness: LayerResourceResidencyWitnessV1) => !candidateResourceDrift && resident.has((witness as unknown as { readonly id: string }).id)),
    readCompositePixelsSrgb: vi.fn(),
  };
  const environment: CreativeStudioCanvasEnvironmentV1 = {
    document: source,
    history: sourceSession.history,
    resourceBridge,
    compositor,
    activeTabId: 'source-tab',
    documentReplacementEpoch: useEditorStore.getState().documentReplacementEpoch,
    canvasGeneration: 7,
  };
  const receipt = Object.freeze({
    version: 'creative-studio-v1', kind: 'studio-receipt', briefDigest: digest('a'),
    source: Object.freeze({ sourceDigest: digest('b'), sourceRevision: 1 }), generation: 1,
    candidateDigest: digest('c'), materializationDigest: digest('d'), previewDigest: digest('e'),
    evidenceDigest: digest('f'), decisionDigest: digest('1'), materializerVersion: 'creative-studio-materializer-v1',
    mappingVersion: 'creative-studio-materialization-mapping-v1', publicationKind: 'new-unsaved-editable-tab', revision: 1, outcome: 'published',
  }) as StudioReceiptV1;
  const session = Object.freeze({
    version: 'creative-studio-v1', kind: 'creative-studio-session', phase: 'published', briefDigest: digest('a'),
    source: receipt.source, generation: 1, candidateDigests: Object.freeze([digest('c')]), selectedCandidateDigest: digest('c'),
    publishedReceiptDigest: digest('2'),
  }) as CreativeStudioSessionV1;
  const claimed: ClaimedCreativeStudioCanvasPublicationV1 = Object.freeze({
    document,
    layers: Object.freeze([
      Object.freeze({ layer: first, width: 1, height: 1, pixels: new Uint8Array([1, 2, 3, 255]) }),
      Object.freeze({ layer: second, width: 1, height: 1, pixels: new Uint8Array([4, 5, 6, 255]) }),
    ]),
    sourceEnvironment: environment,
    sourceRevision: source.revision,
  });
  const documentFileHandles = new Map<string, FileSystemFileHandle>();
  const documentFileHandleDocuments = new Map<string, EditorDocument>();
  const input = {
    intent,
    dependencies: {
      readEnvironment: () => {
        const editor = useEditorStore.getState();
        const tabs = useDocumentTabsStore.getState();
        return editor.document === source && editor.history === sourceSession.history && tabs.activeTabId === 'source-tab'
          ? environment
          : null;
      },
    },
    documentFileHandles,
    documentFileHandleDocuments,
  };
  return {
    source, sourceSession, document, first, second, resident, compositor, claimed, receipt, session, input,
    failAt: (ordinal: number) => { failInstallAt = ordinal; },
    driftCandidateResource: () => { candidateResourceDrift = true; },
  };
}

describe('Creative Studio Canvas publication', () => {
  beforeEach(() => {
    useDocumentTabsStore.setState({
      tabs: [], activeTabId: null, busy: false, transitioning: false,
      automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map(),
    });
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().setResourceBridge(null);
    host.prepare.mockReset().mockResolvedValue({ code: 'prepared', capability });
    host.claim.mockReset();
    host.seal.mockReset().mockReturnValue(true);
    host.complete.mockReset();
    host.release.mockReset().mockReturnValue(true);
  });

  it('publishes exactly one dirty unsaved revision-1 tab and retains the exact source session', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    const sourceHandle = Object.freeze({ name: 'source.gimpshop' }) as unknown as FileSystemFileHandle;
    value.input.documentFileHandles.set('source-tab', sourceHandle);
    value.input.documentFileHandleDocuments.set('source-tab', value.source);

    const result = await publishCreativeStudioCanvasSelectionV1(value.input);

    expect(result).toMatchObject({ code: 'published', persistence: 'not-attempted', intentRetained: false });
    const tabs = useDocumentTabsStore.getState();
    expect(tabs.tabs).toHaveLength(2);
    expect(tabs.activeTabId).toBe(result.code === 'published' ? result.tabId : null);
    expect(tabs.busy).toBe(false);
    expect(tabs.transitioning).toBe(false);
    expect(tabs.tabs[0]?.session?.document).toBe(value.source);
    expect(tabs.tabs[0]?.session?.history).toBe(value.sourceSession.history);
    expect(tabs.tabs[1]).toMatchObject({ kind: 'document', dirty: true });
    expect(tabs.tabs[1]?.session?.document).toBe(value.document);
    expect(tabs.tabs[1]?.session?.history.undoStack).toEqual([]);
    expect(tabs.tabs[1]?.session?.history.redoStack).toEqual([]);
    expect(tabs.savedDocumentByTabId.size).toBe(0);
    expect(value.input.documentFileHandles).toEqual(new Map([['source-tab', sourceHandle]]));
    expect(value.input.documentFileHandleDocuments).toEqual(new Map([['source-tab', value.source]]));
    expect(useEditorStore.getState()).toMatchObject({ document: value.document, dirty: true, savedProjectName: null, savedProjectDestination: null });
    expect(value.document.revision).toBe(1);
    expect(value.document.layoutFrames).toEqual([]);
    expect(value.resident.size).toBe(2);
    expect(value.compositor.disposeLayerResource).not.toHaveBeenCalled();
    expect(host.release).toHaveBeenCalledOnce();
    if (result.code === 'published') {
      expect(JSON.stringify({ receipt: result.receipt, session: result.session }))
        .not.toMatch(/studio-tab|studio-document|studio-runtime|layer-/);
    }
  });

  it('rejects source drift after asynchronous preparation before any GPU install', async () => {
    const value = fixture();
    host.prepare.mockImplementationOnce(async () => {
      value.source.revision += 1;
      return { code: 'prepared', capability };
    });
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
      code: 'source-stale', intentRetained: false,
    });
    expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    expect(host.release).toHaveBeenCalledOnce();
  });

  it('rejects source GPU resource drift after transition acquisition before any candidate install', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    value.compositor.documentResourceWitnessMatches.mockReturnValueOnce(false);

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
      code: 'publication-failed', intentRetained: false,
    });
    expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBeNull();
  });

  it('disposes every successful partial install and restores the exact source tab', async () => {
    const value = fixture();
    value.failAt(2);
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({ code: 'publication-failed', intentRetained: false });

    expect(value.compositor.installLayerPixelsChecked).toHaveBeenCalledTimes(2);
    expect(value.compositor.disposeLayerResource).toHaveBeenCalledExactlyOnceWith(value.first.id);
    expect(value.resident.size).toBe(0);
    expect(useEditorStore.getState().document).toBe(value.source);
    expect(useEditorStore.getState().history).toBe(value.sourceSession.history);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('source-tab');
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    expect(useDocumentTabsStore.getState().transitioning).toBe(false);
  });

  it('records a successful allocation before its residency witness and disposes it on witness failure', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    value.compositor.captureLayerResourceWitness.mockReturnValueOnce(null);

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
      code: 'publication-failed', intentRetained: false,
    });

    expect(value.compositor.installLayerPixelsChecked).toHaveBeenCalledOnce();
    expect(value.compositor.disposeLayerResource).toHaveBeenCalledExactlyOnceWith(value.first.id);
    expect(value.resident.size).toBe(0);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBeNull();
  });

  it('retains the selected intent when the tab-count gate rejects before preparation', async () => {
    const value = fixture();
    const sourceTab = useDocumentTabsStore.getState().tabs[0]!;
    useDocumentTabsStore.setState({
      tabs: [sourceTab, ...Array.from({ length: 23 }, (_, index) => ({
        id: `other-${index}`, title: `Other ${index}`, kind: 'empty' as const, dirty: false, memoryBytes: 0, session: null,
      }))],
    });
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toEqual(expect.objectContaining({
      code: 'tab-capacity-exceeded', intentRetained: true,
    }));
    expect(host.prepare).not.toHaveBeenCalled();
    expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
  });

  it('cancels while queued for the shared lock without consuming or preparing the intent', async () => {
    const value = fixture();
    let release!: () => void;
    let acquired!: () => void;
    const acquiredLock = new Promise<void>((resolve) => { acquired = resolve; });
    const held = automationExecutionGate.runExclusive(() => new Promise<void>((resolve) => {
      release = resolve;
      acquired();
    }));
    await acquiredLock;
    const controller = new AbortController();
    const pending = publishCreativeStudioCanvasSelectionV1({ ...value.input, signal: controller.signal });
    controller.abort();
    await expect(pending).resolves.toEqual(expect.objectContaining({ code: 'cancelled', intentRetained: true }));
    expect(host.prepare).not.toHaveBeenCalled();
    expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
    release();
    await held;
  });

  it('rejects an active-tab baseline bound to a different document before any candidate allocation', async () => {
    const value = fixture();
    const active = useDocumentTabsStore.getState().tabs[0]!;
    const otherDocument = createDocument({ id: 'other-document', name: 'Other', width: 1, height: 1, layers: [] });
    useDocumentTabsStore.setState({
      tabs: [{
        ...active,
        session: active.session && { ...active.session, document: otherDocument },
      }],
    });
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
      code: 'source-stale', intentRetained: false,
    });
    expect(useDocumentTabsStore.getState().tabs[0]?.memoryBytes).toBe(0);
    expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
  });

  it('canonicalizes an ordinarily stale active-tab mirror before publishing', async () => {
    const value = fixture();
    const active = useDocumentTabsStore.getState().tabs[0]!;
    useDocumentTabsStore.setState({
      tabs: [{
        ...active,
        title: 'Stale title',
        dirty: false,
        memoryBytes: 0,
        session: active.session && {
          ...active.session,
          viewport: { ...active.session.viewport, zoom: active.session.viewport.zoom + 0.25 },
          selectedLayerIds: ['stale-selection'],
        },
      }],
    });
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
      code: 'published', intentRetained: false,
    });
    expect(useDocumentTabsStore.getState().tabs[0]?.session?.viewport).toBe(value.sourceSession.viewport);
    expect(useDocumentTabsStore.getState().tabs[0]?.session?.selectedLayerIds).toBe(value.sourceSession.selectedLayerIds);
  });

  it('publishes past the old aggregate byte ceiling, because other tabs page to local storage', async () => {
    const value = fixture();
    value.source.layers.push(createRasterLayer({ id: 'canonical-source-layer', name: 'Canonical source', width: 1, height: 1 }));
    const canonicalSourceMemory = estimateDocumentSessionBytes(value.sourceSession);
    const sourceTab = { ...useDocumentTabsStore.getState().tabs[0]!, memoryBytes: canonicalSourceMemory };
    const candidateMemory = estimateDocumentRetainedBytes(value.document);
    const otherMemory = MAX_DOCUMENT_TABS_SESSION_BYTES - canonicalSourceMemory - candidateMemory + 1;
    useDocumentTabsStore.setState({
      tabs: [sourceTab, {
        id: 'large-other', title: 'Large other', kind: 'empty', dirty: false,
        memoryBytes: otherMemory, session: null,
      }],
    });
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
      code: 'published', intentRetained: false,
    });
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id).slice(0, 2)).toEqual(['source-tab', 'large-other']);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(3);
  });

  it('still refuses a candidate whose retained bytes cannot be estimated, before any GPU install', async () => {
    const value = fixture();
    // 2^27 px a side overflows the safe-integer byte estimate; the estimator
    // clamps, and the clamp itself is the one memory refusal that remains.
    Object.assign(value.document.layers[0]!, { sourceSize: { w: 2 ** 27, h: 2 ** 27 }, size: { w: 2 ** 27, h: 2 ** 27 } });
    expect(estimateDocumentRetainedBytes(value.document)).toBe(Number.MAX_SAFE_INTEGER);
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });

    await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
      code: 'memory-capacity-exceeded', intentRetained: false,
    });
    expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source-tab']);
  });

  it('rolls back a lease injected by a pending-tab subscriber before installing resources', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    const rogueLease = Object.freeze({ kind: 'rogue-lease' });
    let injected = false;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!injected && state.tabs.length === 2 && state.busy && state.transitioning) {
        injected = true;
        useDocumentTabsStore.setState({ automationLease: rogueLease as never });
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'publication-failed', intentRetained: false,
      });
      expect(injected).toBe(true);
      expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
      expect(useDocumentTabsStore.getState().automationLease).toBeNull();
      expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  it('keeps private pending-tab expectations when a subscriber mutates inactive metadata and order', async () => {
    const value = fixture();
    const sourceTab = useDocumentTabsStore.getState().tabs[0]!;
    useDocumentTabsStore.setState({
      tabs: [sourceTab, {
        id: 'inactive-tab', title: 'Inactive', kind: 'empty', dirty: false,
        memoryBytes: 17, session: null, saveDestination: 'downloaded',
      }],
    });
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    let mutated = false;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!mutated && state.tabs.length === 3 && state.busy && state.transitioning) {
        mutated = true;
        const inactive = state.tabs.find((tab) => tab.id === 'inactive-tab');
        if (!inactive) throw new Error('Expected inactive tab.');
        inactive.title = 'Subscriber-mutated inactive';
        inactive.dirty = true;
        inactive.memoryBytes = 99;
        state.tabs.reverse();
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'publication-failed', intentRetained: false,
      });
      expect(mutated).toBe(true);
      expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
      expect(useDocumentTabsStore.getState().tabs.map((tab) => ({
        id: tab.id, title: tab.title, dirty: tab.dirty, memoryBytes: tab.memoryBytes,
      }))).toEqual([
        { id: 'source-tab', title: 'Source', dirty: true, memoryBytes: 0 },
        { id: 'inactive-tab', title: 'Inactive', dirty: false, memoryBytes: 17 },
      ]);
    } finally {
      unsubscribe();
    }
  });

  it('rejects collapsing the source selection list onto an equal history-array alias', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    let injected = false;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!injected && state.tabs.length === 2 && state.busy && state.transitioning) {
        const sourceTab = state.tabs[0];
        if (!sourceTab?.session) return;
        injected = true;
        useDocumentTabsStore.setState({
          tabs: [{
            ...sourceTab,
            session: {
              ...sourceTab.session,
              selectedLayerIds: sourceTab.session.history.undoStack as unknown as string[],
            },
          }, state.tabs[1]!],
        });
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'publication-failed', intentRetained: false,
      });
      expect(injected).toBe(true);
      expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
      expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    } finally {
      unsubscribe();
    }
  });

  it('rejects same-object source mask or selection generation drift before installing candidates', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    let injected = false;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!injected && state.tabs.length === 2 && state.busy && state.transitioning) {
        injected = true;
        value.compositor.documentResourceWitnessMatches.mockReturnValueOnce(false).mockReturnValue(true);
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'publication-failed', intentRetained: false,
      });
      expect(injected).toBe(true);
      expect(value.compositor.installLayerPixelsChecked).not.toHaveBeenCalled();
    } finally {
      unsubscribe();
    }
  });

  it('rejects an unexpected candidate mask/resource mutation after final tab publication', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    const originalAcquire = useEditorStore.getState().acquireDocumentTransition;
    let transitionToken: DocumentTransitionToken | null = null;
    useEditorStore.setState({
      acquireDocumentTransition: () => {
        transitionToken = originalAcquire();
        return transitionToken;
      },
    });
    let injected = false;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!injected && state.tabs.length === 2 && !state.busy && !state.transitioning) {
        injected = true;
        value.driftCandidateResource();
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'recovery-required', intentRetained: false,
      });
      expect(injected).toBe(true);
      expect(value.resident.size).toBe(0);
      expect(value.compositor.disposeLayerResource).toHaveBeenCalledTimes(2);
      expect(transitionToken).not.toBeNull();
      useEditorStore.getState().recoverStudioPublicationTransition(transitionToken!);
    } finally {
      useEditorStore.setState({ acquireDocumentTransition: originalAcquire });
      unsubscribe();
    }
  });

  it('rejects a duplicate tab pushed into the live final array without poisoning its private expectation', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    const originalAcquire = useEditorStore.getState().acquireDocumentTransition;
    let transitionToken: DocumentTransitionToken | null = null;
    let mutated = false;
    useEditorStore.setState({
      acquireDocumentTransition: () => {
        transitionToken = originalAcquire();
        return transitionToken;
      },
    });
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!mutated && state.tabs.length === 2 && !state.busy && !state.transitioning) {
        mutated = true;
        state.tabs.push({ ...state.tabs[1]! });
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'recovery-required', intentRetained: false,
      });
      expect(mutated).toBe(true);
      expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source-tab']);
      expect(value.resident.size).toBe(0);
      expect(host.seal).not.toHaveBeenCalled();
      expect(host.complete).not.toHaveBeenCalled();
      expect(transitionToken).not.toBeNull();
      useEditorStore.getState().recoverStudioPublicationTransition(transitionToken!);
    } finally {
      useEditorStore.setState({ acquireDocumentTransition: originalAcquire });
      unsubscribe();
    }
  });

  it('rejects live final-tab metadata and order mutation without self-comparing aliases', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    const originalAcquire = useEditorStore.getState().acquireDocumentTransition;
    let transitionToken: DocumentTransitionToken | null = null;
    let mutated = false;
    useEditorStore.setState({
      acquireDocumentTransition: () => {
        transitionToken = originalAcquire();
        return transitionToken;
      },
    });
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!mutated && state.tabs.length === 2 && !state.busy && !state.transitioning) {
        mutated = true;
        state.tabs[1]!.title = 'Subscriber-mutated title';
        state.tabs[1]!.memoryBytes += 4096;
        state.tabs.reverse();
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'recovery-required', intentRetained: false,
      });
      expect(mutated).toBe(true);
      expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source-tab']);
      expect(value.resident.size).toBe(0);
      expect(host.seal).not.toHaveBeenCalled();
      expect(host.complete).not.toHaveBeenCalled();
      expect(transitionToken).not.toBeNull();
      useEditorStore.getState().recoverStudioPublicationTransition(transitionToken!);
    } finally {
      useEditorStore.setState({ acquireDocumentTransition: originalAcquire });
      unsubscribe();
    }
  });

  it('rejects a prepared document graph mutated by a synchronous editor subscriber', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    const originalAcquire = useEditorStore.getState().acquireDocumentTransition;
    let transitionToken: DocumentTransitionToken | null = null;
    let mutated = false;
    useEditorStore.setState({
      acquireDocumentTransition: () => {
        transitionToken = originalAcquire();
        return transitionToken;
      },
    });
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (!mutated && state.document === value.document) {
        mutated = true;
        state.document.layers[0]!.name = 'Subscriber-mutated candidate';
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'recovery-required', intentRetained: false,
      });
      expect(mutated).toBe(true);
      expect(value.resident.size).toBe(0);
      expect(value.compositor.disposeLayerResource).toHaveBeenCalledTimes(2);
      expect(host.seal).not.toHaveBeenCalled();
      expect(host.complete).not.toHaveBeenCalled();
      expect(transitionToken).not.toBeNull();
      useEditorStore.getState().recoverStudioPublicationTransition(transitionToken!);
    } finally {
      useEditorStore.setState({ acquireDocumentTransition: originalAcquire });
      unsubscribe();
    }
  });

  /*
   * ADR 0037 §3: once the first GPU install lands, the tail must run to its
   * postcondition audit without yielding the microtask queue. An awaited gap
   * there means the postconditions are checked against state that another task
   * may already have moved.
   *
   * The original guard regex-scanned only `commitCreativeStudioPublicationSync`
   * itself, which proves nothing about `captureBaseline`, `rollbackPublication`,
   * `exactDataWitnessMatches`, `tabStateMatches`, the seal/complete pair,
   * `requireCreativeStudioPublicationRecovery`, or
   * `Compositor.installLayerPixelsChecked`. Every one of those is synchronous
   * today — so the guard stayed green while the property it names could be
   * broken by a one-word edit in another file.
   *
   * This walks the real transitive callee closure instead: 40+ functions across
   * the publication module, the artifact host, the exact-witness module, the
   * editor store, the document-tab helpers, and the model byte estimators. It is
   * fail-closed twice over — an identifier callee it cannot resolve to a
   * declaration fails the test, and the injected-boundary table below is derived
   * from the environment type rather than hand-copied, so a newly picked
   * compositor member is checked automatically.
   *
   * Known boundary, stated rather than papered over: calls reached through a
   * value whose type this scan does not resolve (`useDocumentTabsStore.setState`,
   * `Map`/`Object`/`Array` builtins) are outside its reach. Any reached call or
   * construction rooted at `globalThis`, `window`, or `self` fails closed unless
   * it is a Promise reference, which is always treated as suspension. This also
   * includes static and dynamic computed members. The two injected boundaries
   * that carry real work — the compositor and the editor store — are covered by
   * the declared-member check.
  */
  it('keeps the whole first-mutation callee closure synchronous, and out of automation authority surfaces', async () => {
    const inspectClosure = async (sourceOverrides: ReadonlyMap<string, string> = new Map()) => {
    const ts = (await import('typescript')).default;
    const src = resolve(import.meta.dirname, '../../..');
    const parsed = new Map<string, TS.SourceFile>();
    const parse = (file: string) => {
      const cached = parsed.get(file);
      if (cached) return cached;
      const created = ts.createSourceFile(file, sourceOverrides.get(file) ?? readFileSync(file, 'utf8'), ts.ScriptTarget.ESNext, true);
      parsed.set(file, created);
      return created;
    };
    const resolveModule = (fromFile: string, spec: string): string | null => {
      const base = spec.startsWith('@/') ? resolve(src, spec.slice(2)) : spec.startsWith('.') ? resolve(resolve(fromFile, '..'), spec) : null;
      if (!base) return null;
      for (const candidate of [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`]) {
        try { readFileSync(candidate); return candidate; } catch { /* try the next extension */ }
      }
      return null;
    };
    // The closure scan's source trees are immutable. Index each tree once even
    // when several reached functions belong to the same file.
    const functionIndexes = new Map<string, Map<string, TS.Node>>();
    /** Every named function in the file, including ones nested inside another body. */
    const functionsIn = (file: string) => {
      const cached = functionIndexes.get(file);
      if (cached) return cached;
      const map = new Map<string, TS.Node>();
      const walk = (node: TS.Node): void => {
        if (ts.isFunctionDeclaration(node) && node.name) map.set(node.name.text, node);
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer
          && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))) map.set(node.name.text, node.initializer);
        ts.forEachChild(node, walk);
      };
      ts.forEachChild(parse(file), walk);
      functionIndexes.set(file, map);
      return map;
    };
    type ImportBinding = { target: string | null; exported: string; spec: string };
    const bindingIndexes = new Map<string, Map<string, ImportBinding>>();
    /** Value imports and re-exports, so a callee can be followed into its own file. */
    const bindingsIn = (file: string) => {
      const cached = bindingIndexes.get(file);
      if (cached) return cached;
      const map = new Map<string, ImportBinding>();
      for (const statement of parse(file).statements) {
        if (ts.isImportDeclaration(statement) && statement.importClause && !statement.importClause.isTypeOnly
          && statement.importClause.namedBindings && ts.isNamedImports(statement.importClause.namedBindings)
          && ts.isStringLiteral(statement.moduleSpecifier)) {
          const target = resolveModule(file, statement.moduleSpecifier.text);
          for (const element of statement.importClause.namedBindings.elements) {
            if (!element.isTypeOnly) map.set(element.name.text, { target, exported: (element.propertyName ?? element.name).text, spec: statement.moduleSpecifier.text });
          }
        }
        if (ts.isExportDeclaration(statement) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier)
          && statement.exportClause && ts.isNamedExports(statement.exportClause)) {
          const target = resolveModule(file, statement.moduleSpecifier.text);
          for (const element of statement.exportClause.elements) map.set(element.name.text, { target, exported: (element.propertyName ?? element.name).text, spec: statement.moduleSpecifier.text });
        }
      }
      bindingIndexes.set(file, map);
      return map;
    };

    const visited = new Set<string>();
    const edges = new Set<string>();
    const unresolved: string[] = [];
    const asynchronous: string[] = [];
    const scan = (file: string, name: string): void => {
      const key = `${file.replace(src, 'src')}#${name}`;
      if (visited.has(key)) return;
      visited.add(key);
      const local = functionsIn(file);
      const bindings = bindingsIn(file);
      const fn = local.get(name);
      if (!fn) {
        const binding = bindings.get(name);
        visited.delete(key);
        if (binding?.target) {
          edges.add(`${key}->${binding.target.replace(src, 'src')}#${binding.exported}`);
          scan(binding.target, binding.exported);
        }
        else unresolved.push(key);
        return;
      }
      if (ts.canHaveModifiers(fn) && (ts.getModifiers(fn) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) asynchronous.push(`async ${key}`);
      if (/\bawait\b|\.then\s*\(|new\s+Promise\b/u.test(fn.getText())) asynchronous.push(`suspends in ${key}`);
      const isGlobalAlias = (expression: TS.Expression): boolean => ts.isIdentifier(expression)
        && (expression.text === 'globalThis' || expression.text === 'window' || expression.text === 'self');
      const globalMember = (expression: TS.Expression): string | null => {
        if (ts.isPropertyAccessExpression(expression) && isGlobalAlias(expression.expression)) return expression.name.text;
        if (ts.isElementAccessExpression(expression) && isGlobalAlias(expression.expression)) {
          return expression.argumentExpression && ts.isStringLiteral(expression.argumentExpression)
            ? expression.argumentExpression.text
            : null;
        }
        return null;
      };
      const isRootedAtGlobalAlias = (expression: TS.Expression): boolean => isGlobalAlias(expression)
        || ((ts.isPropertyAccessExpression(expression) || ts.isElementAccessExpression(expression))
          && isRootedAtGlobalAlias(expression.expression));
      const visit = (node: TS.Node): void => {
        if (ts.isNewExpression(node) && isRootedAtGlobalAlias(node.expression)) {
          if (globalMember(node.expression) === 'Promise') asynchronous.push(`constructs ${node.expression.getText()} in ${key}`);
          else unresolved.push(`qualified ${node.expression.getText()} in ${key}`);
        }
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const callee = node.expression.text;
          if (local.has(callee)) {
            edges.add(`${key}->${file.replace(src, 'src')}#${callee}`);
            scan(file, callee);
          }
          else {
            const binding = bindings.get(callee);
            if (binding?.target) {
              edges.add(`${key}->${binding.target.replace(src, 'src')}#${binding.exported}`);
              scan(binding.target, binding.exported);
            }
            else if (binding) unresolved.push(`${callee} <- ${binding.spec}`);
            else unresolved.push(`identifier ${callee} in ${file.replace(src, 'src')}`);
          }
        } else if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
          const receiver = node.expression.expression;
          const qualified = node.expression.getText();
          const isPromise = (ts.isIdentifier(receiver) && receiver.text === 'Promise') || globalMember(receiver) === 'Promise';
          if (isPromise) asynchronous.push(`uses ${qualified} in ${key}`);
          else if (isRootedAtGlobalAlias(receiver)) unresolved.push(`qualified ${qualified} in ${key}`);
        } else if (ts.isCallExpression(node) && ts.isElementAccessExpression(node.expression)
          && isRootedAtGlobalAlias(node.expression.expression)) {
          const qualified = node.expression.getText();
          if (globalMember(node.expression) === 'Promise') asynchronous.push(`uses ${qualified} in ${key}`);
          else unresolved.push(`qualified ${qualified} in ${key}`);
        }
        ts.forEachChild(node, visit);
      };
      ts.forEachChild(fn, visit);
    };
    scan(resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), 'commitCreativeStudioPublicationSync');

    const publication = resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts');
    const canonical = resolve(import.meta.dirname, 'creativeStudioCanvasExactWitness.ts');
    const publicationText = parse(publication).getFullText();
    const required = [
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#captureBaseline',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#rollbackPublication',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#tabStateMatches',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#exactDataWitnessMatches',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.ts#sealCreativeStudioCanvasPublicationV1',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.ts#completeCreativeStudioCanvasPublicationV1',
      'src/lib/automation/studio/creativeStudioLayout.ts#requireCreativeStudioPublicationRecovery',
      'src/state/editorStore.ts#editorDocumentSessionsEqual',
    ];
    const requiredEdges = [
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#captureBaseline->src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#captureExactDataWitness',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#captureBaseline->src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#createExactDataWitnessBudget',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#captureBaseline->src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#exactDataWitnessMatches',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#rollbackPublication->src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#exactDataWitnessMatches',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#commitCreativeStudioPublicationSync->src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#captureExactDataWitness',
      'src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#commitCreativeStudioPublicationSync->src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#exactDataWitnessMatches',
    ];

    // The injected boundaries the closure cannot follow: their declared member
    // types must stay synchronous, or `installLayerPixelsChecked` could return a
    // Promise and every `if (!installed) throw` in the tail would pass on a
    // pending install.
    const memberSuspends = (file: string, owner: string, member: string): boolean => {
      let declaration: TS.Node | null = null;
      const walk = (node: TS.Node): void => {
        if ((ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node)) && node.name?.text === owner) {
          for (const item of node.members) {
            if (item.name && ts.isIdentifier(item.name) && item.name.text === member) declaration = item;
          }
        }
        ts.forEachChild(node, walk);
      };
      ts.forEachChild(parse(resolve(src, file)), walk);
      if (!declaration) throw new Error(`No ${owner}.${member} declaration in ${file}`);
      const node = declaration as TS.Node;
      return (ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword))
        || /\bPromise\s*</u.test(node.getText());
    };
    // Derived, not hand-copied: whatever the environment picks off `Compositor`
    // is what the tail can reach, so a newly picked member is covered on sight.
    const environment = readFileSync(resolve(src, 'ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.ts'), 'utf8');
    const picked = /readonly compositor:\s*Pick<Compositor,\s*([^>]+)>/u.exec(environment)?.[1];
    const compositorMembers = [...(picked ?? '').matchAll(/'([A-Za-z]+)'/gu)].map((match) => match[1]!);
    const memberFailures = compositorMembers.filter((member) => memberSuspends('engine/Compositor.ts', 'Compositor', member));
    const editorMembers = [
      'acquireDocumentTransition', 'releaseDocumentTransition', 'quarantineStudioPublicationTransition',
      'captureDocumentSession', 'restoreDocumentSession', 'setDocument',
    ];
    const editorFailures = editorMembers.filter((member) => memberSuspends('state/editorStore.ts', 'EditorState', member));
    const authorityLeaks: string[] = [];

    for (const relative of [
      '../../../lib/automation/agent/canvasPort.ts',
      '../../../lib/automation/recipe/commandManifest.ts',
    ]) if (readFileSync(resolve(import.meta.dirname, relative), 'utf8').includes('publishCreativeStudioSelection')) authorityLeaks.push(relative);
    return {
      asynchronous, authorityLeaks, canonical, compositorMembers, editorFailures, edges,
      memberFailures, publicationText, required, requiredEdges, unresolved,
      readEnvironmentSuspends: memberSuspends('ui/canvas/creativeStudio/creativeStudioCanvasArtifactHost.ts', 'CreativeStudioCanvasArtifactDependenciesV1', 'readEnvironment'),
      visited,
    };
    };

    const baseline = await inspectClosure();
    expect(baseline.unresolved).toEqual([]);
    expect(baseline.asynchronous).toEqual([]);
    expect([...baseline.visited]).toEqual(expect.arrayContaining(baseline.required));
    expect([...baseline.edges]).toEqual(expect.arrayContaining(baseline.requiredEdges));
    expect(baseline.compositorMembers.length).toBeGreaterThan(8);
    expect(baseline.compositorMembers).toContain('installLayerPixelsChecked');
    expect(baseline.memberFailures).toEqual([]);
    expect(baseline.editorFailures).toEqual([]);
    expect(baseline.readEnvironmentSuspends).toBe(false);
    expect(baseline.authorityLeaks).toEqual([]);
    expect(baseline.publicationText).toMatch(/import\s*\{[\s\S]*captureExactDataWitness[\s\S]*createExactDataWitnessBudget[\s\S]*exactDataWitnessMatches[\s\S]*\}\s*from '\.\/creativeStudioCanvasExactWitness';/u);
    expect(baseline.publicationText).not.toMatch(/(?:^|\n)(?:function|interface|type)\s+(?:captureExactDataWitness|exactDataWitnessMatches|WitnessValue|WitnessProperty|WitnessNode|isPlainPublicationData|ExactDataWitness(?:Budget)?)/u);
    expect(baseline.publicationText).not.toMatch(/MAX_PUBLICATION_WITNESS_(?:NODES|BYTES)/u);
    expect(baseline.publicationText).toMatch(/captureExactDataWitness\(editorSession, new Set\(\[editorSession\.selectedLayerIds\]\), aggregateWitnessBudget\)/u);
    expect(baseline.publicationText).toMatch(/captureExactDataWitness\(tab\.session, new Set\(\), aggregateWitnessBudget\)/u);
    expect(baseline.publicationText).toMatch(/captureExactDataWitness\(claimed\.document\)/u);
    expect(baseline.publicationText).toMatch(/captureExactDataWitness\(publishedSession\)/u);

    const canonicalSource = readFileSync(baseline.canonical, 'utf8');
    const canonicalNeedle = 'export function exactDataWitnessMatches';
    expect(canonicalSource.split(canonicalNeedle)).toHaveLength(2);
    const canonicalMutation = new Map([[baseline.canonical, canonicalSource.replace(canonicalNeedle, 'export async function exactDataWitnessMatches')]]);
    const canonicalResult = await inspectClosure(canonicalMutation);
    expect(canonicalResult.asynchronous).toContain('async src/ui/canvas/creativeStudio/creativeStudioCanvasExactWitness.ts#exactDataWitnessMatches');

    const publicationSource = readFileSync(resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), 'utf8');
    const restoreMapNeedle = 'function restoreMap<K, V>';
    expect(publicationSource.split(restoreMapNeedle)).toHaveLength(2);
    const restoreMapMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(restoreMapNeedle, 'async function restoreMap<K, V>')]]);
    const restoreMapResult = await inspectClosure(restoreMapMutation);
    expect(restoreMapResult.asynchronous).toContain('async src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap');

    const microtaskNeedle = '  target.clear();';
    expect(publicationSource.split(microtaskNeedle)).toHaveLength(2);
    const microtaskMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(microtaskNeedle, '  globalThis.queueMicrotask(() => {});\n  target.clear();')]]);
    const microtaskResult = await inspectClosure(microtaskMutation);
    expect(microtaskResult.unresolved).toContain('qualified globalThis.queueMicrotask in src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap');

    const promiseNeedle = '  for (const [key, value] of snapshot) target.set(key, value);';
    expect(publicationSource.split(promiseNeedle)).toHaveLength(2);
    const promiseMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(promiseNeedle, '  globalThis.Promise.resolve();\n  for (const [key, value] of snapshot) target.set(key, value);')]]);
    const promiseResult = await inspectClosure(promiseMutation);
    expect(promiseResult.asynchronous).toContain('uses globalThis.Promise.resolve in src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap');

    const windowMicrotaskMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(microtaskNeedle, '  window.queueMicrotask(() => {});\n  target.clear();')]]);
    const windowMicrotaskResult = await inspectClosure(windowMicrotaskMutation);
    expect(windowMicrotaskResult.unresolved).toContain('qualified window.queueMicrotask in src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap');

    const selfTimerMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(microtaskNeedle, '  self.setTimeout(() => {}, 0);\n  target.clear();')]]);
    const selfTimerResult = await inspectClosure(selfTimerMutation);
    expect(selfTimerResult.unresolved).toContain('qualified self.setTimeout in src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap');

    const windowPromiseMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(promiseNeedle, '  window.Promise.resolve();\n  for (const [key, value] of snapshot) target.set(key, value);')]]);
    const windowPromiseResult = await inspectClosure(windowPromiseMutation);
    expect(windowPromiseResult.asynchronous).toContain('uses window.Promise.resolve in src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap');

    const staticComputedMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(microtaskNeedle, "  globalThis['queueMicrotask'](() => {});\n  target.clear();")]]);
    const staticComputedResult = await inspectClosure(staticComputedMutation);
    expect(staticComputedResult.unresolved).toContain("qualified globalThis['queueMicrotask'] in src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap");

    const dynamicComputedMutation = new Map([[resolve(import.meta.dirname, 'creativeStudioCanvasPublication.ts'), publicationSource.replace(microtaskNeedle, '  globalThis[schedulerName](() => {});\n  target.clear();')]]);
    const dynamicComputedResult = await inspectClosure(dynamicComputedMutation);
    expect(dynamicComputedResult.unresolved).toContain('qualified globalThis[schedulerName] in src/ui/canvas/creativeStudio/creativeStudioCanvasPublication.ts#restoreMap');
  });

  it('accepts a tab subscriber throw only when the exact final state was already published', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    let threw = false;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!threw && state.tabs.length === 2 && !state.busy && !state.transitioning) {
        threw = true;
        throw new Error('observer-failed-after-publication');
      }
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'published', intentRetained: false,
      });
      expect(threw).toBe(true);
      expect(useDocumentTabsStore.getState().activeTabId).not.toBe('source-tab');
      expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toBeNull();
    } finally {
      unsubscribe();
    }
  });

  it('quarantines an in-place final-document drift without disposing resources re-published by a rollback subscriber', async () => {
    const value = fixture();
    host.claim.mockReturnValue(value.claimed);
    host.complete.mockReturnValue({ receipt: value.receipt, session: value.session });
    let drifted = false;
    let republished = false;
    let layoutNotificationAttempts = 0;
    let publishedTabs: ReturnType<typeof useDocumentTabsStore.getState>['tabs'] | null = null;
    let publishedTabId: string | null = null;
    const unsubscribe = useDocumentTabsStore.subscribe((state) => {
      if (!drifted && state.tabs.length === 2 && !state.busy && !state.transitioning) {
        drifted = true;
        publishedTabs = state.tabs;
        publishedTabId = state.activeTabId;
        value.document.name = 'Subscriber-mutated composition';
      } else if (drifted && !republished && state.tabs.length === 1 && state.activeTabId === 'source-tab'
        && publishedTabs && publishedTabId) {
        republished = true;
        useDocumentTabsStore.setState({
          tabs: publishedTabs,
          activeTabId: publishedTabId,
          busy: false,
          transitioning: false,
          automationLease: null,
          automationIsolation: null,
        });
      }
    });
    const unsubscribeLayout = useCreativeStudioLayoutStore.subscribe(() => {
      layoutNotificationAttempts += 1;
      throw new Error('studio-recovery-layout-observer-failed');
    });
    try {
      await expect(publishCreativeStudioCanvasSelectionV1(value.input)).resolves.toMatchObject({
        code: 'recovery-required', intentRetained: false,
      });
      expect(drifted).toBe(true);
      expect(republished).toBe(true);
      expect(useEditorStore.getState().document).toBe(value.source);
      expect(useEditorStore.getState().history).toBe(value.sourceSession.history);
      expect(useEditorStore.getState().studioPublicationTransitionQuarantine).toMatchObject({
        kind: 'studio-publication', phase: 'restoring', reason: 'restore-integrity-failed',
      });
      expect(layoutNotificationAttempts).toBe(1);
      expect(useDocumentTabsStore.getState().tabs.some((tab) => tab.session?.document === value.document)).toBe(true);
      expect(value.resident.size).toBe(2);
      expect(value.compositor.disposeLayerResource).not.toHaveBeenCalled();
    } finally {
      unsubscribeLayout();
      unsubscribe();
    }
  });
});
