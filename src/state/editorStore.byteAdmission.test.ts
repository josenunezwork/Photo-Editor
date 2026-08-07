import { beforeEach, describe, expect, it, vi } from 'vitest';

import { DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/documentTabs';
import { createDocument, type Document } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge } from './editorStore';

function createResourceBridgeMock(overrides: Partial<LayerResourceBridge> = {}): LayerResourceBridge {
  return {
    applyCoverage: () => {},
    applyCoverageRegion: () => {},
    applyDisplacementWarp: () => {},
    applyImage: () => {},
    applyMask: () => {},
    captureCompositeSample: () => null,
    captureHistogram: () => null,
    clearLayer: () => {},
    copyLayer: () => {},
    copyMask: () => {},
    createLayer: () => {},
    createMask: () => {},
    deleteMask: () => {},
    disposeBackup: () => {},
    disposeLayer: () => {},
    duplicateLayer: () => {},
    flipLayer: () => {},
    getPerfStats: () => null,
    invalidateEffectCache: () => {},
    invalidateEffectCaches: () => {},
    replaceLayer: () => {},
    replaceMask: () => {},
    resampleDrawable: () => {},
    restoreLayer: () => {},
    restoreMask: () => {},
    rotateLayer: () => {},
    runBenchmark: () => null,
    uploadMask: () => {},
    ...overrides,
  };
}

/** Single raster at 16,384×8,192 retains exactly the 1 GiB session ceiling (8 B/px). */
function atCeilingDocument(): Document {
  const layer = createRasterLayer({ name: 'Ceiling pixels', width: 16384, height: 8192 });

  return createDocument({ name: 'At ceiling', width: 16384, height: 8192, layers: [layer] });
}

/** Masked group retains 12 B/px of the document size, so Canvas Size growth grows bytes. */
function maskedGroupDocument(width: number, height: number): Document {
  const group = createGroupLayer({ name: 'Masked group', width, height, hasMask: true });

  return createDocument({ name: 'Masked group doc', width, height, layers: [group] });
}

function smallDocument(): Document {
  const layer = createRasterLayer({ name: 'Small pixels', width: 100, height: 100 });

  return createDocument({ name: 'Small', width: 100, height: 100, layers: [layer] });
}

function installDocument(document: Document): Document {
  useEditorStore.getState().setDocument(document);
  const installed = useEditorStore.getState().document;

  if (!installed) {
    throw new Error('fixture document did not install');
  }

  return installed;
}

function currentWarning() {
  return useEditorStore.getState().documentByteAdmissionWarning;
}

beforeEach(() => {
  useEditorStore.setState({
    resourceBridge: null,
    historyMemoryWarning: null,
    documentByteAdmissionWarning: null,
    automationIsolationQuarantine: null,
  });
  useEditorStore.getState().setDocument(null);
});

describe('editorStore byte admission on geometry/creation actions', () => {
  it('refuses Add Layer at the ceiling before any bridge call or history entry', () => {
    const createLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createLayer }));
    const before = installDocument(atCeilingDocument());
    expect(estimateDocumentRetainedBytes(before)).toBe(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayer();

    expect(createLayer).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyDepth);
    expect(useEditorStore.getState().document).toBe(before);
    const warning = currentWarning();
    expect(warning?.message).toContain('in-session safety limit');

    // A second refused press publishes a fresh warning id — one per gesture.
    useEditorStore.getState().addLayer();
    expect(currentWarning()?.id).toBe((warning?.id ?? 0) + 1);
  });

  it('admits Add Layer below the ceiling and proceeds through the bridge', () => {
    const createLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createLayer }));
    const before = installDocument(smallDocument());

    useEditorStore.getState().addLayer();

    expect(createLayer).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document).not.toBe(before);
    expect(useEditorStore.getState().history.undoStack.length).toBe(1);
    expect(currentWarning()).toBeNull();
  });

  it('refuses Duplicate Layer at the ceiling before any duplicateLayer bridge call', () => {
    const duplicateLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ duplicateLayer }));
    const before = installDocument(atCeilingDocument());
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().duplicateActiveLayer();

    expect(duplicateLayer).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyDepth);
    expect(useEditorStore.getState().document).toBe(before);
    expect(currentWarning()).not.toBeNull();
  });

  it('admits Duplicate Layer below the ceiling', () => {
    const duplicateLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ duplicateLayer }));
    installDocument(smallDocument());

    useEditorStore.getState().duplicateActiveLayer();

    expect(duplicateLayer).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().history.undoStack.length).toBe(1);
    expect(currentWarning()).toBeNull();
  });

  it('refuses Add Layer Mask at the ceiling before createMask allocates', () => {
    const createMask = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createMask }));
    const before = installDocument(atCeilingDocument());
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().addLayerMask('white');

    expect(createMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyDepth);
    expect(useEditorStore.getState().document).toBe(before);
    expect(currentWarning()).not.toBeNull();
  });

  it('admits Add Layer Mask below the ceiling', () => {
    const createMask = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createMask }));
    installDocument(smallDocument());

    useEditorStore.getState().addLayerMask('white');

    expect(createMask).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document?.layers[0]?.hasMask).toBe(true);
    expect(currentWarning()).toBeNull();
  });

  it('refuses Canvas Size growth that would land the masked model over the ceiling', () => {
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const before = installDocument(maskedGroupDocument(8192, 8192));
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().resizeCanvas(16384, 8192);

    expect(useEditorStore.getState().history.undoStack.length).toBe(historyDepth);
    expect(useEditorStore.getState().document).toBe(before);
    expect(currentWarning()?.message).toContain('in-session safety limit');
  });

  it('admits a shrinking Canvas Size on an already-over-ceiling document', () => {
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const before = installDocument(maskedGroupDocument(16384, 16384));
    expect(estimateDocumentRetainedBytes(before)).toBeGreaterThan(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);

    useEditorStore.getState().resizeCanvas(8192, 8192);

    expect(useEditorStore.getState().document?.width).toBe(8192);
    expect(useEditorStore.getState().history.undoStack.length).toBe(1);
    expect(currentWarning()).toBeNull();
  });

  it('clears the warning through its dismiss action and on document load', () => {
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    installDocument(atCeilingDocument());

    useEditorStore.getState().addLayer();
    expect(currentWarning()).not.toBeNull();
    useEditorStore.getState().dismissDocumentByteAdmissionWarning();
    expect(currentWarning()).toBeNull();

    useEditorStore.getState().addLayer();
    expect(currentWarning()).not.toBeNull();
    useEditorStore.getState().setDocument(smallDocument());
    expect(currentWarning()).toBeNull();
  });
});
