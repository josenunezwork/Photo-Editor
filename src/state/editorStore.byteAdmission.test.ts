import { beforeEach, describe, expect, it, vi } from 'vitest';

import { admitPredictedDocumentByteGrowth, DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { autoEnhanceHistogramRefusalMessage } from '@/lib/shell/autoEnhanceCopy';
import { estimateDocumentRetainedBytes, estimateDocumentSessionBytes, historyBilledLiveSelectionBytes } from '@/lib/document/documentTabs';
import { createDocument, type Document } from '@/model/Document';
import type { HistogramData } from '@/model/Histogram';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge } from './editorStore';
import { createHistoryState } from './history';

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

  it('routes Canvas Size growth through the checked geometry host, whose planned prediction refuses the ceiling breach', () => {
    const executeManualDocumentGeometry = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ executeManualDocumentGeometry }));
    const before = installDocument(maskedGroupDocument(8192, 8192));
    const historyDepth = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().resizeCanvas(16384, 8192);

    expect(executeManualDocumentGeometry).toHaveBeenCalledWith({ kind: 'resize-canvas', width: 16384, height: 8192, anchor: 'top-left' });
    expect(useEditorStore.getState().history.undoStack.length).toBe(historyDepth);
    expect(useEditorStore.getState().document).toBe(before);
    expect(currentWarning()).toBeNull();

    const plan = planDocumentGeometry(before, { kind: 'resize-canvas', width: 16384, height: 8192, anchor: 'top-left' });
    expect(plan.kind).toBe('planned');
    if (plan.kind !== 'planned') throw new Error('fixture Canvas Size plan was unexpectedly unavailable');
    expect(admitPredictedDocumentByteGrowth({
      beforeDocument: before,
      predictedAfterRetainedBytes: plan.predictedRetainedBytes,
      historyBytes: useEditorStore.getState().history.estimatedMemoryBytes,
      additionalCommandHistoryBytes: 0,
    }).admitted).toBe(false);
  });

  it('routes a shrinking Canvas Size through the checked geometry host, whose planned prediction admits an over-ceiling predecessor', () => {
    const executeManualDocumentGeometry = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ executeManualDocumentGeometry }));
    const before = installDocument(maskedGroupDocument(16384, 16384));
    expect(estimateDocumentRetainedBytes(before)).toBeGreaterThan(DOCUMENT_BYTE_ADMISSION_CEILING_BYTES);

    useEditorStore.getState().resizeCanvas(8192, 8192);

    expect(executeManualDocumentGeometry).toHaveBeenCalledWith({ kind: 'resize-canvas', width: 8192, height: 8192, anchor: 'top-left' });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
    expect(currentWarning()).toBeNull();

    const plan = planDocumentGeometry(before, { kind: 'resize-canvas', width: 8192, height: 8192, anchor: 'top-left' });
    expect(plan.kind).toBe('planned');
    if (plan.kind !== 'planned') throw new Error('fixture Canvas Size plan was unexpectedly unavailable');
    expect(admitPredictedDocumentByteGrowth({
      beforeDocument: before,
      predictedAfterRetainedBytes: plan.predictedRetainedBytes,
      historyBytes: 0,
      additionalCommandHistoryBytes: 0,
    })).toEqual({ admitted: true });
  });

  it('leaves manual Canvas Size unchanged when no checked geometry host is installed', () => {
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock());
    const before = installDocument(smallDocument());

    useEditorStore.getState().resizeCanvas(200, 100);

    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack.length).toBe(0);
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

const AUTO_ENHANCE_ACTIONS = [
  ['Auto Levels', 'applyAutoLevels', 'levels'],
  ['Auto Color', 'applyAutoColor', 'levels'],
  ['Auto Contrast', 'applyAutoContrast', 'levels'],
  ['Auto White Balance', 'applyAutoWhiteBalance', 'channel-mixer'],
] as const;

const SAMPLE_HISTOGRAM: HistogramData = {
  bins: 3,
  luminance: new Uint32Array([1, 2, 1]),
  red: new Uint32Array([2, 1, 1]),
  green: new Uint32Array([1, 2, 1]),
  blue: new Uint32Array([1, 1, 2]),
  max: 2,
  sampleCount: 4,
};

describe('editorStore auto-enhance histogram refusals', () => {
  it.each(AUTO_ENHANCE_ACTIONS)(
    '%s publishes a visible refusal instead of silently returning for an adjustment layer',
    (label, action) => {
      const adjustment = createAdjustmentLayer({
        id: 'active-adjustment',
        name: 'Active adjustment',
        width: 100,
        height: 100,
        effects: [],
      });
      installDocument(createDocument({
        id: 'auto-enhance-adjustment',
        name: 'Auto enhance adjustment',
        width: 100,
        height: 100,
        layers: [adjustment],
        activeLayerId: adjustment.id,
      }));
      const captureHistogram = vi.fn(() => null);
      useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ captureHistogram }));
      const before = useEditorStore.getState().document;
      const historyDepth = useEditorStore.getState().history.undoStack.length;

      useEditorStore.getState()[action]();

      expect(captureHistogram).toHaveBeenCalledWith(adjustment);
      expect(currentWarning()).not.toBeNull();
      expect(currentWarning()?.message).toBe(
        autoEnhanceHistogramRefusalMessage(label, 'adjustment', 'unavailable'),
      );
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(historyDepth);
      expect(useEditorStore.getState().document?.layers[0]?.effects).toHaveLength(0);
    },
  );

  it('publishes a visible refusal for a raster layer with no sampled pixels', () => {
    useEditorStore.getState().newDocument(100, 100, 'transparent');
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
      captureHistogram: () => ({
        bins: 3,
        luminance: new Uint32Array(3),
        red: new Uint32Array(3),
        green: new Uint32Array(3),
        blue: new Uint32Array(3),
        max: 0,
        sampleCount: 0,
      }),
    }));
    const before = useEditorStore.getState().document;

    useEditorStore.getState().applyAutoContrast();

    expect(currentWarning()).not.toBeNull();
    expect(currentWarning()?.message).toBe(
      autoEnhanceHistogramRefusalMessage('Auto Contrast', 'raster', 'empty'),
    );
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it.each(AUTO_ENHANCE_ACTIONS)(
    '%s still appends an editable node when a raster histogram is available',
    (label, action, expectedType) => {
      useEditorStore.getState().newDocument(100, 100, 'transparent');
      useEditorStore.getState().setResourceBridge(createResourceBridgeMock({
        captureHistogram: () => SAMPLE_HISTOGRAM,
      }));

      useEditorStore.getState()[action]();

      const activeLayerId = useEditorStore.getState().document?.activeLayerId;
      const layer = useEditorStore.getState().document?.layers.find((candidate) => candidate.id === activeLayerId);
      const undoStack = useEditorStore.getState().history.undoStack;
      expect(layer?.effects).toHaveLength(1);
      expect(layer?.effects[0]?.type).toBe(expectedType);
      expect(undoStack[undoStack.length - 1]?.label).toBe(label);
      expect(currentWarning()).toBeNull();
    },
  );
});

describe('the live selection mask is charged once beside history', () => {
  /** 24 MP product photo: 6000×4000. */
  const W = 6000;
  const H = 4000;
  const MASK = W * H * 4;

  it('admits Duplicate Layer after a typical 24 MP session of selections and adjustments', () => {
    const duplicateLayer = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ duplicateLayer }));
    const layer = createRasterLayer({ name: 'Photo', width: W, height: H });
    installDocument(createDocument({ name: 'Product 24 MP', width: W, height: H, layers: [layer] }));
    useEditorStore.setState({ history: createHistoryState(2000, 1024 ** 3) });
    const store = () => useEditorStore.getState();

    store().selectAll();
    store().invertSelection();
    store().invertSelection();
    store().invertSelection();
    store().addEffectToActiveLayer('levels');
    store().addEffectToActiveLayer('curves');

    const { document, history } = store();
    if (!document) throw new Error('document missing');
    // History holds four distinct masks: the live selection, and three older ones
    // kept as 8-bit snapshots (one byte per pixel, selectionMask8.ts).
    expect(history.estimatedMemoryBytes).toBe(MASK + 3 * (W * H));
    expect(historyBilledLiveSelectionBytes(history, document)).toBe(MASK);
    const session = { ...store(), document, history } as unknown as Parameters<typeof estimateDocumentSessionBytes>[0];
    // Before the fix this summed to history + document, charging the live mask twice.
    expect(estimateDocumentSessionBytes(session)).toBe(history.estimatedMemoryBytes + estimateDocumentRetainedBytes(document) - MASK);

    store().duplicateActiveLayer();

    expect(currentWarning()).toBeNull();
    expect(duplicateLayer).toHaveBeenCalledTimes(1);
  }, 120_000); // Four 96 MB masks: about 25 s on an idle Mac.
});
