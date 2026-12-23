// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useNoticesOnScreen } from '@/test/noticesOnScreen';
import { installRecoveredDocument } from '@/ui/canvas/recoverySessionView';

import { useDocumentIO, useDocumentLifecycle, type DocumentIOPorts, type DocumentLifecyclePorts } from './useDocumentIO';

const mocks = vi.hoisted(() => ({ parseNative: vi.fn(), loadProjectDocuments: vi.fn() }));
vi.mock('@/lib/project/gimpshop', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/project/gimpshop')>(), parseGimpshopProject: mocks.parseNative, projectAssetBlob: () => new Blob(),
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({ loadProjectDocuments: mocks.loadProjectDocuments }));

const SIZE = { width: 3, height: 2 };
const photo = (id: string, lost: boolean): Document => createDocument({ id, name: id, ...SIZE, activeLayerId: `${id}-layer`, layers: [{
  ...createRasterLayer({ id: `${id}-layer`, name: 'Photo', ...SIZE }),
  effects: lost ? [{ ...createNewAdjustmentNode('exposure'), enabled: false, disabledReason: 'missing-area' }] : [],
}] });

const compositor = {
  caps: { maxTextureSize: 4096 }, uploadPixelsToLayer: vi.fn(), uploadImageToLayer: vi.fn(), clearLayer: vi.fn(), invalidate: vi.fn(), disposeLayerResource: vi.fn(),
  resources: { disposeAll: vi.fn(), createLayerSourceTexture: vi.fn(), ensureLayerSourceTexture: vi.fn(), updateSelectionTexture: vi.fn(), uploadMaskDataTopDown: vi.fn() },
};
const ref = <T,>(current: T) => ({ current });
const remapImportedProjectIds = (document: Document) => ({ document, sourceLayerIdByRuntimeId: new Map(document.layers.map(({ id }) => [id, id])) });

/** The open actions with the notice function a person sees the result of. */
function mount() {
  return renderHook(() => {
    const { showToast, cards } = useNoticesOnScreen();
    const shared = {
      showToast, remapImportedProjectIds, activeDocumentTabIdRef: ref('source'), compositorRef: ref(compositor), captureRecentAssetRef: ref(vi.fn()),
      documentTabsRef: ref([]), documentFileHandlesRef: ref(new Map()), fileInputRef: ref(null), filePickerModeRef: ref('open'), latestRecentCaptureTokensRef: ref(new Map()),
      activeRecentCaptureTokensRef: ref(new Set()), recentCapturePredecessorsRef: ref(new WeakMap()), recentCaptureStatesRef: ref(new Map()), isPhotoshop: () => false,
    };
    const lifecycle = useDocumentLifecycle({
      ...shared, document: null, closeLoadedProjectLayers: vi.fn(), confirmDiscardIfNeeded: async () => true, deferHeavyWorkRef: ref(new Set()), dirtyRef: ref(false),
      documentFileHandleDocumentsRef: ref(new Map()), saveInFlightRef: ref(new Set()), inlineTextEditRef: ref(null), interactionRef: ref(null), liquifyRef: ref(null),
      moveRef: ref(null), cloneRef: ref(null), strokeRef: ref(null), activeSpatialContentAwareFillLeaseRef: ref(null), activeSpatialDocumentIsolationRef: ref(null),
      normalizeProjectFileName: (name: string) => name, setCloseDocumentRequest: vi.fn(), sourceDocumentDraftIsActive: () => false, sourceDocumentEditIsActive: () => false,
      tabOperationBusyRef: ref(false), tabTransitionRef: ref(false),
    } as unknown as DocumentLifecyclePorts);
    const io = useDocumentIO({
      ...shared, assertSnapshotResourcePixels: vi.fn(), setLoadedDocument: lifecycle.setLoadedDocument, pendingHandlesRef: ref(new Map()),
      runAsNewDocumentTab: async (_title: string, open: (token: never) => Promise<unknown>) => { await open(undefined as never); return true; },
    } as unknown as DocumentIOPorts);
    return { cards, showToast, lifecycle, io };
  });
}
type Mounted = ReturnType<typeof mount>['result']['current'];

const ROUTES: Record<string, (editor: Mounted, document: Document) => Promise<unknown>> = {
  'a project file': async (editor, document) => {
    mocks.parseNative.mockResolvedValueOnce({ document, viewport: { zoom: 1, panX: 0, panY: 0 }, savedSelections: [],
      manifest: { version: 9, layers: document.layers.map(({ id }) => ({ id, rasterAsset: 'image' })), document: { selection: null } } });
    const transitionToken = useEditorStore.getState().acquireDocumentTransition();
    try {
      await editor.lifecycle.openProject(new File(['x'], 'photo.gimpshop'), { rememberRecent: false, transitionToken });
    } finally {
      useEditorStore.getState().releaseDocumentTransition(transitionToken);
    }
  },
  'a photo from Projects': (editor, document) => {
    mocks.loadProjectDocuments.mockResolvedValue({
      loadProjectDocumentSnapshotHeader: async () => ({ document, fidelity: 'editable', layerSourceResourceIds: new Map(document.layers.map(({ id }) => [id, id])), layerMaskResourceIds: new Map() }),
      loadProjectDocumentSnapshotResource: async () => ({ ...SIZE, data: new Uint8Array(24) }),
    });
    return editor.io.openLibrarySnapshotInTab('tile', 'Photo');
  },
  'a recovery copy': async (editor, document) => {
    installRecoveredDocument(document, { dirty: true, savedProjectName: null }, { install: editor.lifecycle.setLoadedDocument, link: vi.fn(), showToast: editor.showToast });
  },
};

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', async () => ({ ...SIZE, close: vi.fn() }));
  useEditorStore.getState().setDocument(photo('before', false));
});
afterEach(() => { vi.unstubAllGlobals(); useEditorStore.getState().setDocument(null); });

it.each(Object.entries(ROUTES))('opening %s with an adjustment that lost its area shows a card that says so', async (_name, open) => {
  const { result } = mount();
  await act(async () => { await open(result.current, photo('lost', true)); });
  expect(useEditorStore.getState().document!.id).toBe('lost');
  expect(result.current.cards.filter(({ tone }) => tone === 'error')).toHaveLength(1);

  await act(async () => { await open(result.current, photo('whole', false)); });
  expect(useEditorStore.getState().document!.id).toBe('whole');
  expect(result.current.cards.filter(({ tone }) => tone === 'error')).toEqual([]);
});
