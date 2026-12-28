import { beforeEach, describe, expect, it, vi } from 'vitest';

import { admitPredictedDocumentByteGrowth, DOCUMENT_BYTE_ADMISSION_CEILING_BYTES } from '@/lib/document/documentByteAdmission';
import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { autoEnhanceHistogramRefusalMessage } from '@/lib/shell/autoEnhanceCopy';
import { estimateDocumentRetainedBytes, estimateDocumentSessionBytes, historyBilledLiveSelectionBytes } from '@/lib/document/documentTabs';
import { createDocument, type Document, createBlankDocument } from '@/model/Document';
import type { HistogramData } from '@/model/Histogram';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';

import { useEditorStore, type LayerResourceBridge, commandPublishedForDocument } from './editorStore';
import { createHistoryState } from './history';
import { createFullSelection } from '@/model/Selection';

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

/** Three masked groups retain 4 B/px each of the document size, so Canvas Size growth grows bytes. */
function maskedGroupDocument(width: number, height: number): Document {
  const groups = ['One', 'Two', 'Three'].map((name) => createGroupLayer({ name, width, height, hasMask: true }));

  return createDocument({ name: 'Masked group doc', width, height, layers: groups });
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
    expect(warning?.message).toContain('1.0 GB memory limit');

    // A second refused press publishes a fresh warning id — one per gesture.
    useEditorStore.getState().addLayer();
    expect(currentWarning()?.id).toBe((warning?.id ?? 0) + 1);
  });

  it('clears only the oldest steps the refused edit needs, and the edit then works', () => {
    const createLayer = vi.fn();
    const disposeBackup = vi.fn();
    const undone = vi.fn();
    useEditorStore.getState().setResourceBridge(createResourceBridgeMock({ createLayer, disposeBackup }));
    installDocument(smallDocument());
    const step = (label: string, bytes: number) => useEditorStore.getState()
      .commitCompletedResourceCommand(label, () => {}, () => undone(label), [label], bytes);
    step('old', DOCUMENT_BYTE_ADMISSION_CEILING_BYTES / 2);
    step('new', DOCUMENT_BYTE_ADMISSION_CEILING_BYTES / 2);
    const labels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);

    useEditorStore.getState().addLayer();
    expect(createLayer).not.toHaveBeenCalled();
    expect(labels()).toEqual(['old', 'new']);
    expect(disposeBackup).not.toHaveBeenCalled();

    expect(useEditorStore.getState().clearHistoryRoom(currentWarning()!.room!)).toBe(1);
    expect(labels()).toEqual(['new']);
    expect(disposeBackup.mock.calls).toEqual([['old']]);
    useEditorStore.getState().addLayer();
    expect(createLayer).toHaveBeenCalledTimes(1);
    useEditorStore.getState().undo();
    useEditorStore.getState().undo();
    expect(undone.mock.calls).toEqual([['new']]);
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

describe('editorStore.agentResourceRetirement', () => {
  function commitAgentResourceCommand(
    label: string,
    onRetire: (() => void) | undefined,
  ): void {
    const before = useEditorStore.getState().document;
    if (!before) throw new Error('Expected a source document.');

    useEditorStore.getState().commitCompletedDocumentResourceCommand(
      label,
      before,
      { ...before, name: label },
      () => undefined,
      () => undefined,
      undefined,
      0,
      { disposeRetainedSnapshots: onRetire },
    );
  }

  describe('completed Agent resource command retirement', () => {
    beforeEach(() => {
      useEditorStore.getState().setResourceBridge(null);
      useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Agent resource source'));
    });

    it('keeps retained Agent snapshots through commit, undo, and redo, then releases them once on clear', () => {
      const retire = vi.fn();

      commitAgentResourceCommand('Retained Agent edit', retire);
      expect(retire).not.toHaveBeenCalled();

      useEditorStore.getState().undo();
      expect(retire).not.toHaveBeenCalled();

      useEditorStore.getState().redo();
      expect(retire).not.toHaveBeenCalled();

      useEditorStore.getState().clearHistory();
      useEditorStore.getState().clearHistory();
      expect(retire).toHaveBeenCalledOnce();
    });

    it('retires a divergent redo command but leaves the new retained command alive', () => {
      const retiredRedo = vi.fn();
      const retained = vi.fn();

      commitAgentResourceCommand('First Agent edit', retiredRedo);
      useEditorStore.getState().undo();
      commitAgentResourceCommand('Divergent Agent edit', retained);

      expect(retiredRedo).toHaveBeenCalledOnce();
      expect(retained).not.toHaveBeenCalled();

      useEditorStore.getState().clearHistory();
      expect(retiredRedo).toHaveBeenCalledOnce();
      expect(retained).toHaveBeenCalledOnce();
    });

    it('releases retained snapshots when a detached document session is disposed', () => {
      const retire = vi.fn();

      commitAgentResourceCommand('Disposable Agent session edit', retire);
      const session = useEditorStore.getState().captureDocumentSession();
      useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Replacement document'));

      useEditorStore.getState().disposeDocumentSession(session);
      expect(retire).toHaveBeenCalledOnce();
    });

    it('runs backup and retained-snapshot cleanup even when backup cleanup fails', () => {
      const disposeBackup = vi.fn(() => { throw new Error('backup release failed'); });
      const retire = vi.fn();
      useEditorStore.getState().setResourceBridge({ disposeBackup } as unknown as LayerResourceBridge);

      const before = useEditorStore.getState().document;
      if (!before) throw new Error('Expected a source document.');
      useEditorStore.getState().commitCompletedDocumentResourceCommand(
        'Backup plus Agent snapshots',
        before,
        { ...before, name: 'Backup plus Agent snapshots' },
        () => undefined,
        () => undefined,
        ['agent-backup'],
        0,
        { onRetire: retire },
      );

      expect(() => useEditorStore.getState().clearHistory()).toThrow();
      expect(disposeBackup).toHaveBeenCalledWith('agent-backup');
      expect(disposeBackup).toHaveBeenCalledOnce();
      expect(retire).toHaveBeenCalledOnce();
    });
  });
});

describe('editorStore.agentPublication', () => {
  describe('executeCommand publication recovery', () => {
    beforeEach(() => {
      useEditorStore.getState().setResourceBridge(null);
      useEditorStore.getState().setDocument(createBlankDocument(20, 20, 'Publication source'));
    });

    it('refuses a completed command when its exact predecessor was replaced at the same revision', () => {
      const before = useEditorStore.getState().document!;
      const plannedAfter = { ...before, layers: before.layers.map((layer, index) => index === 0 ? { ...layer, opacity: 0.4 } : layer) };
      const replacement = { ...before, layers: [...before.layers] };
      useEditorStore.getState().setDocument(replacement);
      const historyBefore = useEditorStore.getState().history;
      expect(useEditorStore.getState().commitDocumentChange('Exact predecessor fence', before, plannedAfter)).toBeNull();
      expect(useEditorStore.getState().document).toBe(replacement);
      expect(useEditorStore.getState().history).toBe(historyBefore);
    });

    it('publishes one command and its exact witness when a subscriber throws after document publication', () => {
      const retiredDispose = vi.fn();
      const retired = { label: 'Retired redo', do: () => undefined, undo: () => undefined, dispose: retiredDispose };
      useEditorStore.setState({ history: { ...createHistoryState(), redoStack: [retired] } });
      let thrown = false;
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (!thrown && state.document !== previous.document) {
          thrown = true;
          throw new Error('subscriber failed after document publication');
        }
      });

      expect(() => useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Atomic selection')).not.toThrow();
      unsubscribe();

      const state = useEditorStore.getState();
      const command = state.history.undoStack[0];
      expect(state.history.undoStack).toHaveLength(1);
      expect(command?.label).toBe('Atomic selection');
      expect(state.history.redoStack).toEqual([]);
      expect(commandPublishedForDocument(state.document)).toBe(command);
      expect(retiredDispose).toHaveBeenCalledOnce();
    });

    it('keeps the nested-mutation fence when a subscriber catches its rejected follow-up', () => {
      let nestedError: unknown = null;
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (state.document !== previous.document) {
          try {
            useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Rejected nested selection');
          } catch (error) {
            nestedError = error;
          }
        }
      });

      useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Outer selection');
      unsubscribe();

      expect(nestedError).toBeInstanceOf(Error);
      expect((nestedError as Error).message).toContain('undo or redo transition');
      expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Outer selection']);
    });

    it('recovers the outer command when a subscriber propagates a rejected nested mutation', () => {
      let attempted = false;
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (!attempted && state.document !== previous.document) {
          attempted = true;
          useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Rejected nested selection');
        }
      });

      expect(() => useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Outer selection')).not.toThrow();
      unsubscribe();

      const state = useEditorStore.getState();
      expect(attempted).toBe(true);
      expect(state.history.undoStack.map((command) => command.label)).toEqual(['Outer selection']);
      expect(commandPublishedForDocument(state.document)).toBe(state.history.undoStack[0]);
    });

    it('does not turn a direct state substitution into a command witness', () => {
      let substituted = false;
      const unsubscribe = useEditorStore.subscribe((state, previous) => {
        if (!substituted && state.document !== previous.document && state.document) {
          substituted = true;
          useEditorStore.setState({ document: { ...state.document } });
          throw new Error('subscriber substituted the published document');
        }
      });

      expect(() => useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'Substituted selection')).toThrow('subscriber substituted');
      unsubscribe();

      const state = useEditorStore.getState();
      expect(substituted).toBe(true);
      expect(state.history.undoStack).toEqual([]);
      expect(commandPublishedForDocument(state.document)).toBeNull();

      // The failed attempt's local evidence is cleared in finally: a later
      // official publisher starts a fresh history transaction and witness.
      useEditorStore.getState().setSelectionDirect(null, 'Cleanup selection');
      expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Cleanup selection']);
      expect(commandPublishedForDocument(useEditorStore.getState().document)).toBe(useEditorStore.getState().history.undoStack[0]);
    });

    it('leaves document and history untouched when a command fails before publication', () => {
      const before = useEditorStore.getState().document;
      const bridge = {
        createLayer: () => { throw new Error('resource allocation failed'); },
        disposeLayer: () => undefined,
      } as unknown as LayerResourceBridge;
      useEditorStore.getState().setResourceBridge(bridge);

      expect(() => useEditorStore.getState().addLayer()).toThrow('resource allocation failed');

      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toEqual([]);
      expect(commandPublishedForDocument(useEditorStore.getState().document)).toBeNull();
    });

    it('does not let an undo-restored prior witness satisfy a later failed invocation', () => {
      useEditorStore.getState().setSelectionDirect(createFullSelection(20, 20), 'First selection');
      const firstDocument = useEditorStore.getState().document;
      const firstCommand = useEditorStore.getState().history.undoStack[0];
      useEditorStore.getState().undo();
      useEditorStore.getState().redo();

      const bridge = {
        createLayer: () => { throw new Error('second resource allocation failed'); },
        disposeLayer: () => undefined,
      } as unknown as LayerResourceBridge;
      useEditorStore.getState().setResourceBridge(bridge);

      expect(useEditorStore.getState().document).toBe(firstDocument);
      expect(commandPublishedForDocument(firstDocument)).toBe(firstCommand);
      expect(() => useEditorStore.getState().addLayer()).toThrow('second resource allocation failed');
      expect(useEditorStore.getState().document).toBe(firstDocument);
      expect(useEditorStore.getState().history.undoStack).toEqual([firstCommand]);
      expect(commandPublishedForDocument(useEditorStore.getState().document)).toBe(firstCommand);
    });
  });
});
