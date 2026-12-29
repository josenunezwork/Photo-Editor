// @vitest-environment jsdom
import { DOCUMENT_IO_ERROR_COPY as IO_COPY } from './documentIoErrorCopy';
import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { imageResizeWarning } from '@/lib/image/imageOpenCopy';
import { fullResolutionBlockReason, awaitPendingFullResolutionUpgrade, forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { PASTED_IMAGE_NAME } from '@/lib/layer/layerNames';
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import * as photoshopLoader from '@/lib/project/photoshopLoader';
import { photoshopSupportCopy } from '@/lib/project/photoshopCopy';
import { LAYERED_EXPORT_COPY } from './layeredExportCopy';
import { CLOSE_DOCUMENT_DIALOG_COPY } from '@/ui/dialogs/CloseDocumentDialog.copy';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';
import { File as NodeFile } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument, replaceLayers } from '@/model/Document';
import { ALL_CHANNELS_TARGETED, ALL_CHANNELS_VISIBLE, channelWriteMask } from '@/model/EditorValueTypes';
import { createRasterLayer } from '@/model/Layer';
import { documentTabLimitMessage } from '@/lib/document/documentTabLimit';
import { createEmptyDocumentTab, estimateDocumentSessionBytes, MAX_DOCUMENT_TABS, MAX_DOCUMENT_TAB_SESSION_BYTES, MAX_DOCUMENT_TABS_SESSION_BYTES, type DocumentTabSession } from '@/lib/document/documentTabs';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { provideTwoUpArrival } from '@/state/twoUpStore';
import { DIRECTORY_SCAN_MAX_DEPTH } from '@/lib/platform/fsAccess';
import { useLibraryStore } from '@/state/libraryStore';
import { takeDropProjectRequest } from '@/ui/hub/hubDropProject';
import { folderScanDepthNotice, folderScanLimitNotice, folderScanUnreadableSubfoldersNotice } from '@/ui/projects/folderScanCopy';
import { INGEST_SKIP_REASONS } from '@/lib/library/bulkIngestSummary';
import { createHistoryState } from '@/state/history';
import { documentsSharePublishedLineage, editorDocumentSessionsEqual, useEditorStore, type EditorDocumentSession, type LayerResourceBridge } from '@/state/editorStore';
import { IDBFactory } from 'fake-indexeddb';
import { recentAssetId, saveProject as saveLibraryProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import * as sessionRecovery from '@/lib/platform/sessionRecovery';
import { registerRecoveryCheckpointWriter } from '@/lib/platform/recoveryCheckpointPort';
import { recoveryCopyIsHeld, releaseRecoveryCopy } from '@/lib/platform/recoveryHold';
import { admitRecentCapture, isCurrentRecentCapture, retireRecentCapture } from '@/ui/canvas/snapshot/recentCaptureTokens';
import type { CloseDocumentRequest } from '@/ui/dialogs/CloseDocumentDialog';
import { clearProjectDocumentLinks, forgetProjectDocumentLink, getProjectDocumentLink, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';

import * as documentPaging from './documentTabPaging';
import { projectSaveTabChangedReason } from './projectSaveCopy';
import { smartObjectPreviewCopy } from './smartObjectPreviewCopy';
import { createGeneralImageCanvasPort } from '@/ui/canvas/agent/generalImage/generalImageCanvasHost';
import { beginPlacedSet, notePlaced, placedSetStep, settlePlacedSet } from './placedSet';
import type { BatchOpenFileOptions } from './documentIoContracts';
import { FileOpenRefusal, OpenEditRefusal } from './fileOpenRefusal';
import { useDocumentIO, useDocumentLifecycle, type DocumentLifecyclePorts } from './useDocumentIO';
import { usePlaceFiles } from './usePlaceFiles';
import { EMPTY_FOLDER_MESSAGE, OPEN_IN_TAB_LABEL, placeLayeredRefusalMessage, OPEN_BATCH_INFO_POLICY, OPEN_BATCH_NOTICE_POLICY, PLACE_IMAGE_UNAVAILABLE_MESSAGE, openBatchFailureMessage, unsupportedOpenFileMessage } from './openImportCopy';
import { savedRevertFileFor } from './savedRevertSource';

vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(),
  createGimpshopArchive: vi.fn(),
}));

vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  downloadBlob: vi.fn(),
}));

vi.mock('@/lib/image/open', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/image/open')>(),
  decodeToDocument: vi.fn(),
  decodeToLayer: vi.fn(),
  probePlacedImageSourceSize: vi.fn(),
}));

import { downloadBlob } from '@/lib/export/exportFormats';
import { detachedProjectPhotos } from '@/ui/projects/projectDocumentLinkState';
import { closePhotoWhenFree } from '@/ui/layout/stepPhoto';
import { useProjectSaveFeedback } from './useProjectSaveFeedback';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { DOCUMENT_DEPTH_COPY } from './projectSaveCopy';
import { decodeToDocument, decodeToLayer, probePlacedImageSourceSize } from '@/lib/image/open';

/** A borrowed photo is read to see whether it holds layers. jsdom's own File cannot be read in parts, every browser's can. */
const borrowedPhoto = (name: string) => new NodeFile(['image'], name) as unknown as File;

function sessionTab(id: string, session: EditorDocumentSession): DocumentTabSession {
  return {
    ...createEmptyDocumentTab(id),
    kind: 'document',
    title: session.document?.name ?? id,
    dirty: session.dirty,
    session,
  };
}

function lifecyclePorts(
  document: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>,
  showToast = vi.fn(),
  setCloseDocumentRequest: (request: CloseDocumentRequest | null) => void = vi.fn(),
  sourceDocumentEditIsActive: () => boolean = () => false,
): DocumentLifecyclePorts {
  let compositor: DocumentLifecyclePorts['compositorRef']['current'] = null;
  return {
    document,
    activeDocumentTabIdRef: {
      get current() { return useDocumentTabsStore.getState().activeTabId ?? 'source'; },
      set current(activeTabId: string) {
        const state = useDocumentTabsStore.getState();
        state.publish(state.tabs, activeTabId);
      },
    },
    activeSpatialContentAwareFillLeaseRef: { current: null },
    activeSpatialDocumentIsolationRef: { current: null },
    captureRecentAssetRef: { current: vi.fn() },
    latestRecentCaptureTokensRef: { current: new Map() },
    activeRecentCaptureTokensRef: { current: new Set() },
    recentCapturePredecessorsRef: { current: new WeakMap() },
    recentCaptureStatesRef: { current: new Map() },
    cloneRef: { current: null },
    closeLoadedProjectLayers: vi.fn(),
    compositorRef: {
      get current() { return compositor; },
      set current(value) {
        if (value) {
          Object.assign(value, Object.assign({ getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), captureCompositeSample: vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array(4) })) }, value));
          Object.assign(value, { resources: Object.assign({ residentLayerResourceIds: () => [], documentResourceIds: () => undefined, rememberDocumentResourceIds: vi.fn(), pageLayerResource: vi.fn().mockResolvedValue(true), hydrateLayerResource: vi.fn(), isLayerResourcePaged: () => false }, value.resources) });
        }
        compositor = value;
      },
    },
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
    setCloseDocumentRequest,
    showToast,
    sourceDocumentDraftIsActive: () => false,
    sourceDocumentEditIsActive,
    strokeRef: { current: null },
    tabOperationBusyRef: { current: false },
    tabTransitionRef: { current: false },
  };
}

function resetTabAndEditorStores(): void {
  useDocumentTabsStore.setState({
    tabs: [], activeTabId: null, busy: false, transitioning: false,
    automationLease: null, automationIsolation: null, savedDocumentByTabId: new Map(),
  });
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ history: createHistoryState(), dirty: false, savedProjectName: null });
}

/** A save's failure as shown: its words, and a name the same save takes away once it works. */
const failureNotice = (message: unknown) => [message, 'error', undefined, undefined, expect.objectContaining({ operation: expect.stringContaining('file/') })] as const;

describe('useDocumentIO', () => {
  it.each(['changed before switching', 'changed during the switch', 'unchanged'] as const)(
    'commits Smart Object contents only to the source it opened (%s)', async (source) => {
    resetTabAndEditorStores();
    const parent = createBlankDocument(2, 2, 'Parent');
    const layer = parent.layers[0]!;
    layer.smartObject = { version: 1, name: 'Product' };
    const original = new Uint8Array(16).fill(10);
    const replacement = new Uint8Array(16).fill(20);
    const edited = new Uint8Array(16).fill(30);
    const sources = new Map<string, Uint8Array>([[layer.id, original]]);
    const replaceSource = () => {
      sources.set(layer.id, replacement);
    };
    const ports = lifecyclePorts(parent);
    const pageLayerResource = vi.fn(async () => true);
    const hydrateLayerResource = vi.fn(async () => {});
    const readCompositePixelsSrgb = vi.fn(() => ({ width: 2, height: 2, data: edited }));
    const sourceMatches = vi.fn((_allowPaged?: boolean) => sources.get(layer.id) === original);
    ports.compositorRef.current = {
      captureLayerHistoryResourceProof: () => sourceMatches,
      readCompositePixelsSrgb,
      invalidate: vi.fn(),
      resources: { pageLayerResource, hydrateLayerResource },
    } as never;
    const copyLayer = vi.fn((from: string, to: string) => { sources.set(to, sources.get(from)!); });
    const applyImage = vi.fn((id: string, _kind: string, _width: number, _height: number, pixels: Uint8Array) => {
      sources.set(id, pixels);
    });
    useEditorStore.getState().setDocument(parent);
    useEditorStore.setState({ resourceBridge: {
      readLayerPixels: (source: { id: string }) => ({ width: 2, height: 2, data: sources.get(source.id)! }),
      installLayerPixelsChecked: (target: { id: string }, _width: number, _height: number, pixels: Uint8Array) => {
        sources.set(target.id, pixels);
        return true;
      },
      copyLayer,
      restoreLayer: (from: string, to: string) => { sources.set(to, sources.get(from)!); },
      applyImage,
    } as never });
    useDocumentTabsStore.getState().publish([sessionTab('parent', useEditorStore.getState().captureDocumentSession())], 'parent');
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      await result.current.editSmartObjectContents();
      const childId = useDocumentTabsStore.getState().activeTabId!;
      expect(childId).not.toBe('parent');
      expect(useDocumentTabsStore.getState().tabs.find(tab => tab.id === childId)?.smartObjectEdit).toBeDefined();
      useEditorStore.getState().markDocumentDirty();
      const child = useEditorStore.getState().document;
      await result.current.switchDocumentTab('parent');
      if (source === 'changed before switching') {
        replaceSource();
        useEditorStore.getState().commitCompletedResourceCommand('Replace contents', replaceSource, () => {
          sources.set(layer.id, original);
        });
      }
      if (source === 'unchanged') useEditorStore.getState().setLayerName(layer.id, 'Renamed product');
      const parentHistory = useEditorStore.getState().history;
      await result.current.switchDocumentTab(childId);
      const childHistory = useEditorStore.getState().history;
      if (source === 'changed during the switch') hydrateLayerResource.mockImplementationOnce(async () => { replaceSource(); });

      const outcome = await result.current.commitSmartObjectContents();
      expect(sourceMatches.mock.calls).toEqual(source === 'changed before switching' ? [[true]] : [[true], [undefined]]);
      if (source === 'unchanged') {
        expect(outcome).toBeUndefined();
        expect(sources.get(layer.id)).toBe(edited);
        expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['parent']);
        const state = useEditorStore.getState();
        expect(state.history.undoStack).toHaveLength(parentHistory.undoStack.length + 1);
        state.undo();
        expect(sources.get(layer.id)).toBe(original);
        expect(useEditorStore.getState().document?.layers[0]?.name).toBe('Renamed product');
        return;
      }
      expect(sources.get(layer.id)).toBe(replacement);
      expect(outcome).toBe('parent-source-changed');
      expect(copyLayer).not.toHaveBeenCalled();
      expect(applyImage).not.toHaveBeenCalled();
      expect(readCompositePixelsSrgb).toHaveBeenCalledTimes(source === 'changed during the switch' ? 1 : 0);
      expect(useEditorStore.getState()).toMatchObject({ document: child, history: childHistory, dirty: true });
      const tabs = useDocumentTabsStore.getState();
      expect(tabs.activeTabId).toBe(childId);
      expect(tabs.tabs.find(tab => tab.id === childId)?.smartObjectEdit).toBeDefined();
      expect(tabs.tabs.find(tab => tab.id === 'parent')?.session?.history).toEqual(parentHistory);
    } finally {
      useEditorStore.setState({ resourceBridge: null });
      resetTabAndEditorStores();
    }
  });

  it('waits for renderer preparation before a document operation and unwinds a failed first fetch', async () => {
    resetTabAndEditorStores();
    useDocumentTabsStore.getState().publish([createEmptyDocumentTab('source')], 'source');
    const ports = lifecyclePorts(createBlankDocument(8, 8, 'Source'));
    const operation = vi.fn().mockRejectedValue(new Error('stop before publication'));
    let release!: () => void;
    const prepare = vi.fn().mockRejectedValueOnce(new Error('fetch failed')).mockImplementation(() => new Promise<void>(resolve => { release = resolve; }));
    const { result } = renderHook(() => useDocumentLifecycle({ ...ports, ensureRendererReady: prepare }));
    const history = useEditorStore.getState().history;
    await expect(result.current.runAsNewDocumentTab('Photo', operation)).resolves.toBe(false);
    expect(operation).not.toHaveBeenCalled();
    expect(ports.tabOperationBusyRef.current).toBe(false);
    const retry = result.current.runAsNewDocumentTab('Photo', operation);
    await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
    expect(operation).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBeNull();
    release();
    await expect(retry).resolves.toBe(false);
    expect(operation).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().document).toBeNull();
    expect(useEditorStore.getState().history).toEqual(history);
    expect(ports.tabOperationBusyRef.current).toBe(false);
  });

  it('notes a clean open quietly, since the photo itself confirms it', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = { ...createBlankDocument(8, 8, 'Opened'), layers: [], activeLayerId: null };
    const photoshop = await import('@/lib/project/photoshop');
    const parse = vi.spyOn(photoshop, 'parsePhotoshopBuffer').mockReturnValue({
      document: opened, layerAssets: {}, maskAssets: {}, warnings: [],
    } as never);
    const showToast = vi.fn();
    const ports = {
      ...lifecyclePorts(source, showToast),
      isPhotoshop: () => true,
      compositorRef: { current: { caps: { maxTextureSize: 4096 }, resources: { disposeAll: vi.fn() } } as never },
    };
    const file = new File(['psd'], 'design.psd', { type: 'image/vnd.adobe.photoshop' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new Uint8Array([1, 2, 3]).buffer });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      await result.current.openPhotoshop(file, { recordRecent: false });
      expect(showToast).toHaveBeenCalledOnce();
      expect(showToast.mock.calls[0]![0]).toContain('design.psd');
      expect(showToast.mock.calls[0]![4]).toMatchObject({ quiet: true });
    } finally {
      parse.mockRestore();
    }
  });

  it('captures all PSD import warnings before deferred publication', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = { ...createBlankDocument(8, 8, 'Opened'), layers: [], activeLayerId: null };
    const warnings = Array.from({ length: 30 }, (_, index) => ({
      code: `fixture-${index.toString()}`,
      layerName: 'Same layer',
      message: `Warning ${index.toString()}`,
      severity: 'lossy' as const,
    }));
    const photoshop = await import('@/lib/project/photoshop');
    const parse = vi.spyOn(photoshop, 'parsePhotoshopBuffer').mockReturnValue({
      document: opened, layerAssets: {}, maskAssets: {}, warnings,
    } as never);
    const showToast = vi.fn();
    const ports = {
      ...lifecyclePorts(source, showToast),
      isPhotoshop: () => true,
      compositorRef: { current: { caps: { maxTextureSize: 4096 }, resources: { disposeAll: vi.fn() } } as never },
    };
    const deferred: Array<() => void> = [];
    const file = new File(['psd'], 'design.psd', { type: 'image/vnd.adobe.photoshop' });
    Object.defineProperty(file, 'arrayBuffer', { value: async () => new Uint8Array([1, 2, 3]).buffer });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      await result.current.openPhotoshop(file, {
        recordRecent: false,
        deferPublication: (effect) => deferred.push(effect),
      });
      expect(showToast).not.toHaveBeenCalled();
      expect(deferred).toHaveLength(1);
      warnings[0]!.message = 'Changed later';
      warnings.reverse();
      deferred[0]!();
      expect(showToast).toHaveBeenCalledOnce();
      const [summary, tone, action, details] = showToast.mock.calls[0]!;
      expect(summary).toContain('Opened design.psd');
      expect(tone).toBe('info');
      expect(action).toBeUndefined();
      expect(details).toHaveLength(30);
      expect(details[0]).toEqual({ layerName: 'Same layer', message: 'Warning 0' });
      expect(details[29]).toEqual({ layerName: 'Same layer', message: 'Warning 29' });
      expect(Object.isFrozen(details)).toBe(true);
      expect(Object.isFrozen(details[0])).toBe(true);
    } finally {
      parse.mockRestore();
    }
  });

  it('keeps a mixed drop as an open gesture and reports its omitted file once', async () => {
    const openImage = vi.fn().mockResolvedValue(undefined);
    const showToast = vi.fn();
    const image = new File(['png'], 'photo.png', { type: 'image/png' });
    const text = new File(['text'], 'notes.txt', { type: 'text/plain' });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: (file) => file.type === 'image/png', isOpenableName: (name) => name.endsWith('.png'), isPhotoshop: () => false, isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.handleCanvasDrop([image, text], []);

    expect(openImage).toHaveBeenCalledTimes(1);
    expect(openImage).toHaveBeenCalledWith(image, 'open', expect.objectContaining({ recentCaptureToken: expect.any(Object) }));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(openBatchFailureMessage([{ name: 'notes.txt', reason: 'unsupported' }]), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
  });

  it('names every failed file of a mixed drop in one application notice that outlives the opened tab', async () => {
    const showToast = vi.fn();
    const good = new File(['png'], 'good.png', { type: 'image/png' });
    const damaged = new File(['half'], 'damaged.png', { type: 'image/png' });
    const text = new File(['text'], 'notes.txt', { type: 'text/plain' });
    const openImage = vi.fn(async (file: File, _mode?: unknown, options?: { onOpenFailure?: (error: unknown) => void }) => {
      if (file !== damaged) return true;
      options?.onOpenFailure?.(new Error('decode failed'));
      return false;
    });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: (file) => file.type === 'image/png', isOpenableName: (name) => name.endsWith('.png'), isPhotoshop: () => false, isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.handleCanvasDrop([good, damaged, text], []);

    expect(openImage).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      '2 files were not opened: notes.txt (file type not supported), damaged.png (may be damaged). Your open work is unchanged.',
      'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY,
    );
    expect(OPEN_BATCH_NOTICE_POLICY.subject.kind).toBe('application');
    expect(OPEN_BATCH_NOTICE_POLICY.ending).toEqual({ kind: 'dismissed' });
  });

  it('folds a smaller-copy open into the one batch notice, beside any failures', async () => {
    const showToast = vi.fn();
    const huge = new File(['png'], 'huge.png', { type: 'image/png' });
    const good = new File(['png'], 'good.png', { type: 'image/png' });
    const damaged = new File(['half'], 'damaged.png', { type: 'image/png' });
    const openImage = vi.fn(async (file: File, _mode?: unknown, options?: { onOpenFailure?: (error: unknown) => void; onOpenedSmallerCopy?: (name: string) => void }) => {
      if (file === huge) options?.onOpenedSmallerCopy?.(file.name);
      if (file !== damaged) return true;
      options?.onOpenFailure?.(new Error('decode failed'));
      return false;
    });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: (file) => file.type === 'image/png', isOpenableName: (name) => name.endsWith('.png'), isPhotoshop: () => false, isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.handleCanvasDrop([huge, damaged, good], []);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(
      '1 file was not opened: damaged.png (may be damaged). 1 opened as a smaller copy: huge.png. Your open work is unchanged.',
      'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY,
    );

    showToast.mockClear();
    await result.current.handleCanvasDrop([huge, good], []);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('1 opened as a smaller copy: huge.png.', 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
  });

  it('names a stalled decode in a batch as something to try again', () => {
    expect(openBatchFailureMessage([{ name: 'big.png', reason: 'stalled' }])).toBe(
      '1 file was not opened: big.png (stopped responding, try again). Your open work is unchanged.',
    );
    expect(openBatchFailureMessage([], ['a.png', 'b.png'])).toBe('2 opened as smaller copies: a.png, b.png.');
  });

  it('caps a batch failure notice at three names', () => {
    const failures = ['a.jpg', 'b.jpg', 'c.jpg', 'd.txt', 'e.txt'].map((name) => ({ name, reason: name.endsWith('.txt') ? 'unsupported' as const : 'damaged' as const }));
    expect(openBatchFailureMessage(failures)).toBe(
      '5 files were not opened: a.jpg (may be damaged), b.jpg (may be damaged), c.jpg (may be damaged) and 2 more. Your open work is unchanged.',
    );
    expect(openBatchFailureMessage([{ name: 'huge.png', reason: 'too-large' }])).toBe(
      '1 file was not opened: huge.png (too large for this device). Your open work is unchanged.',
    );
  });

  it.each([true, false])('binds a single photo drop to Hub visibility %s before handles resolve', async (hubOpen) => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8));
    useEditorStore.getState().setHubOpen(hubOpen);
    const openImage = vi.fn().mockResolvedValue(undefined);
    const showToast = vi.fn();
    const image = new File(['png'], 'photo.png', { type: 'image/png' });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: (file) => file.type === 'image/png', isOpenableName: (name) => name.endsWith('.png'), isPhotoshop: () => false, isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    let resolveHandle!: (value: null) => void;
    const handle = new Promise<null>((resolve) => { resolveHandle = resolve; });
    const dropping = result.current.handleCanvasDrop([image], [handle]);
    useEditorStore.getState().setHubOpen(!hubOpen);
    resolveHandle(null);
    await dropping;

    expect(openImage).toHaveBeenCalledTimes(1);
    expect(openImage).toHaveBeenCalledWith(image, hubOpen ? 'open' : 'place', expect.objectContaining({ recentCaptureToken: expect.any(Object) }));
    expect(showToast).not.toHaveBeenCalled();
    useEditorStore.getState().setDocument(null);
  });

  it('returns a frozen refusal for an unsupported direct file and reports it once', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: () => false, isOpenableName: () => false, isPhotoshop: () => false, isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true,
      openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() }, latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn(), setLoadedDocument: vi.fn(), showToast, snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));
    const outcome = await result.current.openFileByMode(new File(['x'], 'notes.txt', { type: 'text/plain' }), 'open');
    expect(outcome).toEqual({ opened: false });
    expect(Object.isFrozen(outcome)).toBe(true);
    expect(Object.getPrototypeOf(outcome)).toBeNull();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(unsupportedOpenFileMessage({ name: 'notes.txt', type: 'text/plain' }), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
  });

  it('names the GIMP export route when a single .xcf is opened', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: () => false, isOpenableName: () => false, isPhotoshop: () => false, isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true,
      openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() }, latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn(), setLoadedDocument: vi.fn(), showToast, snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));
    const file = new File(['gimp xcf v011'], 'edit.xcf', { type: '' });
    await expect(result.current.openFileByMode(file, 'open')).resolves.toEqual({ opened: false });
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(unsupportedOpenFileMessage(file), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
  });

  it.each(['picker', 'drop'] as const)('names the GIMP export route for a single .xcf from the %s', async (route) => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: () => false, isOpenableName: () => false, isPhotoshop: () => false, isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true,
      openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() }, latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast, snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));
    const file = new File(['gimp xcf v011'], 'edit.xcf', { type: '' });
    if (route === 'picker') await result.current.openPickedFiles([file], 'open');
    else await result.current.handleCanvasDrop([file], []);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.lastCall?.[0]).toBe(unsupportedOpenFileMessage(file));
    expect(showToast.mock.lastCall?.[1]).toBe('error');
  });

  it('reports an all-unsupported picker selection instead of silently returning', async () => {
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: () => false, isOpenableName: () => false, isPhotoshop: () => false, isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true,
      openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() }, latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.openPickedFiles([new File(['x'], 'notes.txt', { type: 'text/plain' })], 'open');

    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(unsupportedOpenFileMessage({ name: 'notes.txt', type: 'text/plain' }), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    expect(showToast.mock.lastCall?.[0]).toMatch(/\bJPEG\b.*\bPNG\b.*\bWebP\b/u);
  });

  it('places every supported picked file as a layer and reports the refused one, without opening tabs', async () => {
    const openImage = vi.fn().mockResolvedValue(undefined);
    const showToast = vi.fn();
    const runAsNewDocumentTab = vi.fn().mockResolvedValue(true);
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Composite'));
    const accepted = new File(['x'], 'accepted.png', { type: 'image/png' });
    const rejected = new File(['x'], 'notes.txt', { type: 'text/plain' });
    const second = new File(['x'], 'second.png', { type: 'image/png' });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' },
      assertSnapshotResourcePixels: vi.fn(),
      compositorRef: { current: null },
      documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() },
      fileInputRef: { current: null },
      filePickerModeRef: { current: 'open' },
      importProjectArchiveFile: vi.fn().mockResolvedValue(undefined),
      isOpenable: (file) => file.type === 'image/png',
      isOpenableName: (name) => name.endsWith('.png'),
      isPhotoshop: () => false,
      isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true,
      openImage,
      openOpenRaster: vi.fn().mockResolvedValue(undefined),
      openPhotoshop: vi.fn().mockResolvedValue(undefined),
      openProject: vi.fn().mockResolvedValue(undefined),
      pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() },
      activeRecentCaptureTokensRef: { current: new Set() },
      recentCapturePredecessorsRef: { current: new WeakMap() },
      recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }),
      runAsNewDocumentTab,
      setLoadedDocument: vi.fn(),
      showToast,
      snapshotRgbaToMask: () => new Float32Array(),
      withTransientDocumentLease: vi.fn(),
    }));

    await result.current.openPickedFiles([rejected, accepted, second], 'place');

    expect(openImage).toHaveBeenCalledTimes(2);
    expect(openImage).toHaveBeenNthCalledWith(1, accepted, 'place', expect.objectContaining({ recentCaptureToken: expect.any(Object) }));
    expect(openImage).toHaveBeenNthCalledWith(2, second, 'place', expect.objectContaining({ recentCaptureToken: expect.any(Object) }));
    expect(runAsNewDocumentTab).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(openBatchFailureMessage([{ name: 'notes.txt', reason: 'unsupported' }]), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);

    // Several photos picked with File > Open still open into tabs.
    openImage.mockClear();
    await result.current.openPickedFiles([accepted, second], 'open');
    expect(openImage.mock.calls.map(([file, mode]) => [file.name, mode])).toEqual([['accepted.png', 'open'], ['second.png', 'open']]);
    useEditorStore.getState().setDocument(null);
  });

  it('takes every file placed together back with one Undo, and brings them back with one Redo', () => {
    const start = createBlankDocument(300, 200, 'Composite');
    useEditorStore.getState().setDocument(start);
    const set = beginPlacedSet(useEditorStore.getState().document!, 3);
    for (const name of ['a', 'b']) {
      const before = useEditorStore.getState().document!;
      const layer = createRasterLayer({ name, width: 100, height: 100 });
      const step = placedSetStep(set);
      useEditorStore.getState().commitDocumentChange(step.label, before, replaceLayers(before, [...before.layers, layer], layer.id), step.history);
      set.layerIds.push(layer.id);
      set.looseIds.push(layer.id);
    }
    settlePlacedSet(set);
    const count = () => useEditorStore.getState().document!.layers.length - start.layers.length;
    expect(useEditorStore.getState().selectedLayerIds).toEqual(set.layerIds);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    useEditorStore.getState().undo();
    expect(count()).toBe(0);
    useEditorStore.getState().redo();
    expect(count()).toBe(2);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(set.layerIds);
    useEditorStore.getState().setDocument(null);
  });

  it('keeps an edit made while files are still being placed out of their Undo step', () => {
    useEditorStore.getState().setDocument(createBlankDocument(300, 200, 'Composite'));
    const set = beginPlacedSet(useEditorStore.getState().document!, 2);
    const place = (name: string) => {
      const before = useEditorStore.getState().document!;
      const layer = createRasterLayer({ name, width: 100, height: 100 });
      const step = placedSetStep(set);
      useEditorStore.getState().commitDocumentChange(step.label, before, replaceLayers(before, [...before.layers, layer], layer.id), step.history);
      set.layerIds.push(layer.id);
    };
    place('a');
    useEditorStore.getState().setLayerOpacity(set.layerIds[0]!, 0.5);
    place('b');
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.layers.at(-1)).toMatchObject({ name: 'a', opacity: 0.5 });
    useEditorStore.getState().setDocument(null);
  });

  it('stops placing picked files once the document they were placed into is gone, naming the unplaced ones', async () => {
    const showToast = vi.fn();
    const files = ['a.png', 'b.png', 'c.png'].map((name) => new File(['x'], name, { type: 'image/png' }));
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Composite'));
    const openImage = vi.fn(async (file: File) => {
      if (file.name === 'a.png') useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Other'));
      return true;
    });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'place' }, importProjectArchiveFile: vi.fn(),
      isOpenable: (file) => file.type === 'image/png', isOpenableName: (name) => name.endsWith('.png'), isPhotoshop: () => false, isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.openPickedFiles(files, 'place');

    expect(openImage).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.lastCall?.[0]).toContain('b.png');
    expect(showToast.mock.lastCall?.[0]).toContain('c.png');
    useEditorStore.getState().setDocument(null);
  });

  it('leaves out the files still to come once an Undo took back the placed ones, so that Redo still has those', async () => {
    const files = ['a.png', 'b.png', 'c.png', 'd.png'].map((name) => new File(['x'], name, { type: 'image/png' }));
    useEditorStore.getState().setDocument(createBlankDocument(300, 200, 'Composite'));
    const openFile = vi.fn(async (file: File, _mode: 'place', { placedSet }: BatchOpenFileOptions) => {
      const before = useEditorStore.getState().document!, layer = createRasterLayer({ name: file.name, width: 100, height: 100 }), step = placedSetStep(placedSet);
      useEditorStore.getState().commitDocumentChange(step.label, before, replaceLayers(before, [...before.layers, layer], layer.id), step.history);
      notePlaced(placedSet, layer.id);
      if (file.name === 'b.png') useEditorStore.getState().undo();
    });
    const showToast = vi.fn();
    const { result } = renderHook(() => usePlaceFiles(openFile, showToast));
    await result.current(files, []);
    expect(showToast.mock.lastCall?.slice(0, 2)).toEqual(['2 files were not placed because you pressed Undo: c.png, d.png.', 'info']);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document!.layers.slice(-2).map(({ name }) => name)).toEqual(['a.png', 'b.png']);
    useEditorStore.getState().setDocument(null);
  });

  it('never places a file that waited for an edit into another photo, and does not wait for an edit that was open before', async () => {
    vi.useFakeTimers();
    try {
      const files = ['a.png', 'b.png'].map((name) => new File(['x'], name, { type: 'image/png' }));
      let refusal = new FileOpenRefusal('The document changed while the image was being placed. Try again.');
      const openFile = vi.fn(async (_file: File, _mode: 'place', options: BatchOpenFileOptions) => { options.onOpenFailure?.(refusal); });
      const showToast = vi.fn();
      const { result } = renderHook(() => usePlaceFiles(openFile, showToast));
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Composite'));
      const placing = result.current(files, []);
      await vi.advanceTimersByTimeAsync(100);
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Other'));
      await vi.runAllTimersAsync();
      await placing;
      expect(openFile).toHaveBeenCalledOnce();
      expect(showToast.mock.lastCall?.[0]).toBe('2 files were not placed because the document changed: a.png, b.png.');

      refusal = new OpenEditRefusal('Finish or cancel the active edit before placing an image.');
      await result.current(files, []);
      expect(openFile).toHaveBeenCalledTimes(2);
      expect(showToast.mock.lastCall?.[0]).toContain('an edit on the photo is still open: a.png, b.png.');
    } finally {
      vi.useRealTimers();
      useEditorStore.getState().setDocument(null);
    }
  });

  // FIRST_RUN_COPY.chooseHint says this on Choose Photos…; change both together.
  it('opens several photos chosen in the native picker into tabs in picked order, each with its own handle', async () => {
    const png = (name: string) => new File(['x'], name, { type: 'image/png' });
    const files = [png('a.png'), new File(['x'], 'notes.txt', { type: 'text/plain' }), png('b.png'), png('c.png')];
    const handles = files.map((file) => ({ kind: 'file', name: file.name, getFile: () => Promise.resolve(file) }));
    const showOpenFilePicker = vi.fn().mockResolvedValue(handles);
    const pendingHandlesRef = { current: new Map<object, { readonly file: File; readonly handle: FileSystemFileHandle }>() };
    const handleSeen = new Map<string, unknown>();
    const openImage = vi.fn(async (file: File, _mode: unknown, options?: { recentCaptureToken?: object }) => {
      handleSeen.set(file.name, options?.recentCaptureToken ? pendingHandlesRef.current.get(options.recentCaptureToken)?.handle : undefined);
      if (file.name === 'b.png') throw new Error('decode failed');
    });
    const showToast = vi.fn();
    Object.assign(window, { showOpenFilePicker });
    try {
      const { result } = renderHook(() => useDocumentIO({
        activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
        documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
        isOpenable: (file) => file.type === 'image/png', isOpenableName: (name) => name.endsWith('.png'), isPhotoshop: () => false, isProjectArchive: () => false,
        librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef,
        latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
        remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
        snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
      }));

      await result.current.openFilePicker();

      expect(showOpenFilePicker).toHaveBeenCalledWith(expect.objectContaining({ multiple: true }));
      expect(openImage.mock.calls.map(([file, mode]) => [file.name, mode])).toEqual([['a.png', 'open'], ['b.png', 'open'], ['c.png', 'open']]);
      expect(handleSeen).toEqual(new Map([['a.png', handles[0]], ['b.png', handles[2]], ['c.png', handles[3]]]));
      expect(showToast).toHaveBeenCalledTimes(1);
      expect(showToast.mock.lastCall?.[0]).toContain('notes.txt');
      expect(showToast.mock.lastCall?.[0]).toContain('b.png');
      expect(showToast.mock.lastCall?.[1]).toBe('error');
    } finally {
      Reflect.deleteProperty(window, 'showOpenFilePicker');
    }
  });

  it('says the strip is full before any picker opens, unless the active tab is an empty one', async () => {
    const showOpenFilePicker = vi.fn().mockResolvedValue([]);
    const showDirectoryPicker = vi.fn().mockResolvedValue(null);
    Object.assign(window, { showOpenFilePicker, showDirectoryPicker });
    const showToast = vi.fn();
    const full = Array.from({ length: 24 }, (_, index) => ({ ...createEmptyDocumentTab('tab-' + String(index)), kind: 'document' as const }));
    const documentTabsRef = { current: full };
    const last = createEmptyDocumentTab('tab-0');
    try {
      const { result } = renderHook(() => useDocumentIO({
        activeDocumentTabIdRef: { current: 'tab-0' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef,
        documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
        isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false, isProjectArchive: () => false,
        librarySnapshotIdentityMatches: () => true, openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
        latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
        remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
        snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
      }));

      await result.current.openFilePicker();
      await result.current.openFolderPicker();
      expect(showOpenFilePicker).not.toHaveBeenCalled();
      expect(showDirectoryPicker).not.toHaveBeenCalled();
      expect(showToast.mock.calls).toEqual([[documentTabLimitMessage(), 'refused'], [documentTabLimitMessage(), 'refused']]);

      // An empty tab takes the photo itself, so it needs no room.
      Object.assign(full[0]!, last);
      await result.current.openFilePicker();
      expect(showOpenFilePicker).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(window, 'showOpenFilePicker');
      Reflect.deleteProperty(window, 'showDirectoryPicker');
    }
  });

  it('keeps a single native-picker photo on the single-file open with its handle', async () => {
    const picked = new File(['x'], 'only.png', { type: 'image/png' });
    const handle = { kind: 'file', name: picked.name, getFile: () => Promise.resolve(picked) };
    Object.assign(window, { showOpenFilePicker: vi.fn().mockResolvedValue([handle]) });
    const pendingHandlesRef = { current: new Map<object, { readonly file: File; readonly handle: FileSystemFileHandle }>() };
    let seen: unknown;
    const openImage = vi.fn(async (_file: File, _mode: unknown, options?: { recentCaptureToken?: object }) => {
      seen = options?.recentCaptureToken ? pendingHandlesRef.current.get(options.recentCaptureToken)?.handle : undefined;
    });
    const showToast = vi.fn();
    try {
      const { result } = renderHook(() => useDocumentIO({
        activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
        documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
        isOpenable: (file) => file.type === 'image/png', isOpenableName: (name) => name.endsWith('.png'), isPhotoshop: () => false, isProjectArchive: () => false,
        librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef,
        latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
        remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
        snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
      }));

      await result.current.openFilePicker();

      expect(openImage).toHaveBeenCalledTimes(1);
      expect(seen).toBe(handle);
      expect(showToast).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, 'showOpenFilePicker');
    }
  });

  it('passes each same-basename project its exact handle instead of looking it up by name', async () => {
    const openProject = vi.fn().mockResolvedValue(undefined);
    const pendingHandlesRef = { current: new Map<object, { readonly file: File; readonly handle: FileSystemFileHandle }>() };
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' },
      assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
      importProjectArchiveFile: vi.fn(), isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false,
      isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true, openImage: vi.fn(), openOpenRaster: vi.fn(),
      openPhotoshop: vi.fn(), openProject, pendingHandlesRef,
      latestRecentCaptureTokensRef: { current: new Map() },
      activeRecentCaptureTokensRef: { current: new Set() },
      recentCapturePredecessorsRef: { current: new WeakMap() },
      recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }),
      runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast: vi.fn(), snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));
    const first = new File(['a'], 'poster.gimpshop', { type: 'application/x-gimpshop' });
    const second = new File(['b'], 'poster.gimpshop', { type: 'application/x-gimpshop' });
    const firstHandle = { kind: 'file', name: 'poster.gimpshop' } as FileSystemFileHandle;
    const secondHandle = { kind: 'file', name: 'poster.gimpshop' } as FileSystemFileHandle;

    await result.current.openFileByMode(first, 'open', {}, firstHandle);
    await result.current.openFileByMode(second, 'open', {}, secondHandle);

    expect(openProject).toHaveBeenNthCalledWith(1, first, expect.objectContaining({ recentCaptureToken: expect.any(Object) }), firstHandle);
    expect(openProject).toHaveBeenNthCalledWith(2, second, expect.objectContaining({ recentCaptureToken: expect.any(Object) }), secondHandle);
    expect(pendingHandlesRef.current).toHaveLength(0);
  });

  it('retires a per-open Recents handle when a same-name drop fails', async () => {
    const file = new File(['bad'], 'poster.gimpshop', { type: 'application/x-gimpshop' });
    const handle = { kind: 'file', name: 'poster.gimpshop' } as FileSystemFileHandle;
    const pendingHandlesRef = { current: new Map<object, { readonly file: File; readonly handle: FileSystemFileHandle }>() };
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
      importProjectArchiveFile: vi.fn(), isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false,
      isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true, openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(),
      openProject: vi.fn().mockRejectedValue(new Error('decode failed')), pendingHandlesRef,
      latestRecentCaptureTokensRef: { current: new Map() },
      activeRecentCaptureTokensRef: { current: new Set() },
      recentCapturePredecessorsRef: { current: new WeakMap() },
      recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true),
      setLoadedDocument: vi.fn(), showToast: vi.fn(), snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.openFileByMode(file, 'open', {}, handle);

    expect(pendingHandlesRef.current).toHaveLength(0);
  });

  it('restores stalled A after a later no-handle same-name open fails, and exhausts a failed no-handle admission', async () => {
    const first = new File(['a'], 'poster.gimpshop', { type: 'application/x-gimpshop' });
    const second = new File(['b'], 'poster.gimpshop', { type: 'application/x-gimpshop' });
    const firstHandle = { kind: 'file', name: 'poster.gimpshop' } as FileSystemFileHandle;
    const pendingHandlesRef = { current: new Map<object, { readonly file: File; readonly handle: FileSystemFileHandle }>() };
    const latestRecentCaptureTokensRef = { current: new Map<string, object>() };
    const activeRecentCaptureTokensRef = { current: new Set<object>() };
    const recentCapturePredecessorsRef = { current: new WeakMap<object, object | undefined>() };
    const recentCaptureStatesRef = { current: new Map<object, 'pending' | 'consumed'>() };
    const openProject = vi.fn(async (_file: File, options?: { recentCaptureToken?: object }) => {
      const token = options?.recentCaptureToken;
      if (openProject.mock.calls.length === 1 && token) {
        // Model A's real Canvas capture call: it owns the token while H1 is
        // still awaiting thumbnail persistence.
        recentCaptureStatesRef.current.set(token, 'consumed');
        return;
      }
      throw new Error('decode failed');
    });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
      importProjectArchiveFile: vi.fn(), isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false,
      isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true, openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject,
      pendingHandlesRef, latestRecentCaptureTokensRef, activeRecentCaptureTokensRef, recentCapturePredecessorsRef, recentCaptureStatesRef,
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true),
      setLoadedDocument: vi.fn(), showToast: vi.fn(), snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.openFileByMode(first, 'open', {}, firstHandle);
    const a = openProject.mock.calls[0]?.[1]?.recentCaptureToken;
    await result.current.openFileByMode(second, 'open');
    expect(a).toBeDefined();
    expect(latestRecentCaptureTokensRef.current.get(recentAssetId('poster.gimpshop', 'project'))).toBe(a);
    expect(activeRecentCaptureTokensRef.current.has(a!)).toBe(true);

    const solo = new File(['c'], 'solo.gimpshop', { type: 'application/x-gimpshop' });
    await result.current.openFileByMode(solo, 'open');
    expect(latestRecentCaptureTokensRef.current.has(recentAssetId('solo.gimpshop', 'project'))).toBe(false);
    expect(activeRecentCaptureTokensRef.current).toHaveLength(1);
    expect(recentCaptureStatesRef.current).toHaveLength(1);
  });

  it('retires a successful recordRecent:false open because no Recents capture consumed it', async () => {
    const file = new File(['x'], 'quiet.gimpshop', { type: 'application/x-gimpshop' });
    const latestRecentCaptureTokensRef = { current: new Map<string, object>() };
    const activeRecentCaptureTokensRef = { current: new Set<object>() };
    const recentCaptureStatesRef = { current: new Map<object, 'pending' | 'consumed'>() };
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false, isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true,
      openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn().mockResolvedValue(undefined), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef, activeRecentCaptureTokensRef, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef,
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true),
      setLoadedDocument: vi.fn(), showToast: vi.fn(), snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));

    await result.current.openFileByMode(file, 'open', { recordRecent: false });
    expect(latestRecentCaptureTokensRef.current).toHaveLength(0);
    expect(activeRecentCaptureTokensRef.current).toHaveLength(0);
    expect(recentCaptureStatesRef.current).toHaveLength(0);
  });

  it('CR9 — leases a Library snapshot through the exact editable path, not a flattened File', async () => {
    const leased: Array<{ opened: boolean }> = [];
    const withTransientDocumentLease = vi.fn(async (
      open: (token: unknown) => Promise<void>,
      callback: (lease: unknown) => Promise<unknown>,
    ) => {
      await open('transition-token');
      leased.push({ opened: true });
      return callback({ documentId: 'transient', leaseId: 'lease-1' });
    });
    const snapshots = await import('@/lib/library/projectDocuments');
    const document = { ...createBlankDocument(8, 8, 'Saved'), layers: [], activeLayerId: null };
    const header = vi.spyOn(snapshots, 'loadProjectDocumentSnapshotHeader').mockResolvedValue({
      fidelity: 'editable', document, resourceIds: [], layerSourceResourceIds: new Map(), layerMaskResourceIds: new Map(),
    });
    const compositorRef: DocumentLifecyclePorts['compositorRef'] = { current: null };
    const setLoadedDocument = vi.fn();
    const runAsNewDocumentTab = vi.fn(async (_title, operation) => {
      expect(compositorRef.current).toBeNull();
      compositorRef.current = { caps: { maxTextureSize: 4096 }, resources: { updateSelectionTexture: vi.fn() }, invalidate: vi.fn() } as never;
      await operation('transition-token');
      return true;
    });
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(),
      compositorRef, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' },
      importProjectArchiveFile: vi.fn(), isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false,
      isProjectArchive: () => false, librarySnapshotIdentityMatches: () => true, openImage: vi.fn(), openOpenRaster: vi.fn(),
      openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() },
      recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab,
      setLoadedDocument, showToast: vi.fn(), snapshotRgbaToMask: () => new Float32Array(),
      withTransientDocumentLease: withTransientDocumentLease as unknown as never,
    }));

    const callback = vi.fn().mockResolvedValue('editable result');
    useAgentWorkspaceStore.setState({ open: false, showAskOnPhotoOpen: true, pendingPhotoId: null });
    try {
      await expect(result.current.withTransientLibrarySnapshotDocument(
        { tileDocumentId: 'library/tile-1', title: 'Hero' }, callback,
      )).resolves.toBe('editable result');
      expect(withTransientDocumentLease).toHaveBeenCalledOnce();
      expect(runAsNewDocumentTab).toHaveBeenCalledOnce();
      expect(setLoadedDocument).toHaveBeenCalledWith({ ...document, name: 'Hero' }, expect.objectContaining({ transitionToken: 'transition-token' }));
      expect(callback).toHaveBeenCalledOnce();
      expect(leased).toHaveLength(1);
      // Transient automation leases never open Ask panels.
      expect(useAgentWorkspaceStore.getState().pendingPhotoId).toBeNull();
      compositorRef.current = null;
      const recentBefore = useEditorStore.getState().recentFiles;
      await expect(result.current.openLibrarySnapshotInTab('library/tile-1', 'Hero')).resolves.toMatchObject({ opened: true });
      // A saved copy is no file to reopen, so the Recents line ("Files you open…") must not promise it.
      expect(useEditorStore.getState().recentFiles).toBe(recentBefore);
      expect(runAsNewDocumentTab).toHaveBeenCalledTimes(2);
      // Interactive library snapshot opens reserve Ask just like file opens from disk.
      expect(useAgentWorkspaceStore.getState().pendingPhotoId).toBe(document.id);
    } finally {
      useAgentWorkspaceStore.setState({ pendingPhotoId: null, showAskOnPhotoOpen: false });
      header.mockRestore();
    }
  });
});

describe('useDocumentLifecycle Smart Object commit', () => {
  it.each(['before the commit', 'as the parent becomes active'])('honors a parent layer locked %s and allows retry after unlock', async (when) => {
    resetTabAndEditorStores();
    const target = createRasterLayer({ name: 'Product', width: 8, height: 8 });
    target.smartObject = { version: 1, name: 'Product' };
    const neighbor = createRasterLayer({ name: 'Neighbor', width: 8, height: 8, locked: true });
    const parent = { ...createBlankDocument(8, 8, 'Parent'), layers: [target, neighbor], activeLayerId: target.id };
    const child = createBlankDocument(8, 8, 'Contents');
    const originalPixels = new Uint8Array(8 * 8 * 4).fill(71);
    const childPixels = new Uint8Array(8 * 8 * 4).fill(149);
    const neighborPixels = new Uint8Array(8 * 8 * 4).fill(35);
    const pixels = new Map([[target.id, originalPixels], [neighbor.id, neighborPixels]]);
    const bridge = {
      copyLayer: vi.fn((from: string, to: string) => { pixels.set(to, pixels.get(from)!.slice()); }),
      applyImage: vi.fn((id: string, _kind: string, _w: number, _h: number, rgba: Uint8Array) => { pixels.set(id, rgba.slice()); }),
      restoreLayer: vi.fn((from: string, to: string) => { pixels.set(to, pixels.get(from)!.slice()); }),
      disposeLayer: vi.fn(),
      disposeBackup: vi.fn(),
    } satisfies Partial<LayerResourceBridge>;
    const showToast = vi.fn();
    const ports = lifecyclePorts(parent, showToast);
    const readCompositePixelsSrgb = vi.fn(() => ({ width: 8, height: 8, data: childPixels }));
    ports.compositorRef.current = { invalidate: vi.fn(), readCompositePixelsSrgb } as never;

    useEditorStore.getState().setDocument(parent);
    if (when === 'before the commit') useEditorStore.getState().setLayerLocked(target.id, true);
    const parentTab = sessionTab('parent', useEditorStore.getState().captureDocumentSession());
    useEditorStore.getState().setDocument(child, { dirty: true });
    const childSession = useEditorStore.getState().captureDocumentSession();
    const link = {
      parentTabId: parentTab.id, parentDocumentId: parent.id, layerId: target.id, layerName: target.name,
      parentSourceMatches: () => true,
    };
    useDocumentTabsStore.getState().publish([parentTab, { ...sessionTab('child', childSession), smartObjectEdit: link }], 'child');
    useEditorStore.setState({ resourceBridge: bridge as unknown as LayerResourceBridge });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const lockOnActivation = vi.fn(() => useEditorStore.getState().setLayerLocked(target.id, true));
    const unsubscribe = useDocumentTabsStore.subscribe((tabs, previous) => {
      if (when === 'as the parent becomes active' && tabs.activeTabId === 'parent' && previous.busy && !tabs.busy
        && lockOnActivation.mock.calls.length === 0) lockOnActivation();
    });
    try {
      await expect(result.current.commitSmartObjectContents()).rejects.toThrow(smartObjectPreviewCopy.parentLocked(target.name));
      expect(lockOnActivation).toHaveBeenCalledTimes(when === 'as the parent becomes active' ? 1 : 0);
      expect(readCompositePixelsSrgb).toHaveBeenCalledTimes(when === 'as the parent becomes active' ? 1 : 0);
      expect(bridge.copyLayer).not.toHaveBeenCalled();
      expect(bridge.applyImage).not.toHaveBeenCalled();
      expect(pixels.get(target.id)).toBe(originalPixels);
      expect(pixels.get(neighbor.id)).toBe(neighborPixels);
      expect(useDocumentTabsStore.getState().activeTabId).toBe('child');
      const retainedChild = useDocumentTabsStore.getState().tabs.find(tab => tab.id === 'child');
      expect(retainedChild).toMatchObject({ dirty: true, smartObjectEdit: link });
      expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), childSession)).toBe(true);
      expect(showToast.mock.calls.some(([, tone]) => tone === 'success')).toBe(false);

      await result.current.switchDocumentTab('parent');
      expect(useEditorStore.getState().history.undoStack.map(command => command.label)).toEqual(['Lock layer']);
      useEditorStore.getState().setLayerLocked(target.id, false);
      await result.current.switchDocumentTab('child');
      await result.current.commitSmartObjectContents();
      expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['parent']);
      expect(pixels.get(target.id)).toEqual(childPixels);
      expect(pixels.get(neighbor.id)).toBe(neighborPixels);
      expect(useEditorStore.getState().history.undoStack.map(command => command.label))
        .toEqual(['Lock layer', 'Unlock layer', 'Commit Smart Object contents']);
      useEditorStore.getState().undo();
      expect(pixels.get(target.id)).toEqual(originalPixels);
      expect(pixels.get(neighbor.id)).toBe(neighborPixels);
    } finally {
      unsubscribe();
      resetTabAndEditorStores();
      useEditorStore.setState({ resourceBridge: null });
    }
  });

  it('carries the AI mark between a Smart Object and its contents in both directions and reverts it on Undo', async () => {
    resetTabAndEditorStores();
    const target = createRasterLayer({ name: 'Product', width: 8, height: 8 });
    target.smartObject = { version: 1, name: 'Product' };
    const parent = { ...createBlankDocument(8, 8, 'Parent'), layers: [target], activeLayerId: target.id };
    const photoLayer = createRasterLayer({ name: 'Photo', width: 8, height: 8 });
    const paintedLayer = createRasterLayer({ name: 'AI Patch', width: 8, height: 8, aiMade: 'part' });
    const child = { ...createBlankDocument(8, 8, 'Contents'), layers: [photoLayer, paintedLayer], activeLayerId: paintedLayer.id };
    const originalPixels = new Uint8Array(8 * 8 * 4).fill(50);
    const childPixels = new Uint8Array(8 * 8 * 4).fill(120);
    const pixels = new Map([[target.id, originalPixels]]);
    const bridge = {
      copyLayer: vi.fn((from: string, to: string) => { pixels.set(to, pixels.get(from)!.slice()); }),
      applyImage: vi.fn((id: string, _kind: string, _w: number, _h: number, rgba: Uint8Array) => { pixels.set(id, rgba.slice()); }),
      restoreLayer: vi.fn((from: string, to: string) => { pixels.set(to, pixels.get(from)!.slice()); }),
      readLayerPixels: vi.fn(() => ({ width: 8, height: 8, data: childPixels.slice() })),
      installLayerPixelsChecked: vi.fn(() => true),
      disposeLayer: vi.fn(),
      disposeBackup: vi.fn(),
    } satisfies Partial<LayerResourceBridge>;
    const ports = lifecyclePorts(parent, vi.fn());
    ports.compositorRef.current = {
      invalidate: vi.fn(),
      readCompositePixelsSrgb: vi.fn(() => ({ width: 8, height: 8, data: childPixels })),
      captureLayerHistoryResourceProof: vi.fn(() => () => true),
    } as never;

    useEditorStore.getState().setDocument(parent);
    const parentTab = sessionTab('parent', useEditorStore.getState().captureDocumentSession());
    useEditorStore.getState().setDocument(child, { dirty: true });
    const childSession = useEditorStore.getState().captureDocumentSession();
    const link = {
      parentTabId: parentTab.id, parentDocumentId: parent.id, layerId: target.id, layerName: target.name,
      parentSourceMatches: () => true,
    };
    useDocumentTabsStore.getState().publish([parentTab, { ...sessionTab('child', childSession), smartObjectEdit: link }], 'child');
    useEditorStore.setState({ resourceBridge: bridge as unknown as LayerResourceBridge });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      await result.current.commitSmartObjectContents();
      expect(useEditorStore.getState().document?.layers.find(l => l.id === target.id)?.aiMade).toBe('part');
      // Reopening Edit Contents carries the parent Smart Object's mark back into the contents tab.
      await result.current.editSmartObjectContents(target.id);
      expect(useEditorStore.getState().document?.layers[0]?.aiMade).toBe('part');
      await result.current.switchDocumentTab('parent');
      // Undo restores both pixels and the absent AI mark in one step.
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document?.layers.find(l => l.id === target.id)?.aiMade).toBeUndefined();
      expect(pixels.get(target.id)).toEqual(originalPixels);
    } finally {
      resetTabAndEditorStores();
      useEditorStore.setState({ resourceBridge: null });
    }
  });
});

describe('useDocumentLifecycle close ordering', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(documentPaging, 'captureDocumentTabPreview').mockResolvedValue('data:image/png;base64,preview');
    resetTabAndEditorStores();
  });

  it('offers Retry for a first-use PSD fetch failure after restoring the source tab', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
    const showToast = vi.fn();
    const ports = { ...lifecyclePorts(source, showToast), isPhotoshop: () => true };
    ports.compositorRef.current = {
      resources: { disposeLayer: vi.fn() }, invalidate: vi.fn(),
    } as never;
    const load = vi.spyOn(photoshopLoader, 'loadPhotoshop').mockRejectedValue(
      new photoshopLoader.PhotoshopSupportUnavailableError(new TypeError('offline')),
    );
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      await expect(result.current.openPhotoshopInDocumentTab(new File(['psd'], 'offline.psd'))).resolves.toBe(false);
      expect(showToast).toHaveBeenCalledWith(photoshopSupportCopy.unavailable, 'error', expect.objectContaining({ label: photoshopSupportCopy.retry }), undefined, OPEN_BATCH_NOTICE_POLICY);
      expect(useEditorStore.getState().document).toBe(source);
      expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
      expect(ports.tabOperationBusyRef.current).toBe(false);
      expect(useEditorStore.getState().history).toBe(session.history);
      const action = showToast.mock.calls.find(call => call[2]?.label === photoshopSupportCopy.retry)?.[2];
      action.run();
      await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(ports.tabOperationBusyRef.current).toBe(false));
    } finally { load.mockRestore(); }
  });

  it('offers Retry for a PSD export fetch failure without readback or History', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const history = useEditorStore.getState().history;
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast);
    const readLayerPixelsSrgb = vi.fn();
    ports.compositorRef.current = { isContextLost: () => false, readLayerPixelsSrgb } as never;
    const load = vi.spyOn(photoshopLoader, 'loadPhotoshop').mockRejectedValue(
      new photoshopLoader.PhotoshopSupportUnavailableError(new TypeError('offline')),
    );
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      await expect(result.current.exportPhotoshop()).resolves.toMatchObject({ status: 'not-requested', reason: photoshopSupportCopy.unavailable });
      expect(showToast).toHaveBeenCalledWith(photoshopSupportCopy.unavailable, 'error', expect.objectContaining({ label: photoshopSupportCopy.retry }));
      expect(readLayerPixelsSrgb).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(source);
      expect(useEditorStore.getState().history).toBe(history);
      expect(ports.tabOperationBusyRef.current).toBe(false);
      const action = showToast.mock.calls.find(call => call[2]?.label === photoshopSupportCopy.retry)?.[2];
      action.run();
      await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
      await waitFor(() => expect(ports.tabOperationBusyRef.current).toBe(false));
    } finally { load.mockRestore(); }
  });

  it('says why a PSD is too large, and keeps any other writer failure general', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast);
    ports.compositorRef.current = { isContextLost: () => false } as never;
    const photoshop = await import('@/lib/project/photoshop');
    const load = vi.spyOn(photoshopLoader, 'loadPhotoshop').mockResolvedValue({
      ...photoshop,
      createPhotoshopDocument: options => photoshop.createPhotoshopDocument({ ...options, maxWorkingSetBytes: 1024 }),
    });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      const refused = await result.current.exportPhotoshop();
      const reason = refused.status === 'not-requested' ? refused.reason : '';
      expect(reason).toMatch(/^This document is too large to export as PSD\. It needs about .+ of memory, above the 1\.0 KB limit\. No download was requested\./);
      expect(showToast).toHaveBeenLastCalledWith(reason, 'error');
      expect(ports.tabOperationBusyRef.current).toBe(false);
      // The export dialog shows the reason it is handed, so no notice repeats it behind the dialog.
      showToast.mockClear();
      await expect(result.current.exportPhotoshop(undefined, { reviewPrepared: async () => 'discard' })).resolves.toEqual({ status: 'not-requested', reason });
      expect(showToast).not.toHaveBeenCalled();
      load.mockResolvedValue({ ...photoshop, createPhotoshopDocument: () => { throw new Error('raw writer text'); } });
      await expect(result.current.exportPhotoshop()).resolves.toMatchObject({ status: 'not-requested', reason: LAYERED_EXPORT_COPY.failed });
    } finally { load.mockRestore(); }
  });

  it.each([false, true])('pages ordinary opens after rest but retains a temporary lease source (retained busy: %s)', async retainBusyOnSuccess => {
    vi.useFakeTimers();
    try {
      const source = createBlankDocument(8, 8, 'Source');
      const opened = createBlankDocument(8, 8, 'Opened');
      useEditorStore.getState().setDocument(source, { dirty: false });
      useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
      const pageLayerResource = vi.fn().mockResolvedValue(true);
      const ports = lifecyclePorts(source);
      ports.compositorRef.current = {
        resources: { pageLayerResource, hydrateLayerResource: vi.fn(), isLayerResourcePaged: () => false },
        getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), invalidate: vi.fn(),
      } as never;
      const { result } = renderHook(() => useDocumentLifecycle(ports));
      await result.current.prepareAskSetPaging();
      await expect(result.current.runAsNewDocumentTab('Opened', async token => {
        useEditorStore.getState().setDocument(opened, { transitionToken: token });
      }, { retainBusyOnSuccess })).resolves.toBe(true);
      expect(pageLayerResource).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(documentPaging.DEFERRED_PAGING_DELAY_MS);
      expect(pageLayerResource).toHaveBeenCalledTimes(retainBusyOnSuccess ? 0 : source.layers.length);
    } finally { vi.useRealTimers(); }
  });

  it('opens beyond the old 512 MB cap and restores the exact edited session and History on return', async () => {
    const source = createBlankDocument(6000, 4000, 'Source');
    const opened = createBlankDocument(6000, 4000, 'Opened');
    useEditorStore.getState().setDocument(source, { dirty: true });
    const undo = { label: 'Retained edit', do: vi.fn(), undo: vi.fn(), memoryBytes: 616 * 1024 * 1024 };
    useEditorStore.setState({ history: { ...createHistoryState(), undoStack: [undo], estimatedMemoryBytes: undo.memoryBytes } });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const cold = new Set<string>();
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = { resources: {
      pageLayerResource: vi.fn(async (id: string) => { cold.add(id); return true; }),
      hydrateLayerResource: vi.fn(async (id: string) => { cold.delete(id); }),
      isLayerResourcePaged: (id: string) => cold.has(id),
    }, invalidate: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await expect(result.current.runAsNewDocumentTab('Opened', async token => {
      expect(cold.has(source.layers[0]!.id)).toBe(true);
      useEditorStore.getState().setDocument(opened, { transitionToken: token });
    })).resolves.toBe(true);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(2);
    await result.current.switchDocumentTab('source');
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(cold.has(source.layers[0]!.id)).toBe(false);
    // Both fit, so the photo that was left is written away only once the person rests.
    expect(cold.has(opened.layers[0]!.id)).toBe(false);
    useEditorStore.getState().undo();
    expect(undo.undo).toHaveBeenCalledOnce();
  });

  it('creates another document within the GPU dimensions without a fixed session byte ceiling', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(source);
    const allocate = vi.fn();
    ports.compositorRef.current = { caps: { maxTextureSize: 16384 }, resources: { createLayerTexture: allocate }, clearLayer: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await result.current.createNewDocumentInTab({ width: 15000, height: 10000, dpi: 72, fill: 'white' });
    expect(allocate).toHaveBeenCalledWith(expect.any(String), 15000, 10000);
    expect(useEditorStore.getState().document?.width).toBe(15000);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(2);
  });

  it('refuses a New Canvas the GPU cannot allocate before the editor changes, and keeps the exact source', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: true });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
    const ports = lifecyclePorts(source);
    const dispose = vi.fn();
    const clearLayer = vi.fn((layerId: string) => { throw new Error(`Framebuffer is incomplete for ${layerId}.`); });
    ports.compositorRef.current = { caps: { maxTextureSize: 16384 }, resources: { createLayerTexture: vi.fn(), dispose }, clearLayer, invalidate: vi.fn() } as never;
    const published: unknown[] = [];
    const observe = useEditorStore.subscribe(state => { if (state.document !== source) published.push(state.document); });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.createNewDocumentInTab({ width: 15000, height: 10000, dpi: 72, fill: 'white' });
    observe();

    // The failed allocation never became a document, not even for one publish.
    expect(published).toEqual([]);
    expect(clearLayer).toHaveBeenCalledOnce();
    expect(dispose).toHaveBeenCalledWith(clearLayer.mock.calls[0]![0]);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), session)).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['source']);
    expect(ports.showToast).toHaveBeenCalledWith('This device could not make a 15000 × 10000 px canvas. Try a smaller size.', 'error');

    // Past the hardware texture size the request is refused with no allocation at all.
    clearLayer.mockClear();
    vi.mocked(ports.showToast).mockClear();
    await result.current.createNewDocumentInTab({ width: 20000, height: 10, dpi: 72, fill: 'white' });
    // One notice, about the size: never a second one blaming a damaged file.
    expect(vi.mocked(ports.showToast).mock.calls).toEqual([
      ['A 20000 × 10 px canvas is too large for this device. Each side can be up to 16,384 px.', 'error'],
    ]);
    expect(clearLayer).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(source);
    expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['source']);
  });

  it('retires the storage refusal after keeping the exact source and retrying successfully', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(source, { dirty: true });
    useEditorStore.setState({ history: { ...createHistoryState(), estimatedMemoryBytes: 616 * 1024 * 1024 } });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(source, vi.fn(), request => { captured.current = request; });
    const page = vi.fn().mockRejectedValueOnce(new DOMException('full', 'QuotaExceededError')).mockResolvedValue(true);
    ports.compositorRef.current = { resources: { pageLayerResource: page }, invalidate: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const operation = vi.fn(async token => useEditorStore.getState().setDocument(opened, { transitionToken: token }));
    await expect(result.current.runAsNewDocumentTab('Opened', operation)).resolves.toBe(false);
    expect(operation).not.toHaveBeenCalled();
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), session)).toBe(true);
    expect(captured.current?.storagePressure).toBe(true);
    // Even a stale or synthetic discard cannot bypass the download/save choice.
    captured.current!.resolve('discard');
    await waitFor(() => expect(captured.current).toBeNull());
    await new Promise<void>(resolve => queueMicrotask(resolve));
    expect(useEditorStore.getState().document).toBe(source);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    await expect(result.current.runAsNewDocumentTab('Opened', operation)).resolves.toBe(true);
    expect(ports.showToast).not.toHaveBeenCalledWith(expect.any(String), 'error');
    expect(captured.current).toBeNull();
  });

  it('keeps the left photo loaded if deferred paging fails on full storage, and opens the storage window on the next open even when photo 2 fits', async () => {
    vi.useFakeTimers();
    try {
      const first = createBlankDocument(6000, 4000, 'First');
      const second = createBlankDocument(8, 8, 'Second');
      const third = createBlankDocument(8, 8, 'Third');
      // Saved, because an unsaved photo waits for its recovery copy before anything is written.
      useEditorStore.getState().setDocument(first, { dirty: false });
      useDocumentTabsStore.getState().publish([sessionTab('first', useEditorStore.getState().captureDocumentSession())], 'first');
      const captured: { current: CloseDocumentRequest | null } = { current: null };
      const ports = lifecyclePorts(first, vi.fn(), request => { captured.current = request; });
      const cold = new Set<string>();
      const page = vi.fn(async (id: string) => {
        if (id === first.layers[0]!.id) throw new DOMException('full', 'QuotaExceededError');
        cold.add(id);
        return true;
      });
      ports.compositorRef.current = {
        resources: { pageLayerResource: page, hydrateLayerResource: vi.fn(async (id: string) => { cold.delete(id); }), isLayerResourcePaged: (id: string) => cold.has(id) },
        invalidate: vi.fn(),
      } as never;
      const { result } = renderHook(() => useDocumentLifecycle(ports));

      // First new-tab open keeps `first` resident and schedules the deferred write.
      await expect(result.current.runAsNewDocumentTab('Second', async token => {
        useEditorStore.getState().setDocument(second, { transitionToken: token });
      })).resolves.toBe(true);
      expect(page).not.toHaveBeenCalled();

      // Deferred write hits full storage on `first`: `first` stays loaded and no dialog interrupts the open photo.
      await vi.advanceTimersByTimeAsync(documentPaging.DEFERRED_PAGING_DELAY_MS);
      expect(page).toHaveBeenCalledWith(first.layers[0]!.id, expect.any(Function), 0, expect.any(Function));
      expect(cold.size).toBe(0);
      expect(captured.current).toBeNull();

      // Next open retries `first` even though small `second` would fit, fails cleanly, and opens the storage window.
      const secondSession = useEditorStore.getState().captureDocumentSession();
      const openThird = vi.fn(async token => useEditorStore.getState().setDocument(third, { transitionToken: token }));
      await expect(result.current.runAsNewDocumentTab('Third', openThird)).resolves.toBe(false);
      expect(openThird).not.toHaveBeenCalled();
      expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), secondSession)).toBe(true);
      expect(cold.has(second.layers[0]!.id)).toBe(false);
      expect(captured.current?.storagePressure).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('pages synchronously for automation, copies, restore/repair, non-final batch files, and over-budget pairs', async () => {
    vi.useFakeTimers();
    try {
      for (const [label, opts] of [
        ['automation', { executionGateAlreadyOwned: true }],
        ['copy', { beforePending: () => {} }],
        ['restore/repair', { onPermanentPublication: () => {} }],
        ['non-final batch', { canDeferPaging: false }],
      ] as const) {
        resetTabAndEditorStores();
        const source = createBlankDocument(8, 8, `Source ${label}`);
        const opened = createBlankDocument(8, 8, `Opened ${label}`);
        useEditorStore.getState().setDocument(source, { dirty: false });
        useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
        const cold = new Set<string>();
        const ports = lifecyclePorts(source);
        ports.compositorRef.current = {
          resources: {
            pageLayerResource: vi.fn(async (id: string) => { cold.add(id); return true; }),
            hydrateLayerResource: vi.fn(async (id: string) => { cold.delete(id); }),
            isLayerResourcePaged: (id: string) => cold.has(id),
          },
          invalidate: vi.fn(),
        } as never;
        const { result } = renderHook(() => useDocumentLifecycle(ports));
        await expect(result.current.runAsNewDocumentTab(label, async token => {
          expect(cold.has(source.layers[0]!.id), label).toBe(true);
          useEditorStore.getState().setDocument(opened, { transitionToken: token });
        }, opts)).resolves.toBe(true);
      }

      // Leaving photo fits <= 512 MiB, but incoming photo pushes the pair past MAX_DOCUMENT_TABS_SESSION_BYTES: pages immediately on publish.
      resetTabAndEditorStores();
      const leaving = createBlankDocument(8000, 6000, 'Leaving 48MP');
      const incoming = createBlankDocument(10000, 9000, 'Incoming 90MP');
      useEditorStore.getState().setDocument(leaving, { dirty: false });
      useDocumentTabsStore.getState().publish([sessionTab('leaving', useEditorStore.getState().captureDocumentSession())], 'leaving');
      const cold = new Set<string>();
      const ports = lifecyclePorts(leaving);
      ports.compositorRef.current = {
        resources: {
          pageLayerResource: vi.fn(async (id: string) => { cold.add(id); return true; }),
          hydrateLayerResource: vi.fn(async (id: string) => { cold.delete(id); }),
          isLayerResourcePaged: (id: string) => cold.has(id),
        },
        invalidate: vi.fn(),
      } as never;
      const { result } = renderHook(() => useDocumentLifecycle(ports));
      await expect(result.current.runAsNewDocumentTab('Incoming', async token => {
        expect(cold.has(leaving.layers[0]!.id)).toBe(false);
        useEditorStore.getState().setDocument(incoming, { transitionToken: token });
      })).resolves.toBe(true);
      expect(cold.has(leaving.layers[0]!.id)).toBe(true);
    } finally { vi.useRealTimers(); }
  });

  it('cancels stale deferred paging on Two Up switch and hover preload, and re-arms after a failed open', async () => {
    vi.useFakeTimers();
    let stopTwoUp: (() => void) | undefined;
    try {
      // 1. Two Up switch within 1.5 s cancels the stale timer so the companion photo stays loaded.
      const first = createBlankDocument(8, 8, 'First');
      const second = createBlankDocument(8, 8, 'Second');
      useEditorStore.getState().setDocument(first, { dirty: false });
      useDocumentTabsStore.getState().publish([sessionTab('first', useEditorStore.getState().captureDocumentSession())], 'first');
      const cold = new Set<string>();
      const ports = lifecyclePorts(first);
      ports.compositorRef.current = {
        resources: {
          pageLayerResource: vi.fn(async (id: string) => { cold.add(id); return true; }),
          hydrateLayerResource: vi.fn(async (id: string) => { cold.delete(id); }),
          isLayerResourcePaged: (id: string) => cold.has(id),
        },
        invalidate: vi.fn(),
      } as never;
      const { result } = renderHook(() => useDocumentLifecycle(ports));
      await expect(result.current.runAsNewDocumentTab('Second', async token => {
        useEditorStore.getState().setDocument(second, { transitionToken: token });
      })).resolves.toBe(true);
      stopTwoUp = provideTwoUpArrival(tabId => (tabId === 'first' ? { kind: 'fit' } : null));
      await result.current.switchDocumentTab('first');
      expect(cold.has(second.layers[0]!.id)).toBe(false);
      await vi.advanceTimersByTimeAsync(documentPaging.DEFERRED_PAGING_DELAY_MS + 500);
      expect(cold.has(second.layers[0]!.id)).toBe(false);
      stopTwoUp();
      stopTwoUp = undefined;

      // 2. Hover preload cancels the stale deferred timer so the preloaded tab is not cut short at 1.5 s.
      resetTabAndEditorStores();
      cold.clear();
      const p1 = createBlankDocument(8, 8, 'P1');
      const p2 = createBlankDocument(8, 8, 'P2');
      useEditorStore.getState().setDocument(p1, { dirty: false });
      useDocumentTabsStore.getState().publish([sessionTab('p1', useEditorStore.getState().captureDocumentSession())], 'p1');
      const hoverPorts = lifecyclePorts(p1);
      hoverPorts.compositorRef.current = ports.compositorRef.current;
      const hoverHook = renderHook(() => useDocumentLifecycle(hoverPorts));
      await expect(hoverHook.result.current.runAsNewDocumentTab('P2', async token => {
        useEditorStore.getState().setDocument(p2, { transitionToken: token });
      })).resolves.toBe(true);
      await hoverHook.result.current.loadDocumentTabAhead('p1');
      await vi.advanceTimersByTimeAsync(documentPaging.DEFERRED_PAGING_DELAY_MS + 500);
      expect(cold.has(p1.layers[0]!.id)).toBe(false);

      // 3. A failed open within 1.5 s rolls back and re-arms deferred paging so the earlier deferred photo is not stranded.
      resetTabAndEditorStores();
      cold.clear();
      const a = createBlankDocument(8, 8, 'A');
      const b = createBlankDocument(8, 8, 'B');
      useEditorStore.getState().setDocument(a, { dirty: false });
      useDocumentTabsStore.getState().publish([sessionTab('a', useEditorStore.getState().captureDocumentSession())], 'a');
      const failPorts = lifecyclePorts(a);
      failPorts.compositorRef.current = ports.compositorRef.current;
      const failHook = renderHook(() => useDocumentLifecycle(failPorts));
      await expect(failHook.result.current.runAsNewDocumentTab('B', async token => {
        useEditorStore.getState().setDocument(b, { transitionToken: token });
      })).resolves.toBe(true);
      await expect(failHook.result.current.runAsNewDocumentTab('C', async () => {
        throw new Error('unreadable');
      })).resolves.toBe(false);
      expect(cold.has(a.layers[0]!.id)).toBe(false);
      await vi.advanceTimersByTimeAsync(documentPaging.DEFERRED_PAGING_DELAY_MS + 100);
      expect(cold.has(a.layers[0]!.id)).toBe(true);
    } finally {
      stopTwoUp?.();
      vi.useRealTimers();
    }
  });

  it('refuses queued set preparation after a temporary open retains its transition fence', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Temporary');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const pageLayerResource = vi.fn().mockResolvedValue(undefined);
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = {
      resources: { pageLayerResource, hydrateLayerResource: vi.fn(), isLayerResourcePaged: () => false },
      getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), invalidate: vi.fn(),
    } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await result.current.prepareAskSetPaging();
    let queued: Promise<unknown> | undefined;
    await expect(result.current.runAsNewDocumentTab('Temporary', async token => {
      queued = result.current.prepareAskSetPaging().catch(error => error);
      useEditorStore.getState().setDocument(opened, { transitionToken: token });
    }, { retainBusyOnSuccess: true })).resolves.toBe(true);
    await expect(queued).resolves.toEqual(expect.objectContaining({ message: 'Photo paging waits for the document change.' }));
    expect(pageLayerResource).not.toHaveBeenCalled();
  });

  it('restores the source after a failed open while token-authorized cleanup disposes only the detached session', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Opened then failed');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const ports = lifecyclePorts(source);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.runAsNewDocumentTab('Opened then failed', async (token) => {
      useEditorStore.getState().setDocument(opened, { transitionToken: token });
      throw new Error('decoder failed after publication');
    })).resolves.toBe(false);

    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source']);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    expect(ports.showToast).toHaveBeenCalledWith(IO_COPY.openTab, 'error');
  });

  it('hands a batch-collected open failure to its collector instead of a document notice', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(source);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const failure = new Error('decoder failed');
    const onFailure = vi.fn();

    await expect(result.current.runAsNewDocumentTab('Damaged', async () => { throw failure; }, { onFailure })).resolves.toBe(false);

    expect(onFailure).toHaveBeenCalledExactlyOnceWith(failure);
    expect(ports.showToast).not.toHaveBeenCalled();
  });

  it('reports the exact permanent document owner during the tab transition', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source)));
    const observer = vi.fn();
    await expect(result.current.runAsNewDocumentTab('Opened', async token => {
      useEditorStore.getState().setDocument(opened, { transitionToken: token });
    }, { onPermanentPublication: observer })).resolves.toBe(true);
    const owner = observer.mock.calls[0]![0];
    expect(owner.document.deref()).toBe(opened);
    expect(owner.tabId).toBe(useDocumentTabsStore.getState().activeTabId);
    expect(owner.epoch).toBe(useEditorStore.getState().documentReplacementEpoch);
  });

  it('does not publish Recents or success feedback when an invalid post-loader estimate rolls back', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(opened, { dirty: false });
    const openedSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    const firstFillerBytes = MAX_DOCUMENT_TAB_SESSION_BYTES - estimateDocumentSessionBytes(sourceSession);
    const secondFillerBytes = MAX_DOCUMENT_TABS_SESSION_BYTES
      - estimateDocumentSessionBytes(sourceSession)
      - estimateDocumentSessionBytes(openedSession)
      - firstFillerBytes
      + 1;
    useDocumentTabsStore.getState().publish([
      sessionTab('source', sourceSession),
      { ...sessionTab('filler-a', sourceSession), id: 'filler-a', title: 'Filler A', memoryBytes: firstFillerBytes },
      { ...sessionTab('filler-b', sourceSession), id: 'filler-b', title: 'Filler B', memoryBytes: secondFillerBytes },
    ], 'source');
    const showToast = vi.fn();
    const recent = vi.fn();
    const success = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    await expect(result.current.runAsNewDocumentTab('Opened', async (token) => {
      useEditorStore.getState().setDocument(opened, { transitionToken: token });
      useEditorStore.setState({ history: { ...useEditorStore.getState().history, estimatedMemoryBytes: Number.NaN } });
    }, { afterPublished: () => { recent(); success(); } })).resolves.toBe(false);

    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source', 'filler-a', 'filler-b']);
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(IO_COPY.openTab, 'error');
    expect(recent).not.toHaveBeenCalled();
    expect(success).not.toHaveBeenCalled();
  });

  it('passes a no-resize guard to automated opens and returns the texture refusal with the source and History intact', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = { caps: { maxTextureSize: 8192 }, resources: { disposeAll: vi.fn() }, invalidate: vi.fn() } as never;
    vi.mocked(decodeToDocument).mockImplementationOnce(async (_file, _resources, _upload, options) => {
      if (options?.allowTextureLimitResize === false) throw new TextureLimitError('Image is above the 8192 px texture limit.');
      throw new Error('The no-resize guard was not supplied.');
    });
    const callback = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await expect(result.current.withTransientImageDocument(borrowedPhoto('large.jpg'), callback))
      .rejects.toThrow(TextureLimitError);
    expect(callback).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toEqual(session.history);
    expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
  });

  it('keeps the Hub open through a transient recipe photo and restores the exact source session', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Recipe photo');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useEditorStore.getState().setHubOpen(true);
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = {
      caps: { maxTextureSize: 8192 }, resources: { disposeAll: vi.fn() }, invalidate: vi.fn(),
    } as never;
    vi.mocked(decodeToDocument).mockResolvedValueOnce({ document: opened, warning: null });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const hubDepartures: boolean[] = [];
    const stop = useEditorStore.subscribe(state => { if (!state.hubOpen) hubDepartures.push(state.hubOpen); });
    try {
      const photo = borrowedPhoto('recipe.png');
      await expect(result.current.withTransientImageDocument(photo, async lease => {
        expect(lease.documentId).toBe(opened.id);
        expect(useEditorStore.getState().hubOpen).toBe(true);
        return 'finished';
      }, { isolateDocument: true, preserveHubOnOpen: true })).resolves.toBe('finished');

      expect(hubDepartures).toEqual([]);
      expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), session)).toBe(true);
      expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    } finally {
      stop();
    }
  });

  // An engine request on a set photo is read from this visit. Staying on the project page may change only what is on screen.
  it.each(['whole photo', 'marked area'] as const)('reads the same engine capture whether or not the project page stays in view (%s)', async kind => {
    const opened = createBlankDocument(24, 16, 'Set photo');
    const areaMask = Float32Array.from({ length: 24 * 16 }, (_, i) => i % 24 > 5 && i % 24 < 15 && i > 72 && i < 260 ? 1 : 0);
    useEditorStore.setState({ resourceBridge: { disposeLayer: vi.fn(), disposeLayers: vi.fn(), disposeDocument: vi.fn() } as unknown as LayerResourceBridge });
    const visit = async (preserveHubOnOpen: boolean) => {
      const source = createBlankDocument(8, 8, 'Source');
      useEditorStore.getState().setDocument(source, { dirty: false });
      useEditorStore.getState().setHubOpen(true);
      useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
      const pixelsOf = (width: number, height: number, x0 = 0, y0 = 0) => ({ width, height,
        data: Uint8Array.from({ length: width * height * 4 }, (_, i) => {
          const x = x0 + (i >> 2) % width, y = y0 + Math.floor((i >> 2) / width);
          return i % 4 === 3 ? 255 : (x * 7 + y * 13 + (i % 4) * 31) & 255;
        }) });
      const witness = Object.freeze({});
      const compositor = {
        caps: { maxTextureSize: 8192 }, resources: { disposeAll: vi.fn() }, invalidate: vi.fn(),
        readCompositePixelsSrgb: vi.fn((doc: { width: number; height: number }) => pixelsOf(doc.width, doc.height)),
        readCompositeRegionPixelsSrgb: vi.fn((_doc: unknown, r: { x: number; y: number; w: number; h: number }) => pixelsOf(r.w, r.h, r.x, r.y)),
        captureDocumentResourceWitness: () => witness, documentResourceWitnessMatches: () => true,
        captureLayerResourceWitness: () => witness, layerResourceWitnessMatches: () => true,
      };
      const ports = lifecyclePorts(source);
      ports.compositorRef.current = compositor as never;
      vi.mocked(decodeToDocument).mockResolvedValueOnce({ document: opened, warning: null });
      const { result, unmount } = renderHook(() => useDocumentLifecycle(ports));
      const canvas = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
      let left = false;
      const stop = useEditorStore.subscribe(state => { if (!state.hubOpen) left = true; });
      try {
        const captured = await result.current.withTransientImageDocument(borrowedPhoto('photo.png'),
          () => canvas.capture(new AbortController().signal, kind === 'whole photo'
            ? { selection: 'ignore', areaEdit: false } : { selection: 'ignore', areaEdit: true, areaMask }),
          preserveHubOnOpen ? { preserveHubOnOpen: true } : {});
        expect(useEditorStore.getState().hubOpen).toBe(true);
        return { left, captured };
      } finally { stop(); unmount(); }
    };
    const before = await visit(false);
    const behind = await visit(true);
    expect([before.left, behind.left]).toEqual([true, false]);
    expect(before.captured?.asset).toMatchObject({ name: 'Set photo', role: 'source' });
    expect(before.captured!.asset.rgbaBase64.length).toBeGreaterThan(100);
    expect(Boolean(before.captured!.areaEdit)).toBe(kind === 'marked area');
    // Every field: pixels, size, name, area and mask, binding.
    expect(behind.captured).toEqual(before.captured);
    useEditorStore.setState({ resourceBridge: null });
  });

  it('behind the project page, each of two visits reads its own photo, and one that cannot be opened is never read', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const first = createBlankDocument(24, 16, 'First');
    const second = createBlankDocument(16, 24, 'Second');
    useEditorStore.setState({ resourceBridge: { disposeLayer: vi.fn(), disposeLayers: vi.fn(), disposeDocument: vi.fn() } as unknown as LayerResourceBridge });
    useEditorStore.getState().setDocument(source, { dirty: false });
    useEditorStore.getState().setHubOpen(true);
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
    const witness = Object.freeze({});
    const shade: Record<string, number> = { [source.id]: 1, [first.id]: 90, [second.id]: 180 };
    const read: string[] = [];
    const compositor = {
      caps: { maxTextureSize: 8192 }, resources: { disposeAll: vi.fn() }, invalidate: vi.fn(), isContextLost: () => false,
      readCompositePixelsSrgb: vi.fn((doc: { id: string; width: number; height: number }) => {
        read.push(doc.id);
        return { width: doc.width, height: doc.height, data: new Uint8Array(doc.width * doc.height * 4).fill(shade[doc.id] ?? 0) };
      }),
      captureDocumentResourceWitness: () => witness, documentResourceWitnessMatches: () => true,
      captureLayerResourceWitness: () => witness, layerResourceWitnessMatches: () => true,
    };
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = compositor as never;
    const { result, unmount } = renderHook(() => useDocumentLifecycle(ports));
    const canvas = createGeneralImageCanvasPort({ compositor: () => compositor as never, generation: () => 1 });
    const visit = (name: string) => result.current.withTransientImageDocument(borrowedPhoto(name), async lease => ({
      leased: lease.documentId,
      captured: await canvas.capture(new AbortController().signal, { selection: 'ignore', areaEdit: false }),
    }), { preserveHubOnOpen: true });
    try {
      for (const photo of [first, second]) {
        vi.mocked(decodeToDocument).mockResolvedValueOnce({ document: photo, warning: null });
        const { leased, captured } = await visit(`${photo.name}.png`);
        expect(leased).toBe(photo.id);
        expect(captured?.binding.documentId).toBe(photo.id);
        expect(captured?.asset).toMatchObject({ name: photo.name, width: photo.width, height: photo.height });
        expect(atob(captured!.asset.rgbaBase64).charCodeAt(0)).toBe(shade[photo.id]);
        expect(useEditorStore.getState().hubOpen).toBe(true);
      }
      expect(new Set(read)).toEqual(new Set([first.id, second.id]));
      const reads = read.length;
      vi.mocked(decodeToDocument).mockRejectedValueOnce(new Error('gone'));
      await expect(visit('gone.png')).rejects.toThrow();
      expect(read).toHaveLength(reads);
      // Nothing of the visits is left: no tab the person never opened, no Recent, and their own photo is untouched.
      expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['source']);
      expect(ports.captureRecentAssetRef.current).not.toHaveBeenCalled();
      expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), session)).toBe(true);
      expect(useEditorStore.getState().hubOpen).toBe(true);
    } finally { unmount(); useEditorStore.setState({ resourceBridge: null }); }
  });

  it.each([false, true])('flushes the image-loader Recent token and warning after publication (reduced size: %s)', async (resized) => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const warning = resized ? imageResizeWarning('opened', 16, 16, 8, 8) : 'Color profile preserved.';
    const decoded = { document: opened, warning, ...(resized ? { resized: true as const } : {}) };
    vi.mocked(decodeToDocument).mockResolvedValueOnce(decoded);
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast);
    ports.compositorRef.current = {
      caps: { maxTextureSize: 4096 },
      resources: { disposeAll: vi.fn() },
    } as never;
    const capture = vi.fn(() => {
      const activeTab = useDocumentTabsStore.getState().tabs.find((tab) => tab.id === useDocumentTabsStore.getState().activeTabId);
      expect(activeTab?.kind).toBe('document');
      expect(activeTab?.session?.document).toBe(opened);
    });
    ports.captureRecentAssetRef.current = capture;
    const rememberRecentFile = vi.spyOn(useEditorStore.getState(), 'rememberRecentFile');
    useAgentWorkspaceStore.setState({ open: false, showAskOnPhotoOpen: true, pendingPhotoId: null });
    const announced: (string | null)[] = [];
    const observe = useEditorStore.subscribe(state => {
      if (state.document === opened) announced.push(useAgentWorkspaceStore.getState().pendingPhotoId);
    });
    const token = Object.freeze({});
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.openImageInDocumentTab(
      new File(['image'], 'opened.png', { type: 'image/png' }),
      'open',
      { recentCaptureToken: token },
    )).resolves.toBe(true);

    expect(useDocumentTabsStore.getState().activeTabId).not.toBe('source');
    observe();
    expect(announced.length).toBeGreaterThan(0);
    expect(announced.every(id => id === opened.id)).toBe(true);
    useAgentWorkspaceStore.setState({ pendingPhotoId: null, showAskOnPhotoOpen: false });
    expect(rememberRecentFile).toHaveBeenCalledWith('opened.png', 'image');
    expect(capture).toHaveBeenCalledWith('opened.png', 'image', token);
    expect(showToast).toHaveBeenCalledWith(warning, 'info', undefined, undefined, resized
      ? { subject: { kind: 'document', documentId: opened.id }, ending: { kind: 'dismissed' } }
      : operationNotificationPolicy(opened.id, 'info'));
    rememberRecentFile.mockRestore();
  });

  it('refuses a RAW the decoder does not read before a decoder can open its thumbnail as the photo', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast);
    ports.compositorRef.current = { caps: { maxTextureSize: 4096 }, resources: { disposeAll: vi.fn() }, invalidate: vi.fn() } as never;
    vi.mocked(decodeToDocument).mockClear();
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const bytes = new Uint8Array([0x49, 0x49, 42, 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const raw = new File([bytes], 'shot.cr2', { type: 'image/tiff' });
    // jsdom's Blob has no arrayBuffer().
    raw.slice = (start, end) => ({ arrayBuffer: () => Promise.resolve(bytes.slice(start, end).buffer) }) as Blob;

    await expect(result.current.openImage(raw, 'open', { confirmDiscard: false })).rejects.toThrow('“shot.cr2” is a camera RAW');
    expect(decodeToDocument).not.toHaveBeenCalled();
  });

  it('discards actual image-loader Recents and warnings when post-loader tab capture is invalid', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(opened, { dirty: false });
    const openedSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    const firstFillerBytes = MAX_DOCUMENT_TAB_SESSION_BYTES - estimateDocumentSessionBytes(sourceSession);
    const secondFillerBytes = MAX_DOCUMENT_TABS_SESSION_BYTES
      - estimateDocumentSessionBytes(sourceSession)
      - estimateDocumentSessionBytes(openedSession)
      - firstFillerBytes
      + 1;
    useDocumentTabsStore.getState().publish([
      sessionTab('source', sourceSession),
      {
        ...sessionTab('filler-a', sourceSession),
        id: 'filler-a',
        title: 'Filler A',
        memoryBytes: firstFillerBytes,
      },
      {
        ...sessionTab('filler-b', sourceSession),
        id: 'filler-b',
        title: 'Filler B',
        memoryBytes: secondFillerBytes,
      },
    ], 'source');
    vi.mocked(decodeToDocument).mockResolvedValueOnce({ document: opened, warning: 'Color profile preserved.' } as never);
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast);
    ports.compositorRef.current = {
      caps: { maxTextureSize: 4096 },
      resources: { disposeAll: vi.fn(), disposeLayerResource: vi.fn() },
      invalidate: vi.fn(),
    } as never;
    const capture = vi.fn();
    ports.captureRecentAssetRef.current = capture;
    const rememberRecentFile = vi.spyOn(useEditorStore.getState(), 'rememberRecentFile');
    const observe = useEditorStore.subscribe(state => {
      if (state.document === opened && !Number.isNaN(state.history.estimatedMemoryBytes)) {
        useEditorStore.setState({ history: { ...state.history, estimatedMemoryBytes: Number.NaN } });
      }
    });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.openImageInDocumentTab(
      new File(['image'], 'opened.png', { type: 'image/png' }),
      'open',
      { recentCaptureToken: Object.freeze({}) },
    )).resolves.toBe(false);

    observe();
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source', 'filler-a', 'filler-b']);
    expect(rememberRecentFile).not.toHaveBeenCalled();
    expect(capture).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(IO_COPY.openNamed('opened.png'), 'error', undefined, undefined, OPEN_BATCH_NOTICE_POLICY);
    rememberRecentFile.mockRestore();
  });

  it('keeps a committed Place command when a Recents observer throws', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(source);
    const layer = createRasterLayer({ name: 'Placed', width: 4, height: 4 });
    ports.compositorRef.current = {
      caps: { maxTextureSize: 4096 },
      resources: {},
      disposeLayerResource: vi.fn(),
    } as never;
    const file = new File(['placed'], 'placed.png', { type: 'image/png' });
    vi.mocked(probePlacedImageSourceSize).mockResolvedValueOnce({
      file,
      width: 4,
      height: 4,
      source: { width: 4, height: 4 },
    } as never);
    vi.mocked(decodeToLayer).mockResolvedValueOnce({ layer, warning: null } as never);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const unsubscribe = useEditorStore.subscribe((state, previous) => {
      if (state.recentFiles !== previous.recentFiles) throw new Error('Recents observer failed');
    });

    try {
      await expect(result.current.openImageInDocumentTab(file, 'place')).resolves.toBe(true);
    } finally {
      unsubscribe();
    }

    const placed = useEditorStore.getState().document!;
    expect(placed.id).toBe(source.id);
    expect(placed.revision).toBeGreaterThan(source.revision);
    expect(placed.layers.some((candidate) => candidate.id === layer.id)).toBe(true);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Place image');
    expect(ports.captureRecentAssetRef.current).toHaveBeenCalledWith('placed.png', 'image', undefined);
    expect(ports.showToast).not.toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it.each([
    { name: 'fits a photo larger than the canvas inside it, keeping every source pixel', w: 4000, h: 2000,
      size: { w: 1000, h: 500 }, offset: { x: 0, y: 250 } },
    { name: 'fits a photo taller than the canvas inside it', w: 600, h: 3000,
      size: { w: 200, h: 1000 }, offset: { x: 400, y: 0 } },
    { name: 'keeps a photo that already fits at 1:1, centred', w: 400, h: 200,
      size: { w: 400, h: 200 }, offset: { x: 300, y: 400 } },
  ])('$name', async ({ w, h, size, offset }) => {
    const source = createBlankDocument(1000, 1000, 'Canvas');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(source);
    const layer = createRasterLayer({ name: 'Placed', width: w, height: h });
    ports.compositorRef.current = { caps: { maxTextureSize: 8192 }, resources: {}, disposeLayerResource: vi.fn() } as never;
    const file = new File(['placed'], 'placed.png', { type: 'image/png' });
    vi.mocked(probePlacedImageSourceSize).mockResolvedValueOnce({ file, width: w, height: h, source: { width: w, height: h } } as never);
    vi.mocked(decodeToLayer).mockResolvedValueOnce({ layer, warning: null } as never);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.openImageInDocumentTab(file, 'place')).resolves.toBe(true);

    const placed = useEditorStore.getState().document!.layers.find((candidate) => candidate.id === layer.id)!;
    expect(placed.sourceSize).toEqual({ w, h });
    expect(placed.size).toEqual(size);
    expect(placed.offset).toEqual(offset);
  });

  it.each([
    { name: 'is refused for its size', side: 100_000, decoded: false },
    { name: 'cannot be decoded', side: 4, decoded: false },
    { name: 'is placed', side: 4, decoded: true },
  ])('lets go of the pixels its size check kept when an image $name', async ({ side, decoded }) => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = { caps: { maxTextureSize: 8192 }, resources: {}, disposeLayerResource: vi.fn() } as never;
    const file = new File(['placed'], 'placed.heic', { type: 'image/heic' });
    const release = vi.fn();
    vi.mocked(probePlacedImageSourceSize).mockResolvedValueOnce({
      file, width: side, height: side, source: { width: side, height: side }, kept: { take: () => null, release },
    });
    vi.mocked(decodeToLayer).mockClear();
    if (side === 4) {
      if (decoded) vi.mocked(decodeToLayer).mockResolvedValueOnce({ layer: createRasterLayer({ name: 'Placed', width: 4, height: 4 }), warning: null });
      else vi.mocked(decodeToLayer).mockRejectedValueOnce(new Error('damaged'));
    }
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const work = result.current.openImageInDocumentTab(file, 'place');
    if (decoded) await expect(work).resolves.toBe(true);
    else await expect(work).rejects.toThrow();

    expect(decodeToLayer).toHaveBeenCalledTimes(side === 4 ? 1 : 0);
    expect(release).toHaveBeenCalledOnce();
  });

  it('places a pasted image without adding it to Open Recent', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(source);
    const layer = createRasterLayer({ name: 'Pasted image', width: 4, height: 4 });
    ports.compositorRef.current = {
      caps: { maxTextureSize: 4096 },
      resources: {},
      disposeLayerResource: vi.fn(),
    } as never;
    const file = new File(['pasted'], 'Pasted image.png', { type: 'image/png' });
    vi.mocked(probePlacedImageSourceSize).mockResolvedValueOnce({
      file, width: 4, height: 4, source: { width: 4, height: 4 },
    } as never);
    vi.mocked(decodeToLayer).mockResolvedValueOnce({ layer, warning: null } as never);
    const rememberRecentFile = vi.spyOn(useEditorStore.getState(), 'rememberRecentFile');
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.openImageInDocumentTab(file, 'place', { recordRecent: false })).resolves.toBe(true);

    expect(useEditorStore.getState().document!.layers.some((candidate) => candidate.id === layer.id)).toBe(true);
    expect(rememberRecentFile).not.toHaveBeenCalled();
    expect(ports.captureRecentAssetRef.current).not.toHaveBeenCalled();
    rememberRecentFile.mockRestore();
  });

  it('reports one Place refusal when no compositor can publish a mutation', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.openImageInDocumentTab(
      new File(['placed'], 'placed.png', { type: 'image/png' }),
      'place',
    )).resolves.toBe(false);

    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(ports.captureRecentAssetRef.current).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith(PLACE_IMAGE_UNAVAILABLE_MESSAGE, 'error');
  });

  it('retires an old writable backing handle before replacing its tab document', () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const ports = lifecyclePorts(source);
    ports.documentFileHandlesRef.current.set('source', { kind: 'file', name: 'source.gimpshop' } as FileSystemFileHandle);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    result.current.setLoadedDocument(createBlankDocument(8, 8, 'Replacement'), { dirty: false, savedProjectName: null });

    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
  });

  it('keeps the active authority while an inactive tab disposal partially fails', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Inactive');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => {
      throw new Error('partial inactive cleanup');
    });
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    await result.current.closeDocumentTab('target');

    expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source']);
    expect(useEditorStore.getState().document).toBe(source);
    expect(dispose).toHaveBeenCalledWith(targetSession);
    expect(showToast).toHaveBeenCalledWith(IO_COPY.closedCleanup, 'error');
  });

  it.each([['target', 'source'], ['source', 'target']] as const)(
    'clears only the recovery copy of the closed tab (%s) when freeing its memory fails', async (closing, kept) => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Target'), { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => { throw new Error('partial cleanup'); });
    const cleanup = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint').mockResolvedValue({ outcome: 'cleared', witness: null });
    cleanup.mockClear();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source)));

    await result.current.closeDocumentTab(closing);

    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual([kept]);
    expect(cleanup.mock.calls.map(([tabId]) => tabId)).toEqual([closing]);
  });

  it.each([['target', 'source'], ['source', 'target']] as const)(
    'releases renderer memory held for the closed document (%s) after its session, and only for it', async (closing, kept) => {
    const documents = { source: createBlankDocument(8, 8, 'Source'), target: createBlankDocument(8, 8, 'Target') };
    useEditorStore.getState().setDocument(documents.target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(documents.source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const order: string[] = [];
    vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => { order.push('session'); });
    vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint').mockResolvedValue({ outcome: 'cleared', witness: null });
    const releaseDocumentPagingResources = vi.fn(() => { order.push('renderer'); });
    const ports = lifecyclePorts(documents.source);
    ports.compositorRef.current = { invalidate: vi.fn(), releaseDocumentPagingResources, resources: {
      documentResourceIds: (id: string) => id === documents[closing].id ? ['history-backup'] : ['other-tab-backup'],
    } } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.closeDocumentTab(closing);

    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual([kept]);
    expect(order).toEqual(['session', 'renderer']);
    expect(releaseDocumentPagingResources).toHaveBeenCalledWith(
      documents[closing].id, ['history-backup', documents[closing].layers[0]!.id], false);
  });

  it('publishes the empty hub target before a last-tab disposal failure', async () => {
    const source = createBlankDocument(8, 8, 'Last');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => {
      throw new Error('partial last cleanup');
    });
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    await result.current.closeDocumentTab('source');

    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    expect(useDocumentTabsStore.getState().tabs[0]?.kind).toBe('empty');
    expect(useDocumentTabsStore.getState().activeTabId).toBe(useDocumentTabsStore.getState().tabs[0]?.id);
    expect(useEditorStore.getState().document).toBeNull();
    expect(dispose).toHaveBeenCalledWith(sourceSession);
    expect(showToast).toHaveBeenCalledWith(IO_COPY.closedCleanup, 'error');
  });

  it('keeps the restored target authoritative when active-tab disposal partially fails', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession').mockImplementation(() => {
      throw new Error('partial active cleanup');
    });
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    await result.current.closeDocumentTab('source');

    expect(useDocumentTabsStore.getState().activeTabId).toBe('target');
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['target']);
    expect(useEditorStore.getState().document).toBe(target);
    expect(dispose).toHaveBeenCalledWith(sourceSession);
    expect(showToast).toHaveBeenCalledWith(IO_COPY.closedCleanup, 'error');
  });

  it.each([true, false])('makes room for the next photo with the one being closed, or keeps that one whole (room without it: %s)', async (roomWithoutIt) => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint').mockResolvedValue({ outcome: 'cleared', witness: null });
    const closing = source.layers[0]!.id;
    const next = target.layers[0]!.id;
    const stored = new Set([next]);
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = { invalidate: vi.fn(), resources: {
      pageLayerResource: vi.fn(async (id: string) => { stored.add(id); return true; }),
      hydrateLayerResource: vi.fn(async (id: string) => {
        if (id === next && !(roomWithoutIt && stored.has(closing))) throw new TextureRefusedError('The graphics card has room for one photo.');
        stored.delete(id);
      }),
      isLayerResourcePaged: (id: string) => stored.has(id),
    } } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.closeDocumentTab('source');

    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(roomWithoutIt ? ['target'] : ['source', 'target']);
    expect(useEditorStore.getState().document?.id).toBe(roomWithoutIt ? target.id : source.id);
    expect(stored.has(roomWithoutIt ? next : closing)).toBe(false);
    expect(ports.showToast).toHaveBeenCalledTimes(roomWithoutIt ? 0 : 1);
  });

  it('writes the photo being left away after all when the graphics card has no room for both', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(source, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession()), sessionTab('target', targetSession)], 'source');
    const leaving = source.layers[0]!.id;
    const next = target.layers[0]!.id;
    const stored = new Set([next]);
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = { invalidate: vi.fn(), getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), resources: {
      documentResourceIds: () => undefined, rememberDocumentResourceIds: vi.fn(), residentLayerResourceIds: () => [],
      pageLayerResource: vi.fn(async (id: string) => { stored.add(id); return true; }),
      hydrateLayerResource: vi.fn(async (id: string) => {
        if (id === next && !stored.has(leaving)) throw new TextureRefusedError('The graphics card has room for one photo.');
        stored.delete(id);
      }),
      isLayerResourcePaged: (id: string) => stored.has(id),
    } } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.switchDocumentTab('target');

    expect(useEditorStore.getState().document?.id).toBe(target.id);
    expect([stored.has(leaving), stored.has(next)]).toEqual([true, false]);
    expect(ports.showToast).not.toHaveBeenCalled();
  });

  it.each([true, false])('a refusal also writes away the photos left earlier (the one being left stayed loaded: %s)', async (stayedLoaded) => {
    const [earlier, source, target] = ['Earlier', 'Source', 'Target'].map((name) => createBlankDocument(8, 8, name)) as [ReturnType<typeof createBlankDocument>, ReturnType<typeof createBlankDocument>, ReturnType<typeof createBlankDocument>];
    const sessionOf = (document: ReturnType<typeof createBlankDocument>, dirty: boolean) => {
      useEditorStore.getState().setDocument(document, { dirty });
      return useEditorStore.getState().captureDocumentSession();
    };
    const [earlierSession, targetSession, sourceSession] = [sessionOf(earlier, true), sessionOf(target, false), sessionOf(source, true)];
    if (!stayedLoaded) vi.spyOn(documentPaging, 'photosLeftLoaded').mockReturnValue(new Set());
    useDocumentTabsStore.getState().publish([sessionTab('earlier', earlierSession), sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const [before, leaving, next] = [earlier, source, target].map((document) => document.layers[0]!.id) as [string, string, string];
    const stored = new Set([next]);
    const ports = lifecyclePorts(source);
    ports.compositorRef.current = { invalidate: vi.fn(), getSourceRevision: () => 0, invalidateLayerCache: vi.fn(), resources: {
      documentResourceIds: () => undefined, rememberDocumentResourceIds: vi.fn(), residentLayerResourceIds: () => [],
      pageLayerResource: vi.fn(async (id: string) => { stored.add(id); return true; }),
      hydrateLayerResource: vi.fn(async (id: string) => {
        if (id === next && !(stored.has(leaving) && stored.has(before))) throw new TextureRefusedError('The graphics card has room for one photo.');
        stored.delete(id);
      }),
      isLayerResourcePaged: (id: string) => stored.has(id),
    } } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await result.current.switchDocumentTab('target');

    expect(useEditorStore.getState().document?.id).toBe(target.id);
    expect([before, leaving, next].map((id) => stored.has(id))).toEqual([true, true, false]);
    expect(ports.showToast).not.toHaveBeenCalled();
  });

  it.each(['close', 'open'] as const)('a refusal during %s writes away the photos left earlier and loads the photo after all', async (way) => {
    const photos = ['Earlier', 'Source', 'Target'].map((name) => createBlankDocument(8, 8, name));
    const tabs = photos.map((photo, index) => {
      useEditorStore.getState().setDocument(photo, { dirty: index === 0 });
      return sessionTab(photo.name.toLowerCase(), useEditorStore.getState().captureDocumentSession());
    });
    useEditorStore.getState().restoreDocumentSession(tabs[1]!.session!);
    useDocumentTabsStore.getState().publish(tabs, 'source');
    vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint').mockResolvedValue({ outcome: 'cleared', witness: null });
    const [before, leaving, next] = photos.map((photo) => photo.layers[0]!.id) as [string, string, string];
    const stored = new Set([next]);
    const refuseUnlessAlone = () => {
      if (!stored.has(before) || !stored.has(leaving)) throw new TextureRefusedError('The graphics card has room for one photo.');
    };
    const ports = lifecyclePorts(photos[1]!);
    ports.compositorRef.current = { caps: { maxTextureSize: 4096 }, invalidate: vi.fn(), clearLayer: vi.fn(), resources: {
      createLayerTexture: vi.fn(refuseUnlessAlone), dispose: vi.fn(),
      pageLayerResource: vi.fn(async (id: string) => { stored.add(id); return true; }),
      hydrateLayerResource: vi.fn(async (id: string) => { if (id === next) refuseUnlessAlone(); stored.delete(id); }),
      isLayerResourcePaged: (id: string) => stored.has(id),
    } } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    if (way === 'close') await result.current.closeDocumentTab('source');
    else await result.current.createNewDocumentInTab({ width: 8, height: 8, dpi: 72, fill: 'white', name: 'New' });

    expect(useEditorStore.getState().document?.name).toBe(way === 'close' ? 'Target' : 'New');
    expect(stored.has(before)).toBe(true);
    expect(ports.showToast).not.toHaveBeenCalled();
  });

  it.each(['red', 'green', 'blue'] as const)('retains a %s-only paint target across tab switches', async (channel) => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const showToast = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source, showToast)));

    useEditorStore.getState().selectChannelRow(channel);
    useEditorStore.getState().showAllChannelsVisible();
    const sourceTarget = useEditorStore.getState().channelTarget;
    const sourceMask = [Number(channel === 'red'), Number(channel === 'green'), Number(channel === 'blue'), 0];
    expect(channelWriteMask(sourceTarget)).toEqual(sourceMask);

    await result.current.switchDocumentTab('target');
    expect(useEditorStore.getState().document).toBe(target);
    expect(useEditorStore.getState().channelTarget).toBe(ALL_CHANNELS_TARGETED);
    useEditorStore.getState().selectChannelRow(channel === 'red' ? 'blue' : 'red');
    const targetTarget = useEditorStore.getState().channelTarget;

    await result.current.switchDocumentTab('source');
    expect(useEditorStore.getState().document).toBe(source);
    expect(useEditorStore.getState().history).toBe(sourceSession.history);
    expect(useEditorStore.getState().channelView).toBe(ALL_CHANNELS_VISIBLE);
    expect(channelWriteMask(useEditorStore.getState().channelTarget)).toEqual(sourceMask);
    useEditorStore.getState().selectChannelRow('composite');

    await result.current.switchDocumentTab('target');
    expect(useEditorStore.getState().channelTarget).toBe(targetTarget);
    expect(useEditorStore.getState().channelView).toBe(ALL_CHANNELS_VISIBLE);

    await result.current.switchDocumentTab('source');
    expect(useEditorStore.getState().channelTarget).toBe(ALL_CHANNELS_TARGETED);
    expect(useEditorStore.getState().history).toBe(sourceSession.history);
    expect(showToast, 'the chosen tab is its own confirmation').not.toHaveBeenCalled();
  });

  it('restores the inactive tab’s on-disk save destination when switching back', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(target, {
      dirty: false,
      savedProjectName: 'target.gimpshop',
      savedProjectDestination: 'on-disk',
    });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source)));

    await result.current.switchDocumentTab('target');

    expect(useEditorStore.getState()).toMatchObject({
      document: target,
      savedProjectName: 'target.gimpshop',
      savedProjectDestination: 'on-disk',
    });
  });

  it('asks the canvas for one more present when a tab change ends, so its preview picture is removed', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(target, { dirty: false });
    const targetSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('target', targetSession)], 'source');
    // The canvas presents the arriving photo while the change still holds its fence, and that present clears the
    // flag, so only a request made after the fence is released counts.
    const ports: DocumentLifecyclePorts = lifecyclePorts(source, vi.fn());
    const askedAfterChange: boolean[] = [];
    Object.defineProperty(ports.dirtyRef, 'current', {
      get: () => askedAfterChange.length > 0,
      set: (dirty: boolean) => {
        if (dirty && !ports.tabTransitionRef.current && useEditorStore.getState().document === target) askedAfterChange.push(true);
      },
    });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await result.current.switchDocumentTab('target');
    expect(ports.tabTransitionRef.current).toBe(false);
    expect(askedAfterChange).toEqual([true]);
  });

  // 2026-12-28: the change went on without a renderer, showed an empty photo, and the display could then not come back to it.
  it.each(['during the change', 'before it'] as const)('stays on the open photo when the graphics card is lost %s', async (lost) => {
    const [target, source] = ['Target', 'Source'].map((name) => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, name), { dirty: false });
      return sessionTab(name, useEditorStore.getState().captureDocumentSession());
    });
    useDocumentTabsStore.getState().publish([source!, target!], 'Source');
    const photo = useEditorStore.getState().document!;
    const showToast = vi.fn();
    const ports: DocumentLifecyclePorts = { ...lifecyclePorts(photo, showToast), displayAwayRef: { current: lost === 'before it' } };
    if (lost === 'during the change') {
      // While the photo asked for loads: the one that is left stays loaded, so nothing of it is written during the change.
      const hydrateLayerResource = vi.fn(async () => { ports.compositorRef.current = null; });
      ports.compositorRef.current = { invalidate: vi.fn(), resources: { hydrateLayerResource, isLayerResourcePaged: () => true } } as never;
    }
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const refusals: unknown[] = [];
    // The tab strip offers to try again after a refusal. Before the change that can never work, so a person is only told.
    await result.current.switchDocumentTab('Target', lost === 'before it' ? (seen) => {
      if (seen.phase === 'settled' && seen.outcome.disposition === 'refused') refusals.push(seen.outcome);
    } : undefined);

    expect(useDocumentTabsStore.getState()).toMatchObject({ activeTabId: 'Source', busy: false });
    expect(useEditorStore.getState().document).toBe(photo);
    expect(refusals).toEqual([]);
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  // 2026-12-24: presses during a change of photo were lost, and the panels went on telling of (and Undo waited on) the old photo.
  it.each([
    { asks: 'third', opens: 'third', seen: ['source', 'third'] },
    { asks: 'source', opens: 'source', seen: ['source'] },
  ])('opens only the photo a person asked for last: $asks', async ({ asks, opens, seen }) => {
    const sessions = ['second', 'third', 'source'].map((name) => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, name), { dirty: false });
      return sessionTab(name, useEditorStore.getState().captureDocumentSession());
    });
    const source = useEditorStore.getState().document!;
    const tabs = useDocumentTabsStore.getState();
    tabs.publish(sessions, 'source');
    const { result } = renderHook(() => useDocumentLifecycle(lifecyclePorts(source)));
    const shown = ['source'];
    const stop = useEditorStore.subscribe(({ document }) => { if (document && document.name !== shown.at(-1)) shown.push(document.name); });

    expect(tabs.askForTab('second')).toBe(false);
    const change = result.current.switchDocumentTab('second');
    expect(tabs.askForTab(asks)).toBe(true);
    await change;
    stop();

    expect(shown).toEqual(seen);
    expect(useDocumentTabsStore.getState()).toMatchObject({ activeTabId: opens, arrivingTabId: null, askedTabId: null, busy: false });
    // A change that other work began goes where that work sent it.
    const other = result.current.switchDocumentTab('second');
    expect(tabs.askForTab(asks)).toBe(false);
    await other;
    expect(useDocumentTabsStore.getState().activeTabId).toBe('second');
  });

  // 2026-12-24: a close pressed during a change of photo did nothing; the question must be about the photo pressed, once.
  it('closes the photo pressed during a change once the change is over, and asks about that photo', async () => {
    const sessions = ['second', 'source'].map((name) => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, name), { dirty: true });
      return { ...sessionTab(name, useEditorStore.getState().captureDocumentSession()), dirty: true };
    });
    useDocumentTabsStore.getState().publish(sessions, 'source');
    const asked: string[] = [];
    const ports = lifecyclePorts(useEditorStore.getState().document!, vi.fn(), (request) => { if (request) { asked.push(request.title); request.resolve('discard'); } });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const change = result.current.switchDocumentTab('second');
    const closing = closePhotoWhenFree('source', () => result.current);
    void closePhotoWhenFree('source', () => result.current);
    expect(asked).toEqual([]);
    await Promise.all([change, closing]);

    expect(asked).toEqual(['source']);
    expect(useDocumentTabsStore.getState()).toMatchObject({ activeTabId: 'second', busy: false, tabs: [{ id: 'second' }] });
  });

  // 2026-12-24: a picture pasted with Cmd+V opened as if it were saved, so closing its tab threw the only copy away.
  it.each([
    { kind: 'a pasted picture', name: `${PASTED_IMAGE_NAME}.png`, options: { recordRecent: false }, asks: true },
    { kind: 'an opened file nobody edited', name: 'opened.png', options: {}, asks: false },
  ])('asks before closing $kind: $asks', async ({ name, options, asks }) => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    vi.mocked(decodeToDocument).mockResolvedValueOnce({ document: createBlankDocument(8, 8, 'Picture'), warning: null } as never);
    const asked = vi.fn();
    const ports = lifecyclePorts(source, vi.fn(), (request) => { if (request) { asked(); request.resolve('cancel'); } });
    ports.compositorRef.current = { caps: { maxTextureSize: 4096 }, resources: { disposeAll: vi.fn() } } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    await result.current.openImageInDocumentTab(new File(['image'], name, { type: 'image/png' }), 'open', options);
    const opened = useDocumentTabsStore.getState().activeTabId!;
    expect(opened).not.toBe('source');

    await result.current.closeDocumentTab(opened);

    expect(asked).toHaveBeenCalledTimes(asks ? 1 : 0);
    expect(useDocumentTabsStore.getState().tabs.some((tab) => tab.id === opened)).toBe(asks);
  });

  it.each([true, false])('captures an active no-handle edit newer than the tab projection, initially dirty=%s', async (dirty) => {
    const document = createBlankDocument(8, 8, 'Original');
    useEditorStore.getState().setDocument(document, { dirty });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(document, vi.fn(), (request) => { captured.current = request; });
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    useEditorStore.getState().setLayerName(document.activeLayerId!, 'Edited just before close');
    const closing = result.current.closeDocumentTab('source');
    expect(captured.current).not.toBeNull();
    expect(captured.current!.canSaveCopy).toBe(true);
    expect(captured.current!.canSave).toBe(false);
    captured.current!.resolve('cancel');
    await closing;
    expect(useEditorStore.getState().document!.layers[0]!.name).toBe('Edited just before close');
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
  });

  it('prompts to save the linked project when closing the tab, but opens the Hub directly when leaving with the tab mounted', async () => {
    const document = createBlankDocument(8, 8, 'Linked photo');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useEditorStore.setState({ hubOpen: false });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    rememberProjectDocumentLink(document.id, { projectId: 'catalogue', refId: 'photo' });
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const saveLinkedProject = vi.fn().mockResolvedValue(false);
    const originalProjects = useLibraryStore.getState().projects;
    vi.stubGlobal('indexedDB', new IDBFactory());
    const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
      documents: [{ id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: 'tile' } }] };
    await saveLibraryProject(project);
    useLibraryStore.setState({ projects: [project] });
    try {
      const ports = { ...lifecyclePorts(document, vi.fn(), request => { captured.current = request; }), saveLinkedProject };
      const { result } = renderHook(() => useDocumentLifecycle(ports));

      // Returning to the Project Hub keeps the dirty tab mounted in memory without a close modal.
      await result.current.leaveEditorForProjectHub();
      expect(captured.current).toBeNull();
      expect(saveLinkedProject).not.toHaveBeenCalled();
      expect(useEditorStore.getState().hubOpen).toBe(true);
      expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);

      // Closing the tab itself still prompts to save the linked project.
      useEditorStore.setState({ hubOpen: false });
      const pending = result.current.closeDocumentTab('source');
      await waitFor(() => expect(captured.current).toMatchObject({ saveToProject: 'Catalogue' }));
      captured.current!.resolve('save-to-project');
      await pending;
      expect(captured.current).toBeNull();
      expect(saveLinkedProject).toHaveBeenCalledExactlyOnceWith(document, expect.objectContaining({ refId: 'photo' }));
      expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
      expect(useEditorStore.getState().hubOpen).toBe(false);
    } finally {
      forgetProjectDocumentLink(document.id);
      useLibraryStore.setState({ projects: originalProjects });
      vi.unstubAllGlobals();
    }
  });

  it.each([
    { removal: 'photo', storagePressure: false },
    { removal: 'project', storagePressure: true },
  ])('offers a file copy on close after removal of the $removal', async ({ removal, storagePressure }) => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const originalProjects = useLibraryStore.getState().projects;
    const document = createBlankDocument(8, 8, 'Linked photo');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
      documents: [{ id: 'photo', title: 'Photo', width: 8, height: 8, layerCount: 1, addedAt: 1, thumbnail: null,
        source: { kind: 'snapshot', tileDocumentId: 'tile' } }] };
    try {
      useLibraryStore.setState({ projects: [project] });
      rememberProjectDocumentLink(document.id, { projectId: project.id, refId: 'photo', projectCreatedAt: project.createdAt });
      await saveLibraryProject(removal === 'photo' ? { ...project, documents: [] } : { ...project, deletedAt: 2 });
      const captured: { current: CloseDocumentRequest | null } = { current: null };
      const saveLinkedProject = vi.fn();
      const ports = { ...lifecyclePorts(document, vi.fn(), request => { captured.current = request; }), saveLinkedProject };
      const { result } = renderHook(() => useDocumentLifecycle(ports));
      const pending = result.current.closeDocumentTab('source', undefined, storagePressure);
      await waitFor(() => expect(captured.current).toMatchObject({ canSaveCopy: true, canSave: false, storagePressure,
        copyRequired: true, feedback: PROJECT_LINKED_COPY.photoRemoved('Catalogue') }));
      expect(captured.current?.saveToProject).toBeUndefined();
      expect(getProjectDocumentLink(document.id)).toBeUndefined();
      captured.current!.resolve('cancel');
      await pending;
      expect(saveLinkedProject).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(document);
    } finally {
      clearProjectDocumentLinks();
      useLibraryStore.setState({ projects: originalProjects });
      vi.unstubAllGlobals();
    }
  });

  it.each([true, false])('returns to the close decision after a copy attempt succeeds=%s', async (succeeds) => {
    const document = createBlankDocument(8, 8, 'Copy source');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(document, vi.fn(), (request) => { captured.current = request; });
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    if (succeeds) vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    else vi.mocked(createGimpshopArchive).mockRejectedValueOnce(new Error('Archive refused.'));
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const closing = result.current.closeDocumentTab('source');
    const first = captured.current!;
    expect(first.canSave).toBe(false);
    expect(first.canSaveCopy).toBe(true);
    first.resolve('save-copy');
    await waitFor(() => expect(captured.current).not.toBe(first));
    await waitFor(() => expect(captured.current).not.toBeNull());
    expect(captured.current!.feedback).toBe(succeeds ? CLOSE_DOCUMENT_DIALOG_COPY.copyRequested : IO_COPY.save);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(1);
    captured.current!.resolve('cancel');
    await closing;
    expect(useEditorStore.getState().document).toBe(document);
  });

  it.each([
    { copy: 'downloaded', canSwitch: true, newerVisit: false },
    { copy: 'failed', canSwitch: true, newerVisit: false },
    { copy: 'downloaded', canSwitch: true, newerVisit: true },
    { copy: 'blocked', canSwitch: false, newerVisit: false },
  ])('settles an inactive close after a $copy copy attempt (newer visit=$newerVisit)', async ({ copy, canSwitch, newerVisit }) => {
    const target = createBlankDocument(8, 8, 'Target');
    useEditorStore.getState().setDocument(target, { dirty: true });
    const targetTab = sessionTab('target', useEditorStore.getState().captureDocumentSession());
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source);
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), targetTab], 'source');
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(source, vi.fn(), (request) => { captured.current = request; });
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn(), invalidate: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const closing = result.current.closeDocumentTab('target');
    expect(captured.current!.canSaveCopy).toBe(true);
    const encodeCount = vi.mocked(createGimpshopArchive).mock.calls.length;
    if (copy === 'downloaded') vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    if (copy === 'failed') vi.mocked(createGimpshopArchive).mockRejectedValueOnce(new Error('Archive refused.'));
    ports.tabOperationBusyRef.current = !canSwitch;
    captured.current!.resolve('save-copy');
    if (canSwitch) {
      const feedback = copy === 'downloaded' ? CLOSE_DOCUMENT_DIALOG_COPY.copyRequested : IO_COPY.save;
      await waitFor(() => expect(captured.current?.feedback).toBe(feedback));
      expect(vi.mocked(createGimpshopArchive).mock.calls).toHaveLength(encodeCount + 1);
      expect(vi.mocked(createGimpshopArchive)).toHaveBeenLastCalledWith(expect.objectContaining({ document: target }));
      expect(useEditorStore.getState().document).toBe(target);
      expect(useEditorStore.getState().dirty).toBe(true);
      if (newerVisit) {
        await result.current.switchDocumentTab('source');
        await result.current.switchDocumentTab('target');
      }
      captured.current!.resolve('cancel');
    } else {
      await closing;
      expect(vi.mocked(createGimpshopArchive).mock.calls).toHaveLength(encodeCount);
    }
    await closing;
    const tabs = useDocumentTabsStore.getState();
    expect(tabs.activeTabId).toBe(newerVisit ? 'target' : 'source');
    expect(useEditorStore.getState().document).toBe(newerVisit ? target : source);
    expect(useEditorStore.getState().history).toBe(newerVisit ? targetTab.session!.history : sourceSession.history);
    expect(tabs.tabs.map((tab) => tab.id)).toEqual(['source', 'target']);
    expect(tabs.tabs[1]).toMatchObject({ dirty: true, session: { document: target, history: targetTab.session!.history } });
  });

  it('refuses a copy if the document changed after the close choice', async () => {
    const document = createBlankDocument(8, 8, 'Original');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(document, vi.fn(), (request) => { captured.current = request; });
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const encodeCount = vi.mocked(createGimpshopArchive).mock.calls.length;
    const closing = result.current.closeDocumentTab('source');
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Replacement'), { dirty: true });
    captured.current!.resolve('save-copy');
    await closing;
    expect(vi.mocked(createGimpshopArchive).mock.calls).toHaveLength(encodeCount);
    expect(useEditorStore.getState().document!.name).toBe('Replacement');
    expect(ports.showToast).toHaveBeenCalledWith(CLOSE_DOCUMENT_DIALOG_COPY.copyChanged, 'refused');
  });

  it('uses the exact dialog-time handle and rejects an H1-to-H2 replacement before Save and Close', async () => {
    const document = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(document, { dirty: true, savedProjectName: 'opened.gimpshop' });
    const session = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', session)], 'source');
    const firstWrite = vi.fn();
    const secondWrite = vi.fn();
    const h1 = { kind: 'file', name: 'opened.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'), createWritable: vi.fn().mockResolvedValue({ write: firstWrite, close: vi.fn() }) } as unknown as FileSystemFileHandle;
    const h2 = { kind: 'file', name: 'opened.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'), createWritable: vi.fn().mockResolvedValue({ write: secondWrite, close: vi.fn() }) } as unknown as FileSystemFileHandle;
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(document, vi.fn(), (next) => { captured.current = next; });
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', h1);
    ports.documentFileHandleDocumentsRef.current.set('source', document);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const closing = result.current.closeDocumentTab('source');
    expect(captured.current?.canSave).toBe(true);
    ports.documentFileHandlesRef.current.set('source', h2);
    captured.current?.resolve('save');
    await closing;

    expect(firstWrite).not.toHaveBeenCalled();
    expect(secondWrite).not.toHaveBeenCalled();
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source']);
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('allows Save and Close after a normal immutable edit lineage, then unbinds the handle', async () => {
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(opened, { dirty: true, savedProjectName: 'opened.gimpshop' });
    const liveOpened = useEditorStore.getState().document!;
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const write = vi.fn().mockResolvedValue(undefined);
    const handle = { kind: 'file', name: 'opened.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'), createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn().mockResolvedValue(undefined) }) } as unknown as FileSystemFileHandle;
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(liveOpened, vi.fn(), (next) => { captured.current = next; });
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', liveOpened);
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    useEditorStore.getState().commitDocumentChange('Rename', liveOpened, { ...liveOpened, name: 'Edited' });

    const closing = result.current.closeDocumentTab('source');
    expect(captured.current?.canSave).toBe(true);
    captured.current?.resolve('save');
    await closing;

    expect(write).toHaveBeenCalledOnce();
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
    expect(useDocumentTabsStore.getState().tabs[0]?.kind).toBe('empty');
  });

  it('switches to an inactive tab before saving only its dialog-time file capability', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    const inactive = createBlankDocument(8, 8, 'Inactive');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(inactive, { dirty: true, savedProjectName: 'inactive.gimpshop' });
    const liveInactive = useEditorStore.getState().document!;
    const inactiveSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('inactive', inactiveSession)], 'source');
    const write = vi.fn().mockResolvedValue(undefined);
    const handle = {
      kind: 'file', name: 'inactive.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'),
      createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn().mockResolvedValue(undefined) }),
    } as unknown as FileSystemFileHandle;
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const showToast = vi.fn();
    const ports = lifecyclePorts(source, showToast, (next) => { captured.current = next; });
    Object.defineProperty(ports.activeDocumentTabIdRef, 'current', {
      get: () => useDocumentTabsStore.getState().activeTabId ?? 'source',
    });
    ports.compositorRef.current = { invalidate: vi.fn(), readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('inactive', handle);
    ports.documentFileHandleDocumentsRef.current.set('inactive', liveInactive);
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const tabs = useDocumentTabsStore.getState();
    tabs.publish(tabs.tabs.map((tab) => tab.id === 'inactive' ? { ...tab, preview: 'data:image/png;base64,AA==' } : tab), tabs.activeTabId);
    const closing = result.current.closeDocumentTab('inactive');
    expect(captured.current).toMatchObject({ canSave: false, canSwitchToSave: true, thumbnail: 'data:image/png;base64,AA==' });
    captured.current?.resolve('switch-to-save');
    await closing;

    expect(write).toHaveBeenCalledOnce();
    expect(useDocumentTabsStore.getState().activeTabId).toBe('source');
    expect(useDocumentTabsStore.getState().tabs.map((tab) => tab.id)).toEqual(['source']);
  });

  it('says how many layers of a 16-bit document the file was too large to keep in 16 bits', async () => {
    const document = { ...createBlankDocument(8, 8, 'Deep'), bitDepth: 16 as const };
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const showToast = vi.fn();
    const ports = lifecyclePorts(document, showToast);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', { kind: 'file', name: 'deep.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'), createWritable: vi.fn().mockResolvedValue({ write: vi.fn(), close: vi.fn() }) } as unknown as FileSystemFileHandle);
    ports.documentFileHandleDocumentsRef.current.set('source', document);
    vi.mocked(createGimpshopArchive).mockImplementationOnce(async (options) => {
      options.onDeepRasterSkipped?.(['one', 'two']);
      return new Uint8Array([1, 2, 3]);
    });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(showToast).toHaveBeenCalledWith(DOCUMENT_DEPTH_COPY.savedReduced('deep.gimpshop', 2), 'info');
    // The 16-bit values are in no file, so closing still asks.
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('keeps a completed save published when recovery cleanup fails and gives the user a storage-only retry', async () => {
    const document = createBlankDocument(8, 8, 'Saved');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const showToast = vi.fn();
    const ports = lifecyclePorts(document, showToast);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', { kind: 'file', name: 'saved.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'), createWritable: vi.fn().mockResolvedValue({ write: vi.fn(), close: vi.fn() }) } as unknown as FileSystemFileHandle);
    ports.documentFileHandleDocumentsRef.current.set('source', document);
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const clear = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint')
      .mockResolvedValueOnce({ outcome: 'failed', witness: { checkpointId: 'save-v1', tabId: 'source', tileDocumentId: 'recovery/source' } })
      .mockResolvedValueOnce({ outcome: 'cleared', witness: null });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject()).resolves.toBe(true);
    await vi.waitFor(() => expect(showToast).toHaveBeenCalledWith(
      expect.stringContaining('recovery copy could not be deleted'),
      'error',
      expect.objectContaining({ label: 'Retry Cleanup' }),
    ));
    const retry = showToast.mock.calls.find((call) => call[2]?.label === 'Retry Cleanup')?.[2]?.run;
    retry?.();
    await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(2));

    expect(useDocumentTabsStore.getState().tabs[0]?.dirty).toBe(false);
    clear.mockRestore();
  });

  it('after a disk save removes the recovery checkpoint only while the tab still shows the saved document', async () => {
    const document = createBlankDocument(8, 8, 'Saved');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(document, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', { kind: 'file', name: 'saved.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'), createWritable: vi.fn().mockResolvedValue({ write: vi.fn(), close: vi.fn() }) } as unknown as FileSystemFileHandle);
    ports.documentFileHandleDocumentsRef.current.set('source', document);
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const clear = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint').mockResolvedValue({ outcome: 'cleared', witness: null });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject()).resolves.toBe(true);
    await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(1));
    const admit = clear.mock.calls[0]?.[2];
    expect(admit?.()).toBe(true);
    // A later edit: the checkpoint now holds work newer than the save and must stay.
    useEditorStore.getState().setDocument({ ...document, name: 'Edited after save', revision: document.revision + 1 }, { dirty: true });
    expect(admit?.()).toBe(false);
    clear.mockRestore();
  });

  it('refuses a dirty discard when the document changes during confirmation', async () => {
    const document = createBlankDocument(8, 8, 'Original');
    useEditorStore.getState().setDocument(document, { dirty: true });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(document, vi.fn(), (request) => { captured.current = request; });
    const observer = vi.fn();
    const dispose = vi.spyOn(useEditorStore.getState(), 'disposeDocumentSession');
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const closing = result.current.closeDocumentTab('source', observer);
    const replacement = createBlankDocument(8, 8, 'Replacement');
    useEditorStore.getState().setDocument(replacement, { dirty: true });
    captured.current?.resolve('discard');
    await closing;

    expect(useEditorStore.getState().document).toBe(replacement);
    expect(useDocumentTabsStore.getState().tabs.map(tab => tab.id)).toEqual(['source']);
    expect(dispose).not.toHaveBeenCalled();
    expect(ports.tabOperationBusyRef.current).toBe(false);
    expect(observer).toHaveBeenLastCalledWith({ phase: 'settled', outcome: expect.objectContaining({ disposition: 'refused', code: 'changed' }) });
  });

  it('reports cleanup rejection after releasing the close fence and permits a later close', async () => {
    const document = createBlankDocument(8, 8, 'Original');
    useEditorStore.getState().setDocument(document, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const ports = lifecyclePorts(document);
    const observer = vi.fn();
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const unsubscribe = useDocumentTabsStore.subscribe((state, previous) => {
      if (previous.busy && !state.busy) throw new Error('busy release observer failed');
    });
    try {
      await expect(result.current.closeDocumentTab('source', observer)).rejects.toThrow('busy release observer failed');
    } finally {
      unsubscribe();
    }
    expect(ports.tabOperationBusyRef.current).toBe(false);
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    expect(useEditorStore.getState().document).toBeNull();
    expect(observer).toHaveBeenLastCalledWith({ phase: 'settled', outcome: expect.objectContaining({
      disposition: 'completed-with-cleanup', code: 'cleanup', reason: 'busy release observer failed',
    }) });

    const next = createBlankDocument(8, 8, 'Next');
    useEditorStore.getState().setDocument(next, { dirty: false });
    const nextSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('next', nextSession)], 'next');
    await result.current.closeDocumentTab('next', observer);
    expect(useEditorStore.getState().document).toBeNull();
    expect(observer).toHaveBeenLastCalledWith({ phase: 'settled', outcome: expect.objectContaining({ disposition: 'completed', code: 'none' }) });
  });

  it('keeps the first close dialog resolver when a second close is requested concurrently', async () => {
    const document = createBlankDocument(8, 8, 'Opened');
    const other = createBlankDocument(8, 8, 'Other');
    useEditorStore.getState().setDocument(document, { dirty: true });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(other, { dirty: true });
    const otherSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().restoreDocumentSession(sourceSession);
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession), sessionTab('other', otherSession)], 'source');
    let requestCount = 0;
    const captured: { current: CloseDocumentRequest | null } = { current: null };
    const ports = lifecyclePorts(document, vi.fn(), (next) => { requestCount += Number(next !== null); captured.current = next; });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const first = result.current.closeDocumentTab('source');
    const second = result.current.closeDocumentTab('other');
    expect(requestCount).toBe(1);
    captured.current?.resolve('cancel');
    await Promise.all([first, second]);
    expect(useDocumentTabsStore.getState().tabs).toHaveLength(2);
  });

  it('clears the save and tab fences when a busy-store subscriber throws during acquisition', async () => {
    const document = createBlankDocument(8, 8, 'Saved A');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(document, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const setBusy = vi.spyOn(useDocumentTabsStore.getState(), 'setBusy').mockImplementationOnce(() => {
      throw new Error('subscriber failure');
    });
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject('saved-a.gimpshop')).resolves.toBe(false);

    expect(ports.tabOperationBusyRef.current).toBe(false);
    expect(ports.saveInFlightRef.current.size).toBe(0);
    setBusy.mockRestore();
  });

  it.each(['busy facade', 'transition facade'] as const)('unwinds every save fence when the %s setter throws', async (which) => {
    const document = createBlankDocument(8, 8, 'Saved A');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(document, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    let busy = false;
    let transition = false;
    const throwingBusy = {
      get current() { return busy; },
      set current(value: boolean) { busy = value; if (which === 'busy facade' && value) throw new Error('busy facade'); },
    };
    const throwingTransition = {
      get current() { return transition; },
      set current(value: boolean) { transition = value; if (which === 'transition facade' && value) throw new Error('transition facade'); },
    };
    (ports as { tabOperationBusyRef: typeof throwingBusy }).tabOperationBusyRef = throwingBusy;
    (ports as { tabTransitionRef: typeof throwingTransition }).tabTransitionRef = throwingTransition;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject('saved-a.gimpshop')).resolves.toBe(false);

    expect(busy).toBe(false);
    expect(transition).toBe(false);
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    expect(useDocumentTabsStore.getState().transitioning).toBe(false);
    expect(ports.saveInFlightRef.current.size).toBe(0);
  });
});

describe('useDocumentLifecycle save identity', () => {
  beforeEach(resetTabAndEditorStores);

  it('unwinds the in-flight save lease when the pre-save lineage synchronizer throws after admission', async () => {
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(opened, { dirty: true, savedProjectName: 'opened.gimpshop' });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const handle = {
      kind: 'file' as const, name: 'opened.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'),
      createWritable: vi.fn().mockResolvedValue({ write: vi.fn().mockResolvedValue(undefined), close: vi.fn().mockResolvedValue(undefined) }),
    } as unknown as FileSystemFileHandle;
    const ports = lifecyclePorts(opened, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', opened);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    useEditorStore.getState().commitDocumentChange('Rename', opened, { ...opened, name: 'Edited' });
    const publish = vi.spyOn(useDocumentTabsStore.getState(), 'publish').mockImplementationOnce(() => {
      throw new Error('tab subscriber failed');
    });

    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(ports.saveInFlightRef.current).toHaveLength(0);
    expect(ports.tabOperationBusyRef.current).toBe(false);
    expect(ports.showToast).toHaveBeenCalledWith(...failureNotice(IO_COPY.prepareSave));
    expect(ports.showToast).not.toHaveBeenCalledWith(expect.stringContaining('permission'), 'error');
    publish.mockRestore();
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');

    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    await expect(result.current.saveProject()).resolves.toBe(true);
  });

  it('returns false but fully retires the lease when releaseTabBusy throws after a completed save', async () => {
    const document = createBlankDocument(8, 8, 'Saved A');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(document, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    let busy = false;
    let throwOnRelease = true;
    const throwingBusyRef = {
      get current() { return busy; },
      set current(next: boolean) { busy = next; if (!next && throwOnRelease) throw new Error('release subscriber failed'); },
    };
    (ports as { tabOperationBusyRef: typeof throwingBusyRef }).tabOperationBusyRef = throwingBusyRef;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([1, 2, 3]));

    await expect(result.current.saveProject('saved-a.gimpshop')).resolves.toBe(false);
    expect(ports.saveInFlightRef.current).toHaveLength(0);
    expect(busy).toBe(false);
    expect(useDocumentTabsStore.getState().busy).toBe(false);
    throwOnRelease = false;

    useEditorStore.getState().markDocumentDirty();
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    await expect(result.current.saveProject('saved-a.gimpshop')).resolves.toBe(true);
  });

  it('makes downloaded Save As supersede a stalled same-name handle capture', async () => {
    const document = createBlankDocument(8, 8, 'Poster');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = lifecyclePorts(document, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const id = recentAssetId('poster.gimpshop', 'project');
    const ledger = {
      active: ports.activeRecentCaptureTokensRef.current,
      latest: ports.latestRecentCaptureTokensRef.current,
      predecessors: ports.recentCapturePredecessorsRef.current,
    };
    const a = Object.freeze({});
    ports.recentCaptureStatesRef.current.set(a, 'consumed');
    admitRecentCapture(ledger, id, a);
    let b: object | undefined;
    ports.captureRecentAssetRef.current = (name, kind, token) => {
      expect(name).toBe('poster.gimpshop');
      expect(kind).toBe('project');
      b = token;
      if (!token) return;
      ports.recentCaptureStatesRef.current.set(token, 'consumed');
      // Model B's completed no-handle thumbnail/empty-record write.
      retireRecentCapture(ledger, id, token);
      ports.recentCaptureStatesRef.current.delete(token);
    };
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject('poster.gimpshop')).resolves.toBe(true);
    expect(b).toBeDefined();
    expect(isCurrentRecentCapture(ledger, id, a)).toBe(false);
    retireRecentCapture(ledger, id, a);
    ports.recentCaptureStatesRef.current.delete(a);
    expect(ledger.latest).toHaveLength(0);
    expect(ledger.active).toHaveLength(0);
    expect(ports.recentCaptureStatesRef.current).toHaveLength(0);
  });

  it('holds an inert document fence while archive encoding is in flight', async () => {
    const savedObject = { ...createBlankDocument(8, 8, 'Saved A'), revision: 9 };
    useEditorStore.getState().setDocument(savedObject, { dirty: true });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    let finishArchive!: (archive: Uint8Array) => void;
    vi.mocked(createGimpshopArchive).mockReturnValueOnce(new Promise((resolve) => { finishArchive = resolve; }));
    const compositor = {
      readLayerPixelsSrgb: vi.fn(),
      readMaskPixelsSrgb: vi.fn(),
    };
    const ports = lifecyclePorts(savedObject);
    ports.compositorRef.current = compositor as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const save = result.current.saveProject('saved-a.gimpshop');
    const divergent = { ...savedObject };
    expect(ports.tabOperationBusyRef.current).toBe(true);
    expect(() => useEditorStore.getState().setDocument(divergent, { dirty: true }))
      .toThrow('A document tab is still loading');
    finishArchive(new Uint8Array([1, 2, 3]));
    await save;

    expect(useEditorStore.getState().document).toBe(savedObject);
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('defers saving until a smudge or convolve pointerup has committed its immutable resource snapshot', async () => {
    const document = createBlankDocument(8, 8, 'Painted');
    useEditorStore.getState().setDocument(document, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    let pointerupStillOwnsPixels = true;
    const ports = lifecyclePorts(document, vi.fn(), vi.fn(), () => pointerupStillOwnsPixels);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const archiveCallsBefore = vi.mocked(createGimpshopArchive).mock.calls.length;

    await expect(result.current.saveProject('painted.gimpshop')).resolves.toBe(false);
    expect(vi.mocked(createGimpshopArchive).mock.calls).toHaveLength(archiveCallsBefore);
    expect(ports.showToast).toHaveBeenCalledWith('Finish the edit on the canvas before saving.', 'info');

    pointerupStillOwnsPixels = false;
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    await expect(result.current.saveProject('painted.gimpshop')).resolves.toBe(true);
  });

  it('keeps the editor dirty when exact live state no longer has the saving tab object', async () => {
    const savedObject = { ...createBlankDocument(8, 8, 'Saved A'), revision: 9 };
    useEditorStore.getState().setDocument(savedObject, { dirty: true });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    let finishArchive!: (archive: Uint8Array) => void;
    vi.mocked(createGimpshopArchive).mockReturnValueOnce(new Promise((resolve) => { finishArchive = resolve; }));
    const ports = lifecyclePorts(savedObject, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const save = result.current.saveProject('saved-a.gimpshop');
    const staleTabObject = { ...savedObject };
    const staleTabSession = { ...savingSession, document: staleTabObject, dirty: true };
    useDocumentTabsStore.getState().publish([sessionTab('source', staleTabSession)], 'source');
    finishArchive(new Uint8Array([1, 2, 3]));
    await save;

    expect(useEditorStore.getState().document).toBe(savedObject);
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({ dirty: true, session: { document: staleTabObject, dirty: true } });
    expect(ports.showToast).toHaveBeenCalledWith(projectSaveTabChangedReason('saved-a.gimpshop', 'downloaded'), 'info');
  });

  it('records download delivery without clearing either dirty authority', async () => {
    const savedObject = { ...createBlankDocument(8, 8, 'Saved A'), revision: 9 };
    useEditorStore.getState().setDocument(savedObject, { dirty: true });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const ports = lifecyclePorts(savedObject, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    const cleanup = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint').mockResolvedValue({ outcome: 'cleared', witness: null });
    await result.current.saveProject('saved-a.gimpshop');
    expect(cleanup).not.toHaveBeenCalled();
    cleanup.mockRestore();

    expect(useEditorStore.getState().dirty).toBe(true);
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({
      dirty: true,
      session: { document: savedObject, dirty: true, savedProjectName: 'saved-a.gimpshop' },
    });
    // A download has no completion signal, so the notice claims only the thing
    // the app observed: the bytes left for the browser.
    expect(ports.showToast).toHaveBeenCalledWith('Sent saved-a.gimpshop to your browser downloads — check that it arrived; the browser owns the copy.', 'success');
  });

  it('writes an opened project handle before moving the on-disk savepoint', async () => {
    const savedObject = createBlankDocument(8, 8, 'Saved A');
    useEditorStore.getState().setDocument(savedObject, { dirty: true, savedProjectName: 'opened.gimpshop' });
    const savingSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', savingSession)], 'source');
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const status = () => resolveProjectCollectionSaveStatus(useEditorStore.getState().document, [])?.state;
    // The status bar says Saving for as long as the write takes, and stops saying it once the file is closed.
    const write = vi.fn(async () => { expect(status()).toBe('saving'); });
    const close = vi.fn().mockResolvedValue(undefined);
    const written = new File([new Uint8Array([1, 2, 3])], 'opened.gimpshop');
    const handle = {
      kind: 'file' as const,
      name: 'opened.gimpshop',
      getFile: vi.fn().mockResolvedValue(written),
      queryPermission: vi.fn().mockResolvedValue('granted'),
      createWritable: vi.fn().mockResolvedValue({ write, close }),
    } as unknown as FileSystemFileHandle;
    const ports = lifecyclePorts(savedObject, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', savedObject);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject()).resolves.toBe(true);

    expect(write).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
    expect(status()).toBeUndefined();
    expect(useDocumentTabsStore.getState().tabs[0]).toMatchObject({ dirty: false, saveDestination: 'on-disk' });
    expect(ports.showToast).toHaveBeenCalledWith('Saved to opened.gimpshop · on disk', 'success');
    // Revert to Saved now goes back to this save, not to the bytes the tab first opened.
    expect(savedRevertFileFor(savedObject.id)).toEqual({ kind: 'project', file: written });

    // Another app replaced the file before it could be read back: those bytes are nobody's save here.
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    vi.mocked(handle.getFile).mockResolvedValueOnce(written).mockResolvedValueOnce(new File([new Uint8Array(9)], 'opened.gimpshop'));
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(savedRevertFileFor(savedObject.id)).toBeNull();
  });

  it('keeps an opened handle through multiple authoritative edits and Undo, but never through a same-id clone', async () => {
    const opened = createBlankDocument(8, 8, 'Opened');
    useEditorStore.getState().setDocument(opened, { dirty: true, savedProjectName: 'opened.gimpshop' });
    const liveOpened = useEditorStore.getState().document!;
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const write = vi.fn().mockResolvedValue(undefined);
    const handle = {
      kind: 'file' as const, name: 'opened.gimpshop', queryPermission: vi.fn().mockResolvedValue('granted'),
      createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn().mockResolvedValue(undefined) }),
    } as unknown as FileSystemFileHandle;
    const ports = lifecyclePorts(liveOpened, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', liveOpened);
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([1, 2, 3]));

    useEditorStore.getState().commitDocumentChange('Rename', liveOpened, { ...liveOpened, name: 'Edited' });
    const edited = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Rename again', edited, { ...edited, name: 'Edited again' });
    useEditorStore.getState().undo();
    expect(documentsSharePublishedLineage(liveOpened, useEditorStore.getState().document!)).toBe(true);
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(write).toHaveBeenCalledOnce();

    const saved = useEditorStore.getState().document!;
    useEditorStore.getState().setDocument({ ...saved }, { dirty: true });
    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(write).toHaveBeenCalledOnce();
  });

  it('detaches the old backing handle after Save Project As so later Cmd+S cannot overwrite it', async () => {
    const document = createBlankDocument(8, 8, 'Saved A');
    useEditorStore.getState().setDocument(document, { dirty: true, savedProjectName: 'opened.gimpshop' });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([1, 2, 3]));
    const write = vi.fn().mockResolvedValue(undefined);
    const handle = {
      kind: 'file' as const, name: 'opened.gimpshop', getFile: vi.fn(), queryPermission: vi.fn().mockResolvedValue('granted'),
      createWritable: vi.fn().mockResolvedValue({ write, close: vi.fn().mockResolvedValue(undefined) }),
    } as unknown as FileSystemFileHandle;
    const ports = lifecyclePorts(document, vi.fn());
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    ports.documentFileHandlesRef.current.set('source', handle);
    ports.documentFileHandleDocumentsRef.current.set('source', document);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.saveProject('copy.gimpshop')).resolves.toBe(true);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
    useEditorStore.getState().markDocumentDirty();
    await result.current.saveProject();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('useDocumentLifecycle automation variant failure reporting', () => {
  beforeEach(resetTabAndEditorStores);

  it('reports why the variant failed when the source tab is lost in the same run', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const ports = lifecyclePorts(source);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    // The branch fails *and* the source tab moves away in the same run. The
    // cleanup used to `throw` from inside `finally`, which discarded the
    // in-flight rejection — including a CleanupAggregateError that would have
    // said the variant branch was left quarantined — and replaced it with the
    // generic lost-tab message.
    await expect(result.current.withRevertedDocumentState(async () => {
      ports.activeDocumentTabIdRef.current = 'elsewhere';
      throw new Error('variant work failed for a specific reason');
    })).rejects.toThrow('variant work failed for a specific reason');

    // The cleanup still ran to completion on the way out.
    expect(ports.tabOperationBusyRef.current).toBe(false);
    expect(editorDocumentSessionsEqual(useEditorStore.getState().captureDocumentSession(), sourceSession)).toBe(true);
  });

  it('still refuses to hand back a variant result once the source tab moved', async () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const sourceSession = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.getState().publish([sessionTab('source', sourceSession)], 'source');
    const ports = lifecyclePorts(source);
    const { result } = renderHook(() => useDocumentLifecycle(ports));

    await expect(result.current.withRevertedDocumentState(async () => {
      ports.activeDocumentTabIdRef.current = 'elsewhere';
      return 'variant-result';
    })).rejects.toThrow('Automation lost its source document tab.');
    expect(ports.tabOperationBusyRef.current).toBe(false);
  });

  it.each([true, false])('uses progressive full pixels from Hub %s and protects the preview until its witness matches', async (hubOpen) => {
    useEditorStore.getState().setDocument(null, { dirty: false });
    useEditorStore.getState().setHubOpen(hubOpen);
    const emptyTab = createEmptyDocumentTab('hub-tab');
    useDocumentTabsStore.getState().publish([emptyTab], emptyTab.id);

    const ports = lifecyclePorts(createBlankDocument(8, 8, 'Unused'));
    const uploadImageToLayer = vi.fn();
    const uploadScaledImageToLayer = vi.fn();
    let witnessMatches = true;
    ports.compositorRef.current = {
      caps: { maxTextureSize: 8192 },
      resources: {},
      isContextLost: () => false,
      uploadImageToLayer,
      uploadScaledImageToLayer,
      captureLayerResourceWitness: vi.fn(() => ({ layerId: 'layer-1', generation: 1 })),
      layerResourceWitnessMatches: vi.fn(() => witnessMatches),
      disposeLayerResource: vi.fn(),
    } as never;

    const openedDoc = createBlankDocument(4800, 3200, 'Mountain');
    const primaryLayer = openedDoc.layers[0]!;
    let resolveFull!: (payload: { layerId: string; bitmap: ImageBitmap; close: () => void } | null) => void;
    const fullResolutionReady = new Promise<{ layerId: string; bitmap: ImageBitmap; close: () => void } | null>((resolve) => {
      resolveFull = resolve;
    });
    vi.mocked(decodeToDocument).mockResolvedValueOnce({
      document: openedDoc,
      warning: null,
      fullResolutionReady,
    } as never);

    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const file = new File(['jpeg'], 'mountain.jpg', { type: 'image/jpeg' });
    await expect(result.current.openImageInDocumentTab(file, 'open')).resolves.toBe(true);

    expect(decodeToDocument).toHaveBeenCalledWith(
      file,
      expect.anything(),
      expect.any(Function),
      expect.objectContaining({
        progressive: true,
        uploadPreviewToLayer: expect.any(Function),
      }),
    );
    expect(useEditorStore.getState().document?.id).toBe(openedDoc.id);
    expect(useEditorStore.getState().hubOpen).toBe(false);
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    expect(fullResolutionBlockReason(openedDoc.id)).toBe(FULL_RESOLUTION_COPY.pending);
    expect(() => useEditorStore.getState().setLayerOpacity(primaryLayer.id, 0.5)).toThrow(FULL_RESOLUTION_COPY.pending);
    await expect(result.current.openImageInDocumentTab(file, 'place')).resolves.toBe(false);
    expect(ports.showToast).toHaveBeenLastCalledWith(FULL_RESOLUTION_COPY.pending, 'info');
    expect(useEditorStore.getState().document).toBe(openedDoc);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    ports.dirtyRef.current = false;
    const closeFirst = vi.fn();
    const fullBitmap = { width: 4800, height: 3200 } as ImageBitmap;
    resolveFull({ layerId: primaryLayer.id, bitmap: fullBitmap, close: closeFirst });
    await waitFor(() => expect(closeFirst).toHaveBeenCalledTimes(1));
    expect(uploadImageToLayer).toHaveBeenCalledWith(primaryLayer.id, fullBitmap);
    expect(ports.dirtyRef.current).toBe(true);
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    expect(fullResolutionBlockReason(openedDoc.id)).toBeNull();
    // A changed resource witness cannot silently promote a preview to the original.
    useEditorStore.getState().setDocument(null, { dirty: false });
    useEditorStore.getState().setHubOpen(true);
    useDocumentTabsStore.getState().publish([emptyTab], emptyTab.id);
    uploadImageToLayer.mockClear();
    witnessMatches = false;

    const secondDoc = createBlankDocument(4800, 3200, 'PaintedBeforeSwap');
    let resolveSecond!: (payload: { layerId: string; bitmap: ImageBitmap; close: () => void } | null) => void;
    vi.mocked(decodeToDocument).mockResolvedValueOnce({
      document: secondDoc,
      warning: null,
      fullResolutionReady: new Promise((resolve) => {
        resolveSecond = resolve;
      }),
    } as never);

    await expect(result.current.openImageInDocumentTab(file, 'open')).resolves.toBe(true);
    const closeSecond = vi.fn();
    resolveSecond({ layerId: secondDoc.layers[0]!.id, bitmap: fullBitmap, close: closeSecond });
    await waitFor(() => expect(closeSecond).toHaveBeenCalledTimes(1));
    expect(uploadImageToLayer).not.toHaveBeenCalled();
    await expect(awaitPendingFullResolutionUpgrade(secondDoc.id)).rejects.toThrow(FULL_RESOLUTION_COPY.failed);
    expect(() => useEditorStore.getState().setLayerOpacity(secondDoc.layers[0]!.id, 0.5)).toThrow(FULL_RESOLUTION_COPY.failed);
    forgetFullResolutionUpgrade(secondDoc.id);
  });

  it('puts the full-size photo on the canvas when it is decoded before its document is open', async () => {
    useEditorStore.getState().setDocument(null, { dirty: false });
    const emptyTab = createEmptyDocumentTab('hub-tab');
    useDocumentTabsStore.getState().publish([emptyTab], emptyTab.id);
    const uploadImageToLayer = vi.fn();
    const ports = lifecyclePorts(createBlankDocument(8, 8, 'Unused'));
    ports.compositorRef.current = {
      caps: { maxTextureSize: 8192 }, resources: {}, isContextLost: () => false,
      uploadImageToLayer, uploadScaledImageToLayer: vi.fn(), disposeLayerResource: vi.fn(),
    } as never;
    const opened = createBlankDocument(4800, 3200, 'Mountain');
    const full = { layerId: opened.layers[0]!.id, bitmap: { width: 4800, height: 3200 } as ImageBitmap, close: vi.fn() };
    vi.mocked(decodeToDocument).mockResolvedValueOnce({
      document: opened, warning: null, fullResolutionReady: Promise.resolve(full),
    } as never);

    const { result } = renderHook(() => useDocumentLifecycle(ports));
    const file = new File(['jpeg'], 'mountain.jpg', { type: 'image/jpeg' });
    await expect(result.current.openImageInDocumentTab(file, 'open')).resolves.toBe(true);
    await waitFor(() => expect(full.close).toHaveBeenCalledOnce());
    expect(uploadImageToLayer).toHaveBeenCalledWith(full.layerId, full.bitmap);
  });
});

/**
 * The dependency contract that lets this hook's arrays be exhaustive.
 *
 * `CanvasView` passes the document-tab compatibility facades in as ports. They
 * are getter/setter objects over `useDocumentTabsStore`, so every array here
 * may list them — but only while `CanvasView` holds one instance for the mount.
 * Rebuild them per render and each array below changes on every render, which
 * re-runs the mount-once fences and re-creates the WebGL2 compositor; the rule
 * would stay green, so only these two expectations catch it.
 */
describe('stable document-tab facade dependencies', () => {
  it('returns the identical lifecycle callbacks after a re-render with unchanged ports', () => {
    const source = createBlankDocument(8, 8, 'Source');
    useEditorStore.getState().setDocument(source, { dirty: false });
    const ports = lifecyclePorts(source);
    const { result, rerender } = renderHook(() => useDocumentLifecycle(ports));
    const first = { ...result.current };
    rerender();
    for (const key of Object.keys(first) as (keyof typeof first)[]) {
      expect(result.current[key], key).toBe(first[key]);
    }
  });

  it('holds the CanvasView tab facades for the mount instead of rebuilding them per render', () => {
    const canvasView = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const holder = canvasView.indexOf('const documentTabFacadesRef = useRef({');
    expect(holder).toBeGreaterThanOrEqual(0);
    for (const facade of [
      'documentTabsRef: {',
      'activeDocumentTabIdRef: {',
      'tabTransitionRef: {',
      'tabOperationBusyRef: {',
      'activeSpatialContentAwareFillLeaseRef: {',
      'activeSpatialDocumentIsolationRef: {',
    ]) {
      expect(canvasView.indexOf(facade, holder), facade).toBeGreaterThan(holder);
    }
    expect(/^ {2}const (documentTabsRef|activeDocumentTabIdRef|tabTransitionRef|tabOperationBusyRef) = \{$/m.test(canvasView)).toBe(false);
  });
});

describe('hub drop of several photos', () => {
  function renderDropHook(isOpenable: (file: File) => boolean = (file) => /\.(png|jpe?g|psd)$/u.test(file.name)) {
    const openImage = vi.fn().mockResolvedValue(true);
    const openPhotoshop = vi.fn().mockResolvedValue(true);
    const showToast = vi.fn();
    const documentTabsRef = { current: [] as DocumentTabSession[] };
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(), compositorRef: { current: null }, documentTabsRef,
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable, isOpenableName: (name) => /\.(png|jpe?g|psd)$/u.test(name), isPhotoshop: (file) => file.name.endsWith('.psd'), isProjectArchive: () => false,
      librarySnapshotIdentityMatches: () => true, openImage, openOpenRaster: vi.fn(), openPhotoshop, openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast,
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));
    return { result, openImage, openPhotoshop, showToast, documentTabsRef };
  }
  const photos = (count: number) => Array.from({ length: count }, (_, index) => new File(['jpg'], `photo-${index.toString()}.jpg`, { type: 'image/jpeg' }));

  beforeEach(() => {
    resetTabAndEditorStores();
    takeDropProjectRequest();
    useLibraryStore.setState({ hubSection: 'start', hubProjectId: 'previous' });
  });

  it('says a 0-byte file is empty without trying to decode it', async () => {
    const { result, openImage, showToast } = renderDropHook();
    const empty = new File([], 'empty.jpg', { type: 'image/jpeg' });

    await result.current.openFileByMode(empty, 'open');

    expect(openImage).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.lastCall?.[0]).toContain('“empty.jpg” is empty (0 bytes)');
  });

  it('scans only the first 200 images when opening a folder of 1,200 as tabs', async () => {
    const { result, openImage, showToast, documentTabsRef } = renderDropHook();
    openImage.mockImplementation(async (file: File) => {
      documentTabsRef.current.push(createEmptyDocumentTab(file.name));
      return true;
    });
    const files = photos(1_200);
    const getFile = vi.fn(async (file: File) => file);
    const directory = {
      kind: 'directory',
      async *values() {
        for (const file of files) {
          yield { kind: 'file', name: file.name, getFile: () => getFile(file) };
        }
      },
    };
    vi.stubGlobal('showDirectoryPicker', async () => directory);
    try {
      await result.current.openFolderPicker();
      expect(getFile).toHaveBeenCalledTimes(200);
      expect(openImage).toHaveBeenCalledTimes(MAX_DOCUMENT_TABS);
      expect(showToast.mock.calls.map(([message]) => message)).toContain(folderScanLimitNotice('tabs'));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('turns five photos dropped on the hub into one project request instead of five tabs', async () => {
    useEditorStore.getState().setHubOpen(true);
    const { result, openImage } = renderDropHook();
    const files = photos(5);
    const handle = { kind: 'file', name: 'photo-0.jpg' } as FileSystemFileHandle;

    await result.current.handleCanvasDrop(files, [Promise.resolve(handle), ...files.slice(1).map(() => Promise.resolve(null))]);

    expect(openImage).not.toHaveBeenCalled();
    expect(useLibraryStore.getState().hubSection).toBe('projects');
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    const request = takeDropProjectRequest();
    expect(request?.files).toEqual(files);
    expect(request?.handles).toEqual([handle, null, null, null, null]);
    expect(request?.folderName).toBeNull();

    request?.openInTabs();
    await waitFor(() => expect(openImage).toHaveBeenCalledTimes(5));
  });

  it('still makes a project when a RAW or other unreadable file is among the photos, and lists it there', async () => {
    useEditorStore.getState().setHubOpen(true);
    const { result, openImage, showToast } = renderDropHook();
    const files = photos(2);
    const raw = new File(['raw'], 'shot.cr2', { type: 'image/x-canon-cr2' });

    await result.current.handleCanvasDrop([files[0]!, raw, files[1]!], [Promise.resolve(null), Promise.resolve(null), Promise.resolve(null)]);

    expect(openImage).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    const request = takeDropProjectRequest();
    expect(request?.files).toEqual(files);
    expect(request?.preSkipped).toEqual([{ name: 'shot.cr2', reason: INGEST_SKIP_REASONS.rawConvert }]);
  });

  it('decides from the hub as it was at the drop, not after the handles resolve', async () => {
    useEditorStore.getState().setHubOpen(true);
    const { result, openImage } = renderDropHook();
    let release!: (value: null) => void;
    const late = new Promise<null>((resolveHandle) => { release = resolveHandle; });
    const dropping = result.current.handleCanvasDrop(photos(2), [late, Promise.resolve(null)]);
    useEditorStore.getState().setHubOpen(false);
    release(null);
    await dropping;

    expect(openImage).not.toHaveBeenCalled();
    expect(takeDropProjectRequest()?.files).toHaveLength(2);
  });

  it('offers to open a layered file that cannot be placed, and lists it with the others in a batch', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Open work'));
    const { result, openPhotoshop, showToast } = renderDropHook();
    const psd = new File(['psd'], 'poster.psd');

    await result.current.openPickedFiles([psd], 'place');
    expect(openPhotoshop).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledExactlyOnceWith(placeLayeredRefusalMessage('poster.psd'), 'error', { label: OPEN_IN_TAB_LABEL, run: expect.any(Function) });
    showToast.mock.lastCall?.[2].run();
    await waitFor(() => expect(openPhotoshop).toHaveBeenCalledWith(psd, expect.anything()));

    showToast.mockClear();
    await result.current.openPickedFiles([psd, ...photos(1)], 'place');
    expect(showToast.mock.calls.map(([message]) => message)).toEqual([openBatchFailureMessage([{ name: 'poster.psd', reason: 'layered' }])]);
  });

  it('passes only the first 5,000 loose photos and their matching handles to the drop project', async () => {
    useEditorStore.getState().setHubOpen(true);
    const { result, openImage, showToast } = renderDropHook();
    const files = photos(5_002);
    const handle = { kind: 'file', name: files[4_999]!.name } as FileSystemFileHandle;
    const handles = files.map((_, index) => Promise.resolve(index === 4_999 ? handle : null));

    await result.current.handleCanvasDrop(files, handles);

    const request = takeDropProjectRequest();
    expect(request?.files).toEqual(files.slice(0, 5_000));
    expect(request?.handles).toHaveLength(5_000);
    expect(request?.handles.at(-1)).toBe(handle);
    expect(request).toMatchObject({ omitted: 2 });
    expect(openImage).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('keeps the tabs path for a closed hub, a single photo and a drop holding a layered document', async () => {
    const { result, openImage, openPhotoshop } = renderDropHook();
    useEditorStore.getState().setDocument(createBlankDocument(8, 8));
    useEditorStore.getState().setHubOpen(false);
    expect(useEditorStore.getState().hubOpen).toBe(false);
    await result.current.handleCanvasDrop(photos(3), []);
    expect(openImage).toHaveBeenCalledTimes(3);
    expect(takeDropProjectRequest()).toBeNull();

    useEditorStore.getState().setHubOpen(true);
    openImage.mockClear();
    await result.current.handleCanvasDrop(photos(1), []);
    expect(openImage).toHaveBeenCalledTimes(1);

    openImage.mockClear();
    await result.current.handleCanvasDrop([...photos(2), new File(['psd'], 'layers.psd')], []);
    expect(openImage).toHaveBeenCalledTimes(2);
    expect(openPhotoshop).toHaveBeenCalledTimes(1);
    expect(takeDropProjectRequest()).toBeNull();
  });

  it('names the project after a single dropped folder of photos', async () => {
    useEditorStore.getState().setHubOpen(true);
    const { result, openImage } = renderDropHook();
    const fileHandle = (name: string) => ({ kind: 'file', name, getFile: async () => new File(['jpg'], name) }) as unknown as FileSystemFileHandle;
    const folder = {
      kind: 'directory',
      name: 'Spring catalogue',
      async *values() { yield fileHandle('one.jpg'); yield fileHandle('notes.txt'); yield fileHandle('two.png'); },
    } as unknown as FileSystemDirectoryHandle;

    await result.current.handleCanvasDrop([new File([], 'Spring catalogue')], [Promise.resolve(folder)]);

    expect(openImage).not.toHaveBeenCalled();
    const request = takeDropProjectRequest();
    expect(request?.folderName).toBe('Spring catalogue');
    expect(request?.files.map((file) => file.name)).toEqual(['one.jpg', 'two.png']);

    const singlePhotoFolder = {
      kind: 'directory',
      name: 'Solo',
      async *values() { yield fileHandle('only.jpg'); },
    } as unknown as FileSystemDirectoryHandle;
    await result.current.handleCanvasDrop([new File([], 'Solo')], [Promise.resolve(singlePhotoFolder)]);
    expect(openImage).toHaveBeenCalledTimes(1);
    expect(takeDropProjectRequest()).toBeNull();
  });

  it.each(['start', 'projects'] as const)('routes all 300 folder photos dropped on %s to one project', async (section) => {
    useEditorStore.getState().setHubOpen(true);
    useLibraryStore.setState({ hubSection: section });
    const { result, openImage, showToast } = renderDropHook();
    const files = photos(300);
    const fileHandles = files.map((file) => ({ kind: 'file', name: file.name, getFile: async () => file }));
    const readSkipped = vi.fn();
    const makeFolder = (name: string, entries: readonly unknown[]) => ({
      kind: 'directory', name, async *values() { yield* entries; },
    });
    const seven = { kind: 'directory', name: 'seven', values: readSkipped };
    const six = makeFolder('six', [seven]);
    const five = makeFolder('five', [six]);
    const four = makeFolder('four', [five]);
    const three = makeFolder('three', [...fileHandles.slice(250), four]);
    const folder = makeFolder('Catalogue', [
      ...fileHandles.slice(0, 250), makeFolder('two', [three]),
    ]) as unknown as FileSystemDirectoryHandle;
    const transferFiles = section === 'start' ? [new File([], folder.name)] : [];

    await result.current.handleCanvasDrop(transferFiles, [Promise.resolve(folder)]);

    const request = takeDropProjectRequest();
    expect(request?.files).toHaveLength(300);
    expect(request?.files).toEqual(files);
    expect(request?.handles).toEqual(fileHandles);
    expect(request?.omitted).toBe(0);
    expect(openImage).not.toHaveBeenCalled();
    expect(readSkipped).not.toHaveBeenCalled();
    expect(showToast.mock.calls).toEqual([[folderScanDepthNotice(1, 6), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY]]);
  });

  describe('placing several picked files', () => {
    const pngs = (...names: string[]) => names.map((name) => new File(['x'], name, { type: 'image/png' }));

    it('opens them as tabs when no document is open to place into', async () => {
      const { result, openImage, showToast } = renderDropHook();
      expect(useEditorStore.getState().document).toBeNull();
      await result.current.openPickedFiles(pngs('a.png', 'b.png'), 'place');
      expect(openImage.mock.calls.map(([file, mode]) => [file.name, mode])).toEqual([['a.png', 'open'], ['b.png', 'open']]);
      expect(showToast).not.toHaveBeenCalled();
    });

    it('puts the transform frame on one placed file', async () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Photo'));
      useEditorStore.getState().setActiveTool('brush');
      const { result, openImage } = renderDropHook();
      openImage.mockImplementationOnce(async () => {
        const { commitDocumentChange, document } = useEditorStore.getState();
        const logo = createRasterLayer({ name: 'logo', width: 4, height: 4 });
        commitDocumentChange('Place image', document!, replaceLayers(document!, [...document!.layers, logo], logo.id));
      });
      await result.current.openPickedFiles(pngs('logo.png'), 'place');
      expect(useEditorStore.getState().activeTool).toBe('transform');
    });

    it('refuses the whole batch once while the document is still loading its full pixels', async () => {
      const photo = createBlankDocument(8, 8, 'Upgrading');
      useEditorStore.getState().setDocument(photo);
      registerPendingFullResolutionUpgrade(photo.id, new Promise<void>(() => {}));
      try {
        const { result, openImage, showToast } = renderDropHook();
        await result.current.openPickedFiles(pngs('a.png', 'b.png', 'c.png'), 'place');
        expect(openImage).not.toHaveBeenCalled();
        expect(showToast.mock.calls).toEqual([[FULL_RESOLUTION_COPY.pending, 'info']]);
      } finally { forgetFullResolutionUpgrade(photo.id); }
    });
  });

  describe('a folder deeper than the tab scan reaches', () => {
    const nestedShoot = () => {
      const top = new File(['png'], 'top.png', { type: 'image/png' });
      const readDeep = vi.fn();
      const makeFolder = (name: string, entries: readonly unknown[]) => ({ kind: 'directory', name, async *values() { yield* entries; } });
      const deep = { kind: 'directory', name: 'deep', values: readDeep };
      const root = makeFolder('Shoot', [
        { kind: 'file', name: top.name, getFile: async () => top },
        makeFolder('sub', [deep]),
      ]) as unknown as FileSystemDirectoryHandle;
      return { root, readDeep };
    };

    it('says how many subfolders Open Folder in Tabs skipped', async () => {
      const { result, openImage, showToast } = renderDropHook();
      const { root, readDeep } = nestedShoot();
      vi.stubGlobal('showDirectoryPicker', async () => root);
      try {
        await result.current.openFolderPicker();
      } finally {
        vi.unstubAllGlobals();
      }
      expect(openImage).toHaveBeenCalledTimes(1);
      expect(readDeep).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith(folderScanDepthNotice(1, DIRECTORY_SCAN_MAX_DEPTH), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    });

    it('explains an empty result when every photo sits too deep', async () => {
      const { result, openImage, showToast } = renderDropHook();
      const deep = { kind: 'directory', name: 'deep', values: vi.fn() };
      const root = { kind: 'directory', name: 'Client', async *values() { yield { kind: 'directory', name: 'shoot', async *values() { yield deep; } }; } };
      vi.stubGlobal('showDirectoryPicker', async () => root);
      try {
        await result.current.openFolderPicker();
      } finally {
        vi.unstubAllGlobals();
      }
      expect(openImage).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith(folderScanDepthNotice(1, DIRECTORY_SCAN_MAX_DEPTH), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
      expect(showToast).not.toHaveBeenCalledWith(EMPTY_FOLDER_MESSAGE, 'info');
    });

    it('shows only the depth notice when every photo of a folder dropped on the editor sits too deep', async () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Open work'));
      useEditorStore.getState().setHubOpen(false);
      const { result, openImage, showToast } = renderDropHook();
      const deep = { kind: 'directory', name: 'deep', values: vi.fn() };
      const root = { kind: 'directory', name: 'Client', async *values() { yield { kind: 'directory', name: 'shoot', async *values() { yield deep; } }; } };
      await result.current.handleCanvasDrop([new File([], 'Client')], [Promise.resolve(root as unknown as FileSystemDirectoryHandle)]);
      expect(openImage).not.toHaveBeenCalled();
      expect(showToast.mock.calls).toEqual([[folderScanDepthNotice(1, DIRECTORY_SCAN_MAX_DEPTH), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY]]);
    });

    it('talks about the folder, not a file type, when a dropped folder holds nothing to open or cannot be read', async () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Open work'));
      useEditorStore.getState().setHubOpen(false);
      const { result, showToast } = renderDropHook();
      const empty = { kind: 'directory', name: 'Empty', async *values() { /* no entries */ } } as unknown as FileSystemDirectoryHandle;
      await result.current.handleCanvasDrop([new File([], 'Empty')], [Promise.resolve(empty)]);
      expect(showToast.mock.calls).toEqual([[EMPTY_FOLDER_MESSAGE, 'info']]);
      showToast.mockClear();
      const locked = { kind: 'directory', name: 'Locked', values: () => { throw new Error('denied'); } } as unknown as FileSystemDirectoryHandle;
      await result.current.handleCanvasDrop([new File([], 'Locked')], [Promise.resolve(locked)]);
      expect(showToast.mock.calls).toEqual([[IO_COPY.openFolder, 'error']]);
    });

    it('says how many subfolders a folder dropped on the editor skipped', async () => {
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Open work'));
      useEditorStore.getState().setHubOpen(false);
      expect(useEditorStore.getState().hubOpen).toBe(false);
      const { result, openImage, showToast } = renderDropHook();
      const { root, readDeep } = nestedShoot();
      await result.current.handleCanvasDrop([new File([], 'Shoot')], [Promise.resolve(root)]);
      expect(openImage).toHaveBeenCalledTimes(1);
      expect(readDeep).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith(folderScanDepthNotice(1, DIRECTORY_SCAN_MAX_DEPTH), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    });
  });

  it('resolves dropped folders and loose files together before choosing the route and preserves every file handle', async () => {
    useEditorStore.getState().setHubOpen(true);
    const { result, openImage, openPhotoshop, showToast } = renderDropHook();
    const makeHandle = (name: string) => {
      const file = new File(['jpg'], name, { type: 'image/jpeg' });
      return { kind: 'file', name, file, getFile: async () => file } as unknown as FileSystemFileHandle & { readonly file: File };
    };
    const folderHandles = Array.from({ length: 10 }, (_, idx) => makeHandle(`folder-${idx.toString()}.jpg`));
    const folder = {
      kind: 'directory',
      name: 'Batch',
      async *values() {
        for (const entry of folderHandles) yield entry;
      },
    } as unknown as FileSystemDirectoryHandle;
    const looseOne = makeHandle('loose-1.jpg');

    // Case 1: folder of 10 JPEGs + 1 loose JPEG (index-aligned DataTransfer.files placeholder for directory).
    await result.current.handleCanvasDrop(
      [new File([], 'Batch'), looseOne.file],
      [Promise.resolve(folder), Promise.resolve(looseOne)],
    );

    expect(openImage).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
    const firstRequest = takeDropProjectRequest();
    expect(firstRequest?.folderName).toBeNull();
    expect(firstRequest?.files.map((file) => file.name)).toEqual([
      ...folderHandles.map((entry) => entry.name),
      'loose-1.jpg',
    ]);
    expect(firstRequest?.handles).toEqual([...folderHandles, looseOne]);

    // Case 2: folder of 10 JPEGs + 2 loose JPEGs where browser omitted directory from DataTransfer.files.
    const looseTwo = new File(['jpg'], 'loose-2.jpg', { type: 'image/jpeg' });
    await result.current.handleCanvasDrop(
      [looseOne.file, looseTwo],
      [Promise.resolve(folder), Promise.resolve(looseOne), Promise.resolve(null)],
    );

    const secondRequest = takeDropProjectRequest();
    expect(secondRequest?.files.map((file) => file.name)).toEqual([
      ...folderHandles.map((entry) => entry.name),
      'loose-1.jpg',
      'loose-2.jpg',
    ]);
    expect(secondRequest?.handles).toEqual([...folderHandles, looseOne, null]);

    // Case 3: folder containing a PSD + loose JPEG keeps the multi-tab path instead of dropping the PSD.
    const psdHandle = makeHandle('comp.psd');
    const mixedFolder = {
      kind: 'directory',
      name: 'Mixed',
      async *values() { yield folderHandles[0]!; yield psdHandle; },
    } as unknown as FileSystemDirectoryHandle;
    await result.current.handleCanvasDrop(
      [new File([], 'Mixed'), looseOne.file],
      [Promise.resolve(mixedFolder), Promise.resolve(looseOne)],
    );
    expect(takeDropProjectRequest()).toBeNull();
    expect(openImage).toHaveBeenCalledTimes(2);
    expect(openPhotoshop).toHaveBeenCalledTimes(1);
  });

  it('isolates unreadable entries and reports skipped camera RAW files when a folder is dropped on the Hub', async () => {
    useEditorStore.getState().setHubOpen(true);
    const { result, openImage, showToast } = renderDropHook();
    const goodOne = new File(['jpg'], 'one.jpg', { type: 'image/jpeg' });
    const goodTwo = new File(['jpg'], 'two.jpg', { type: 'image/jpeg' });
    const rawHandle = { kind: 'file', name: 'shot.cr2', getFile: vi.fn() };
    const dsStoreHandle = { kind: 'file', name: '.DS_Store', getFile: vi.fn() };
    const brokenHandle = {
      kind: 'file',
      name: 'broken.jpg',
      getFile: vi.fn(async () => {
        throw Object.assign(new Error('Denied'), { name: 'NotAllowedError' });
      }),
    };
    const lockedSubfolder = {
      kind: 'directory',
      name: 'private',
      values: vi.fn(() => ({
        [Symbol.asyncIterator]: () => ({
          next: () => Promise.reject(Object.assign(new Error('Denied'), { name: 'NotAllowedError' })),
        }),
      })),
    };
    const folder = {
      kind: 'directory',
      name: 'Shoot',
      async *values() {
        yield { kind: 'file', name: goodOne.name, getFile: async () => goodOne };
        yield brokenHandle;
        yield lockedSubfolder;
        yield rawHandle;
        yield dsStoreHandle;
        yield { kind: 'file', name: goodTwo.name, getFile: async () => goodTwo };
      },
    } as unknown as FileSystemDirectoryHandle;

    await result.current.handleCanvasDrop([new File([], 'Shoot')], [Promise.resolve(folder)]);

    expect(openImage).not.toHaveBeenCalled();
    expect(rawHandle.getFile).not.toHaveBeenCalled();
    expect(dsStoreHandle.getFile).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(folderScanUnreadableSubfoldersNotice(1), 'info', undefined, undefined, OPEN_BATCH_INFO_POLICY);
    const request = takeDropProjectRequest();
    expect(request?.files.map((file) => file.name)).toEqual(['one.jpg', 'two.jpg']);
    expect(request?.preSkipped).toEqual([
      { name: 'broken.jpg', reason: INGEST_SKIP_REASONS.permissionDenied },
      { name: 'shot.cr2', reason: INGEST_SKIP_REASONS.rawConvert },
    ]);
  });
});

/**
 * A photo opened progressively shows a 2048 px preview until its full pixels
 * arrive. Every save path that reads layer pixels back from the GPU must wait
 * for that upgrade, or refuse when it failed, instead of writing the
 * upscaled preview into a full-size file.
 */
describe('saving while a photo is still upgrading to full resolution', () => {
  function pendingUpgrade(documentId: string) {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    registerPendingFullResolutionUpgrade(documentId, new Promise<void>((done, fail) => { resolve = done; reject = fail; }));
    return { resolve, reject };
  }
  const settle = () => new Promise<void>((done) => { setTimeout(done, 0); });

  beforeEach(() => {
    resetTabAndEditorStores();
    vi.mocked(createGimpshopArchive).mockReset();
  });

  it('waits for the full pixels before Save Project reads any layer', async () => {
    const photo = createBlankDocument(4800, 3200, 'Upgrading');
    useEditorStore.getState().setDocument(photo, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const upgrade = pendingUpgrade(photo.id);
    vi.mocked(createGimpshopArchive).mockResolvedValueOnce(new Uint8Array([1, 2, 3]));
    const ports = lifecyclePorts(photo);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      const save = result.current.saveProject('upgrading.gimpshop');
      await settle();
      expect(createGimpshopArchive).not.toHaveBeenCalled();
      upgrade.resolve();
      await expect(save).resolves.toBe(true);
      expect(createGimpshopArchive).toHaveBeenCalledTimes(1);
    } finally { forgetFullResolutionUpgrade(photo.id); }
  });

  it('refuses Save Project with the full-resolution failure instead of saving the preview', async () => {
    const photo = createBlankDocument(4800, 3200, 'Failed upgrade');
    useEditorStore.getState().setDocument(photo, { dirty: true });
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    pendingUpgrade(photo.id).reject(new Error('decode failed'));
    const showToast = vi.fn();
    const ports = lifecyclePorts(photo, showToast);
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      await expect(result.current.saveProject('failed.gimpshop')).resolves.toBe(false);
      expect(createGimpshopArchive).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenCalledWith(...failureNotice(FULL_RESOLUTION_COPY.failed));
      expect(ports.tabOperationBusyRef.current).toBe(false);
      expect(ports.saveInFlightRef.current.size).toBe(0);
    } finally { forgetFullResolutionUpgrade(photo.id); }
  });

  it('waits for the full pixels before a PSD export loads its writer, and refuses after a failed upgrade', async () => {
    const photo = createBlankDocument(4800, 3200, 'Layered');
    useEditorStore.getState().setDocument(photo, { dirty: false });
    const showToast = vi.fn();
    const ports = lifecyclePorts(photo, showToast);
    const readLayerPixelsSrgb = vi.fn();
    ports.compositorRef.current = { isContextLost: () => false, readLayerPixelsSrgb } as never;
    const load = vi.spyOn(photoshopLoader, 'loadPhotoshop').mockRejectedValue(
      new photoshopLoader.PhotoshopSupportUnavailableError(new TypeError('offline')),
    );
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    try {
      const upgrade = pendingUpgrade(photo.id);
      const waiting = result.current.exportPhotoshop();
      await settle();
      expect(load).not.toHaveBeenCalled();
      upgrade.resolve();
      await waiting;
      expect(load).toHaveBeenCalledTimes(1);

      load.mockClear();
      pendingUpgrade(photo.id).reject(new Error('decode failed'));
      await expect(result.current.exportPhotoshop()).resolves.toMatchObject({ status: 'not-requested', reason: FULL_RESOLUTION_COPY.failed });
      expect(showToast).toHaveBeenLastCalledWith(FULL_RESOLUTION_COPY.failed, 'error');
      expect(load).not.toHaveBeenCalled();
      expect(readLayerPixelsSrgb).not.toHaveBeenCalled();
      expect(ports.tabOperationBusyRef.current).toBe(false);
    } finally {
      load.mockRestore();
      forgetFullResolutionUpgrade(photo.id);
    }
  });

  it('lets a cancelled PSD export go at once instead of holding the export slot until the upgrade finishes', async () => {
    const photo = createBlankDocument(4800, 3200, 'Cancelled');
    useEditorStore.getState().setDocument(photo, { dirty: false });
    const ports = lifecyclePorts(photo);
    ports.compositorRef.current = { isContextLost: () => false, readLayerPixelsSrgb: vi.fn() } as never;
    const { result } = renderHook(() => useDocumentLifecycle(ports));
    pendingUpgrade(photo.id);
    try {
      const controller = new AbortController();
      const first = result.current.exportPhotoshop(undefined, { signal: controller.signal });
      controller.abort();
      const outcome = await Promise.race([first, new Promise((done) => { setTimeout(() => done('still waiting'), 50); })]);
      expect(outcome).toEqual({ status: 'discarded' });
    } finally { forgetFullResolutionUpgrade(photo.id); }
  });

  it('refuses a Library snapshot after a failed upgrade without reading pixels', async () => {
    const photo = createBlankDocument(64, 48, 'Library');
    useEditorStore.getState().setDocument(photo, { dirty: false });
    pendingUpgrade(photo.id).reject(new Error('decode failed'));
    const readCompositePixelsSrgb = vi.fn(() => ({ width: 64, height: 48, data: new Uint8Array(64 * 48 * 4) }));
    const readLayerPixelsSrgb = vi.fn(() => ({ width: 64, height: 48, data: new Uint8Array(64 * 48 * 4) }));
    const { result } = renderHook(() => useDocumentIO({
      activeDocumentTabIdRef: { current: 'tab-1' }, assertSnapshotResourcePixels: vi.fn(),
      compositorRef: { current: { readCompositePixelsSrgb, readLayerPixelsSrgb, readMaskPixelsSrgb: vi.fn() } } as never, documentTabsRef: { current: [] },
      documentFileHandlesRef: { current: new Map() }, fileInputRef: { current: null }, filePickerModeRef: { current: 'open' }, importProjectArchiveFile: vi.fn(),
      isOpenable: () => true, isOpenableName: () => true, isPhotoshop: () => false, isProjectArchive: () => false,
      librarySnapshotIdentityMatches: (live, expected) => live === expected, openImage: vi.fn(), openOpenRaster: vi.fn(), openPhotoshop: vi.fn(), openProject: vi.fn(), pendingHandlesRef: { current: new Map() },
      latestRecentCaptureTokensRef: { current: new Map() }, activeRecentCaptureTokensRef: { current: new Set() }, recentCapturePredecessorsRef: { current: new WeakMap() }, recentCaptureStatesRef: { current: new Map() },
      remapImportedProjectIds: (document) => ({ document, sourceLayerIdByRuntimeId: new Map() }), runAsNewDocumentTab: vi.fn().mockResolvedValue(true), setLoadedDocument: vi.fn(), showToast: vi.fn(),
      snapshotRgbaToMask: () => new Float32Array(), withTransientDocumentLease: vi.fn(),
    }));
    try {
      await expect(result.current.captureLibrarySnapshot('editable', photo.id)).rejects.toThrow(FULL_RESOLUTION_COPY.failed);
      expect(readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(readLayerPixelsSrgb).not.toHaveBeenCalled();
    } finally { forgetFullResolutionUpgrade(photo.id); }
  });
});

describe('saving to a file chosen in the browser Save dialog', () => {
  const picker = vi.fn();
  const named = (name: string) => Object.assign(new Error(name), { name });

  function chosenFile(name = 'chosen.gimpshop') {
    const write = vi.fn().mockResolvedValue(undefined);
    const close = vi.fn().mockResolvedValue(undefined);
    const createWritable = vi.fn().mockResolvedValue({ write, close, abort: vi.fn().mockResolvedValue(undefined) });
    return { write, close, createWritable,
      handle: { kind: 'file', name, queryPermission: vi.fn().mockResolvedValue('granted'), createWritable } as unknown as FileSystemFileHandle };
  }

  function mount() {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Poster'), { dirty: true });
    const document = useEditorStore.getState().document!;
    useDocumentTabsStore.getState().publish([sessionTab('source', useEditorStore.getState().captureDocumentSession())], 'source');
    const ports = { ...lifecyclePorts(document, vi.fn()), pendingHandlesRef: { current: new Map<object, { handle: FileSystemFileHandle }>() } };
    ports.compositorRef.current = { readLayerPixelsSrgb: vi.fn(), readMaskPixelsSrgb: vi.fn() } as never;
    return { document, ports, ...renderHook(() => useDocumentLifecycle(ports)) };
  }

  beforeEach(() => {
    resetTabAndEditorStores();
    picker.mockReset();
    vi.mocked(createGimpshopArchive).mockReset().mockResolvedValue(new Uint8Array([1, 2, 3]));
    vi.mocked(downloadBlob).mockClear();
    Object.assign(window, { showSaveFilePicker: picker });
  });
  afterEach(() => {
    delete (window as { showSaveFilePicker?: unknown }).showSaveFilePicker;
    releaseRecoveryCopy('source', 'file-lost');
    releaseRecoveryCopy('b', 'file-lost');
    detachedProjectPhotos.clear();
  });

  it('writes the chosen file, clears the unsaved mark and saves in place next time', async () => {
    const file = chosenFile();
    picker.mockResolvedValue(file.handle);
    const { document, ports, result } = mount();

    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(file.write).toHaveBeenCalledOnce();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(useEditorStore.getState()).toMatchObject({ dirty: false, savedProjectName: 'chosen.gimpshop' });
    expect(ports.documentFileHandlesRef.current.get('source')).toBe(file.handle);
    expect([...ports.pendingHandlesRef!.current.values()]).toEqual([{ handle: file.handle }]);

    useEditorStore.getState().commitDocumentChange('Rename', document, { ...document, name: 'Edited' });
    expect(useEditorStore.getState().dirty).toBe(true);
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(picker).toHaveBeenCalledOnce();
    expect(file.write).toHaveBeenCalledTimes(2);
  });

  it('moves Save As from the opened file to the chosen one', async () => {
    const opened = chosenFile('opened.gimpshop');
    const file = chosenFile();
    picker.mockResolvedValue(file.handle);
    const { document, ports, result } = mount();
    ports.documentFileHandlesRef.current.set('source', opened.handle);
    ports.documentFileHandleDocumentsRef.current.set('source', document);

    await expect(result.current.saveProject('copy.gimpshop')).resolves.toBe(true);
    expect(picker).toHaveBeenCalledWith(expect.objectContaining({ suggestedName: 'copy.gimpshop' }));
    expect(opened.createWritable).not.toHaveBeenCalled();
    expect(ports.documentFileHandlesRef.current.get('source')).toBe(file.handle);
  });

  it('stays quiet and unsaved when the dialog is cancelled, keeping the opened file', async () => {
    const opened = chosenFile('opened.gimpshop');
    picker.mockRejectedValue(named('AbortError'));
    const { document, ports, result } = mount();
    ports.documentFileHandlesRef.current.set('source', opened.handle);
    ports.documentFileHandleDocumentsRef.current.set('source', document);
    const onRefusal = vi.fn();
    const onOutcome = vi.fn();

    await expect(result.current.saveProject('copy.gimpshop', undefined, onRefusal, onOutcome)).resolves.toBe(false);
    expect(ports.showToast).not.toHaveBeenCalled();
    expect(onRefusal).not.toHaveBeenCalled();
    expect(onOutcome).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(opened.createWritable).not.toHaveBeenCalled();
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(ports.documentFileHandlesRef.current.get('source')).toBe(opened.handle);
    expect(ports.saveInFlightRef.current.size).toBe(0);
    expect(ports.tabOperationBusyRef.current).toBe(false);
  });

  it('never asks for a file when the project cannot be prepared', async () => {
    vi.mocked(createGimpshopArchive).mockRejectedValue(new Error('out of memory'));
    const { result } = mount();

    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(picker).not.toHaveBeenCalled();
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('stays unsaved and unbound when the chosen file cannot be written', async () => {
    const file = chosenFile();
    file.write.mockRejectedValue(new Error('disk full'));
    picker.mockResolvedValue(file.handle);
    const { ports, result } = mount();

    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(file.close).not.toHaveBeenCalled();
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
    expect(ports.showToast).toHaveBeenCalledWith(...failureNotice('Could not write “chosen.gimpshop”. The file you chose may now be empty. Your work is still open and unsaved. Check available disk space, then save again or choose another place.'));
  });

  it('keeps the finished file for a fresh click when the first one expired', async () => {
    const file = chosenFile();
    picker.mockRejectedValueOnce(named('SecurityError')).mockResolvedValueOnce(file.handle);
    const { result } = mount();
    const onRefusal = vi.fn();

    await expect(result.current.saveProject(undefined, undefined, onRefusal)).resolves.toBe(false);
    expect(onRefusal).toHaveBeenCalledWith(expect.stringContaining('is ready. Save again to choose where to keep it.'));
    expect(downloadBlob).not.toHaveBeenCalled();
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(createGimpshopArchive).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('prepares the file again when the document changed after the expired click', async () => {
    picker.mockRejectedValueOnce(named('SecurityError')).mockResolvedValueOnce(chosenFile().handle);
    const { document, result } = mount();

    await expect(result.current.saveProject()).resolves.toBe(false);
    useEditorStore.getState().commitDocumentChange('Rename', document, { ...document, name: 'Edited' });
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(createGimpshopArchive).toHaveBeenCalledTimes(2);
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('downloads when the browser refuses even a fresh click', async () => {
    picker.mockRejectedValue(named('SecurityError'));
    const { result } = mount();

    await expect(result.current.saveProject()).resolves.toBe(false);
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(downloadBlob).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('closes the tab after Save a Copy reaches the chosen file, and asks again after a cancel', async () => {
    const file = chosenFile();
    picker.mockRejectedValueOnce(named('AbortError')).mockResolvedValueOnce(file.handle);
    const { ports, result } = mount();
    const requests: CloseDocumentRequest[] = [];
    ports.setCloseDocumentRequest = (request) => {
      if (!request) return;
      requests.push(request);
      request.resolve(requests.length > 2 ? 'cancel' : 'save-copy');
    };
    const { result: closing } = renderHook(() => useDocumentLifecycle(ports));
    void result;

    await closing.current.closeDocumentTab('source');
    expect(requests).toHaveLength(2);
    expect(requests[1]!.feedback).toBeUndefined();
    expect(file.write).toHaveBeenCalledOnce();
    expect(useDocumentTabsStore.getState().tabs.some((tab) => tab.id === 'source')).toBe(false);
  });

  it('leaves no save attempt behind after a cancel', async () => {
    picker.mockRejectedValue(named('AbortError'));
    const { document, result } = mount();
    const { result: feedback } = renderHook(() => useProjectSaveFeedback({ activeDocumentTabId: 'source', document,
      nativeSave: result.current.saveProject, readDestination: result.current.readProjectSaveDestination }));

    const saving = feedback.current.save();
    expect(feedback.current.readAttempt()?.pending).toBe(true);
    await expect(saving).resolves.toBe(false);
    expect(feedback.current.readAttempt()).toBeNull();
  });

  it('reports an inactive tab opened from a file via readProjectSaveDestination(tabId)', () => {
    const { ports, result } = mount();
    const inactiveDoc = createBlankDocument(8, 8, 'Inactive');
    const file = chosenFile('inactive.gates');
    ports.documentTabsRef.current = [
      ...ports.documentTabsRef.current,
      sessionTab('inactive', { ...ports.documentTabsRef.current[0]!.session!, document: inactiveDoc, savedProjectName: 'inactive.gates' }),
    ];
    ports.documentFileHandlesRef.current.set('inactive', file.handle);
    ports.documentFileHandleDocumentsRef.current.set('inactive', inactiveDoc);

    expect(result.current.readProjectSaveDestination().kind).toBe('download');
    expect(result.current.readProjectSaveDestination('inactive')).toMatchObject({
      tabId: 'inactive', documentId: inactiveDoc.id, kind: 'opened-file', openedFileName: 'inactive.gates',
    });
  });

  it('writes a project photo as a separate copy without marking its edits saved', async () => {
    const file = chosenFile();
    picker.mockResolvedValue(file.handle);
    const { document, ports, result } = mount();
    detachedProjectPhotos.set(document.id, { projectName: 'Shop' } as never);

    await expect(result.current.saveProject('copy.gimpshop')).resolves.toBe(true);
    expect(file.write).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
  });

  describe('when another open document uses the same file', () => {
    type Same = (other: FileSystemFileHandle) => Promise<boolean>;
    /** Each pick, open and drop hands out its own handle object, as browsers do. */
    function handleOn(disk: { bytes: number[] }, isSameEntry: Same = async (other) => (other as unknown as { disk: unknown }).disk === disk, write?: () => Promise<void>) {
      return { kind: 'file', name: 'shared.gimpshop', disk, isSameEntry, queryPermission: async () => 'granted',
        getFile: async () => new File([new Uint8Array(disk.bytes)], 'shared.gimpshop', { lastModified: 1 }),
        createWritable: async () => ({ write: write ?? (async (bytes: ArrayBuffer) => { disk.bytes = [...new Uint8Array(bytes)]; }), close: async () => {}, abort: async () => {} }),
      } as unknown as FileSystemFileHandle;
    }
    const tab = (id: string) => useDocumentTabsStore.getState().tabs.find((candidate) => candidate.id === id)!;

    /** Tab `source` (A) is saved to its file; tab `b` is another unsaved document in front. */
    async function twoTabs(first: FileSystemFileHandle) {
      const mounted = mount();
      picker.mockResolvedValueOnce(first);
      vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([65]));
      await expect(mounted.result.current.saveProject()).resolves.toBe(true);
      // One edit undone, so the saved point also sits behind a Redo step.
      const saved = useEditorStore.getState().document!;
      useEditorStore.getState().commitDocumentChange('Rename', saved, { ...saved, name: 'Edited' });
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().dirty).toBe(false);
      const sessionA = useEditorStore.getState().captureDocumentSession();
      const tabA = { ...tab('source'), session: sessionA };
      useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'B'), { dirty: true });
      useDocumentTabsStore.getState().publish([tabA, sessionTab('b', useEditorStore.getState().captureDocumentSession())], 'b');
      vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([66]));
      expect(tab('source').dirty).toBe(false);
      return mounted;
    }

    function expectAReleased(ports: DocumentLifecyclePorts) {
      // Its saved bytes are gone, so Revert must not offer them.
      expect(savedRevertFileFor(tab('source').session!.document!.id)).toBeNull();
      expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
      expect(ports.documentFileHandleDocumentsRef.current.has('source')).toBe(false);
      expect(tab('source')).toMatchObject({ dirty: true, session: { dirty: true } });
      expect(sessionRecovery.recoverySavepointCovers('source', tab('source').session!.document, [])).toBe(false);
    }

    it.each([['first save', undefined], ['Save As', 'copy.gimpshop']])('unbinds and unsaves it after a %s, and it asks before saving again', async (_name, requested) => {
      const disk = { bytes: [] as number[] };
      const { ports, result } = await twoTabs(handleOn(disk));
      picker.mockResolvedValueOnce(handleOn(disk));
      await expect(result.current.saveProject(requested)).resolves.toBe(true);
      expect(disk.bytes).toEqual([66]);
      expectAReleased(ports);
      expect(tab('b').dirty).toBe(false);
      expect(ports.documentFileHandlesRef.current.has('b')).toBe(true);
      expect(ports.showToast).toHaveBeenCalledWith(expect.stringContaining('is unsaved again'), 'info');

      // Back in A: Redo then Undo must not call it saved, and Save asks instead of writing over B.
      useEditorStore.getState().restoreDocumentSession(tab('source').session!);
      useDocumentTabsStore.getState().publish(useDocumentTabsStore.getState().tabs, 'source');
      useEditorStore.getState().redo();
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().dirty).toBe(true);
      const asked = picker.mock.calls.length;
      picker.mockRejectedValueOnce(named('AbortError'));
      await expect(result.current.saveProject()).resolves.toBe(false);
      expect(picker).toHaveBeenCalledTimes(asked + 1);
      expect(disk.bytes).toEqual([66]);
    });

    // 2026-12-25: a file changed by a synced folder was written over without a word.
    it('leaves a file alone that another program changed since the last save, and asks for a place at the next Save', async () => {
      const disk = { bytes: [] as number[] };
      const { ports, result } = mount();
      picker.mockResolvedValueOnce(handleOn(disk));
      vi.mocked(createGimpshopArchive).mockResolvedValue(new Uint8Array([65]));
      await expect(result.current.saveProject()).resolves.toBe(true);
      const saved = useEditorStore.getState().document!;
      useEditorStore.getState().commitDocumentChange('Rename', saved, { ...saved, name: 'Edited' });
      await expect(result.current.saveProject()).resolves.toBe(true);
      disk.bytes = [1, 2, 3];
      await expect(result.current.saveProject()).resolves.toBe(false);
      expect(disk.bytes).toEqual([1, 2, 3]);
      expect(useEditorStore.getState().dirty).toBe(true);
      expect(ports.showToast).toHaveBeenLastCalledWith(expect.stringContaining('changed outside this editor'), 'error', undefined, undefined, expect.anything());
      const asked = picker.mock.calls.length;
      picker.mockRejectedValueOnce(named('AbortError'));
      await expect(result.current.saveProject()).resolves.toBe(false);
      expect(picker).toHaveBeenCalledTimes(asked + 1);
    });

    it('unbinds and unsaves it after Close > Save a Copy', async () => {
      const disk = { bytes: [] as number[] };
      const { ports } = await twoTabs(handleOn(disk));
      picker.mockResolvedValueOnce(handleOn(disk));
      ports.setCloseDocumentRequest = (request) => { request?.resolve('save-copy'); };
      const { result } = renderHook(() => useDocumentLifecycle(ports));
      await result.current.closeDocumentTab('b');
      expect(disk.bytes).toEqual([66]);
      expectAReleased(ports);
    });

    it('unbinds and unsaves it after a plain Save to a file opened or dropped twice', async () => {
      const disk = { bytes: [] as number[] };
      const { ports, result } = await twoTabs(handleOn(disk));
      ports.documentFileHandlesRef.current.set('b', handleOn(disk));
      ports.documentFileHandleDocumentsRef.current.set('b', useEditorStore.getState().document!);
      const asked = picker.mock.calls.length;
      await expect(result.current.saveProject()).resolves.toBe(true);
      expect(picker).toHaveBeenCalledTimes(asked);
      expect(disk.bytes).toEqual([66]);
      expectAReleased(ports);
    });

    it.each([['throws', async () => { throw new Error('unavailable'); }], ['is missing', undefined]])('treats the file as shared when the comparison %s', async (_name, isSameEntry) => {
      const first = handleOn({ bytes: [] }, isSameEntry as Same | undefined);
      if (!isSameEntry) delete (first as { isSameEntry?: unknown }).isSameEntry;
      const { ports, result } = await twoTabs(first);
      picker.mockResolvedValueOnce(handleOn({ bytes: [] }));
      await expect(result.current.saveProject()).resolves.toBe(true);
      expectAReleased(ports);
      expect(ports.showToast).toHaveBeenCalledWith(expect.stringContaining('may be its file'), 'info');
    });

    it('leaves it alone when the file is a different one, and drops the copy made while the dialog was open', async () => {
      const first = handleOn({ bytes: [] });
      const { ports, result } = await twoTabs(first);
      const cleanup = vi.spyOn(sessionRecovery, 'cleanupRecoveryCheckpoint');
      picker.mockImplementationOnce(async () => { expect(recoveryCopyIsHeld('source')).toBe(true); return handleOn({ bytes: [] }); });
      await expect(result.current.saveProject()).resolves.toBe(true);
      expect(ports.documentFileHandlesRef.current.get('source')).toBe(first);
      expect(tab('source').dirty).toBe(false);
      expect(recoveryCopyIsHeld('source')).toBe(false);
      expect(cleanup).toHaveBeenCalledWith('source', null, expect.any(Function));
      cleanup.mockRestore();
    });

    /** What the browser does: the file is empty before the handle arrives. */
    const emptied = (disk: { bytes: number[] }, write?: () => Promise<void>) => async () => { disk.bytes = []; return handleOn(disk, undefined, write); };
    const fail = async () => { throw new Error('disk full'); };

    it.each([
      ['the write fails', fail, 'shared.gimpshop', 'Could not write “shared.gimpshop”. The file you chose may now be empty.'],
      ['the name is refused', undefined, 'photo.psd', 'does not end in .gates'],
    ])('unbinds and unsaves it when %s, and closing it asks first', async (_name, write, name, message) => {
      const disk = { bytes: [] as number[] };
      const { ports, result } = await twoTabs(handleOn(disk));
      picker.mockImplementationOnce(async () => Object.assign(await emptied(disk, write)(), { name }));
      await expect(result.current.saveProject()).resolves.toBe(false);
      expect(disk.bytes).toEqual([]);
      expectAReleased(ports);
      expect(recoveryCopyIsHeld('source')).toBe(true);
      expect(ports.showToast).toHaveBeenCalledWith(...failureNotice(expect.stringContaining(message)));
      const asked = vi.fn();
      ports.setCloseDocumentRequest = (request) => { if (request) { asked(); request.resolve('cancel'); } };
      const { result: closing } = renderHook(() => useDocumentLifecycle(ports));
      await closing.current.closeDocumentTab('source');
      expect(asked).toHaveBeenCalledOnce();
      expect(tab('source')).toBeDefined();
    });

    it('is already unsaved, and being copied for recovery, before the first byte is written', async () => {
      const disk = { bytes: [] as number[] };
      const { ports, result } = await twoTabs(handleOn(disk));
      const copies: boolean[] = [];
      const unregister = registerRecoveryCheckpointWriter(async () => { copies.push(tab('source').dirty); return { ok: true, saved: 1, failed: [] }; });
      const write = vi.fn(async () => { expectAReleased(ports); expect(recoveryCopyIsHeld('source')).toBe(true); });
      picker.mockImplementationOnce(emptied(disk, write));
      await expect(result.current.saveProject()).resolves.toBe(true);
      unregister();
      expect(write).toHaveBeenCalledOnce();
      // Once while the dialog was open, once as soon as the file was chosen.
      expect(copies).toEqual([false, true]);
      // B's write is not A's: A's copy stays until A itself is saved.
      expect(recoveryCopyIsHeld('source')).toBe(true);
    });

    it('marks the saving document unsaved while its own file is rewritten, and saved only when that lands', async () => {
      const disk = { bytes: [] as number[] };
      const { ports, result } = mount();
      picker.mockResolvedValueOnce(handleOn(disk));
      await expect(result.current.saveProject()).resolves.toBe(true);
      expect(useEditorStore.getState().dirty).toBe(false);

      picker.mockImplementationOnce(emptied(disk, fail));
      await expect(result.current.saveProject('shared.gimpshop')).resolves.toBe(false);
      expect(useEditorStore.getState().dirty).toBe(true);
      expect(tab('source').dirty).toBe(true);
      expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
      expect(recoveryCopyIsHeld('source')).toBe(true);

      picker.mockImplementationOnce(emptied(disk));
      await expect(result.current.saveProject()).resolves.toBe(true);
      expect(disk.bytes).toEqual([1, 2, 3]);
      expect(useEditorStore.getState().dirty).toBe(false);
      expect(tab('source').dirty).toBe(false);
      expect(recoveryCopyIsHeld('source')).toBe(false);
    });
  });

  it('keeps an opened file bound and its document saved when the dialog is cancelled', async () => {
    const file = chosenFile();
    picker.mockResolvedValueOnce(file.handle).mockRejectedValueOnce(named('AbortError'));
    const { ports, result } = mount();
    await expect(result.current.saveProject()).resolves.toBe(true);
    await expect(result.current.saveProject('copy.gimpshop')).resolves.toBe(false);
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(ports.documentFileHandlesRef.current.get('source')).toBe(file.handle);
    expect(recoveryCopyIsHeld('source')).toBe(false);
  });

  it('does not call an older file’s saved point saved once a new file holds a later version', async () => {
    const { result } = mount();
    const different = async () => false;
    picker.mockResolvedValueOnce(Object.assign(chosenFile('first.gimpshop').handle, { isSameEntry: different }));
    await expect(result.current.saveProject()).resolves.toBe(true);
    const first = useEditorStore.getState().document!;
    useEditorStore.getState().commitDocumentChange('Edit', first, { ...first, name: 'Second' });
    const second = useEditorStore.getState().document!;
    picker.mockImplementationOnce(async () => {
      useEditorStore.getState().commitDocumentChange('Ask result', second, { ...second, name: 'Third' });
      return chosenFile('second.gimpshop').handle;
    });
    await expect(result.current.saveProject('second.gimpshop')).resolves.toBe(false);
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document!.name).toBe('Poster');
    expect(useEditorStore.getState().dirty).toBe(true);
  });

  it('says the file was saved when a tab change outlasts the wait after the write', async () => {
    const file = chosenFile();
    picker.mockResolvedValue(file.handle);
    const { ports, result } = mount();
    const onOutcome = vi.fn();
    const realTimeout = globalThis.setTimeout;
    const quick = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((run: () => void) => realTimeout(run, 0)) as never);
    file.close.mockImplementation(async () => { ports.tabOperationBusyRef.current = true; });
    const token = { current: null as unknown };
    file.write.mockImplementation(async () => { token.current = useEditorStore.getState().acquireDocumentTransition(); });
    try { await expect(result.current.saveProject(undefined, undefined, undefined, onOutcome)).resolves.toBe(false); }
    finally { quick.mockRestore(); useEditorStore.getState().releaseDocumentTransition(token.current as never); ports.tabOperationBusyRef.current = false; }
    expect(onOutcome).toHaveBeenCalledWith(expect.objectContaining({ delivery: 'on-disk' }));
    expect(ports.showToast).toHaveBeenCalledWith(expect.stringContaining('Saved on disk “chosen.gimpshop”'), 'info');
    expect(ports.showToast).not.toHaveBeenCalledWith(expect.anything(), 'error');
  });

  it('lets a result that finishes behind the dialog land, and keeps the document unsaved', async () => {
    const file = chosenFile();
    const { document, ports, result } = mount();
    picker.mockImplementationOnce(async () => {
      expect(useDocumentTabsStore.getState().busy).toBe(false);
      useEditorStore.getState().commitDocumentChange('Ask result', document, { ...document, name: 'Enlarged' });
      return file.handle;
    });

    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(useEditorStore.getState()).toMatchObject({ dirty: true, document: { name: 'Enlarged' } });
    expect(file.write).toHaveBeenCalledOnce();
    // The next Save adds the result to the same file without asking.
    expect(ports.documentFileHandlesRef.current.get('source')).toBe(file.handle);
    await expect(result.current.saveProject()).resolves.toBe(true);
    expect(picker).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('writes nothing to a chosen name that is not a project file', async () => {
    const file = chosenFile('photo.psd');
    picker.mockResolvedValue(file.handle);
    const { ports, result } = mount();

    await expect(result.current.saveProject()).resolves.toBe(false);
    expect(file.createWritable).not.toHaveBeenCalled();
    expect(downloadBlob).not.toHaveBeenCalled();
    expect(useEditorStore.getState().dirty).toBe(true);
    expect(ports.documentFileHandlesRef.current.has('source')).toBe(false);
    expect(ports.showToast).toHaveBeenCalledWith(...failureNotice('“photo.psd” does not end in .gates, so the project was not saved there. The file you chose may now be empty. Your work is still open and unsaved. Save again with a name that ends in .gates.'));
  });
});
