// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
import { emptyHistogramData } from '@/model/Histogram';
import { createSelectionFromMask } from '@/model/Selection';
import { forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import { HIDDEN_DRAWABLE_EDIT_NOTICE } from '@/ui/canvas/pixelOps/drawableEditCopy';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function bridgeRecorder() {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn<LayerResourceBridge['applyCoverage']>(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    applySelectionCoverage: vi.fn<NonNullable<LayerResourceBridge['applySelectionCoverage']>>(() => true),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function useHarness(showToast: CanvasInteractionPorts['showToast'] = vi.fn()) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state, containerRef, compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: 'move', activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor, showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast, setCursor: editor.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(), inlineTextEdit: null,
    showZoomReadout: vi.fn(), setViewport: editor.setViewport, zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide, deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection, previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange, executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor, recordPickedColor: editor.recordPickedColor, activeRasterLayer: (source) => activeLayerOf(source),
  };
  return useCanvasInteraction(ports);
}

describe('Delete and Backspace selection clear and fill behaviours', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    // The store starts on the Project Hub, where the canvas leaves every key alone;
    // these keys are pressed in the editor.
    useEditorStore.setState({
      hubOpen: false,
      resourceBridge: null,
      foregroundColor: '#ff0000',
      backgroundColor: '#0000ff',
    });
  });

  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
  });

  it.each([
    { key: 'Delete' },
    { key: 'Backspace', altKey: true },
    { key: 'Backspace', metaKey: true },
    { key: 'Backspace', ctrlKey: true },
  ])('refuses a clear or fill on a hidden layer (%j)', (keys) => {
    const bridge = bridgeRecorder();
    const doc = createBlankDocument(8, 8, 'hidden-fill');
    const selectionMask = new Float32Array(64);
    selectionMask[0] = 1;
    useEditorStore.setState({
      document: {
        ...doc,
        layers: doc.layers.map((layer) => ({ ...layer, visible: false })),
        selection: createSelectionFromMask(8, 8, selectionMask),
      },
      resourceBridge: bridge,
    });
    const { history } = useEditorStore.getState();
    const showToast = vi.fn();
    const { unmount } = renderHook(() => useHarness(showToast));
    const event = new KeyboardEvent('keydown', { ...keys, bubbles: true, cancelable: true });

    act(() => { window.dispatchEvent(event); });

    expect(showToast).toHaveBeenCalledExactlyOnceWith(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');
    expect(event.defaultPrevented).toBe(true);
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
  });

  it.each([true, false])('reports a pending full photo before keyboard fills or layer visibility checks (visible: %s)', visible => {
    const bridge = bridgeRecorder();
    bridge.copyLayer.mockImplementation(() => { throw new Error(FULL_RESOLUTION_COPY.pending); });
    const blank = createBlankDocument(8, 8, 'pending-fill');
    const doc = { ...blank, layers: blank.layers.map(layer => ({ ...layer, visible })) };
    useEditorStore.setState({ resourceBridge: bridge, document: doc });
    registerPendingFullResolutionUpgrade(doc.id, new Promise(() => {}));
    const showToast = vi.fn();
    const pageError = vi.fn((event: ErrorEvent) => event.preventDefault());
    const { unmount } = renderHook(() => useHarness(showToast));
    window.addEventListener('error', pageError);
    try {
      const events = [{ altKey: true }, { metaKey: true }].map(modifier =>
        new KeyboardEvent('keydown', { key: 'Backspace', ...modifier, cancelable: true }));
      act(() => { for (const event of events) window.dispatchEvent(event); });
      expect(pageError).not.toHaveBeenCalled();
      expect(events.every(event => event.defaultPrevented)).toBe(true);
      expect(showToast).toHaveBeenCalledTimes(2);
      expect(showToast).toHaveBeenLastCalledWith(FULL_RESOLUTION_COPY.pending, 'info');
      expect(bridge.copyLayer).not.toHaveBeenCalled();
      expect(bridge.applyCoverage).not.toHaveBeenCalled();
      expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    } finally {
      window.removeEventListener('error', pageError);
      unmount();
      forgetFullResolutionUpgrade(doc.id);
    }
  });

  it('clears selected pixels on Delete, fills foreground on Alt+Backspace, and fills background on Cmd+Backspace', () => {
    const bridge = bridgeRecorder();
    const doc = createBlankDocument(8, 8, 'fill-test');
    const selectionMask = new Float32Array(64);
    selectionMask[0] = 1;
    const withSelection = {
      ...doc,
      selection: createSelectionFromMask(8, 8, selectionMask),
    };
    useEditorStore.setState({ resourceBridge: bridge, document: withSelection });
    const { unmount } = renderHook(useHarness);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true }));
    });
    expect(bridge.applySelectionCoverage).toHaveBeenLastCalledWith(
      expect.any(String),
      'layer',
      expect.any(String),
      8,
      8,
      { x: 0, y: 0, w: 1, h: 1 },
      null,
      expect.any(Array),
      true,
    );
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Delete selected pixels');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', altKey: true, bubbles: true, cancelable: true }));
    });
    expect(bridge.applySelectionCoverage).toHaveBeenLastCalledWith(
      expect.any(String),
      'layer',
      expect.any(String),
      8,
      8,
      { x: 0, y: 0, w: 1, h: 1 },
      null,
      [1, 0, 0, 1],
      false,
    );
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Fill with foreground color');

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', metaKey: true, bubbles: true, cancelable: true }));
    });
    expect(bridge.applySelectionCoverage).toHaveBeenLastCalledWith(
      expect.any(String),
      'layer',
      expect.any(String),
      8,
      8,
      { x: 0, y: 0, w: 1, h: 1 },
      null,
      [0, 0, 1, 1],
      false,
    );
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Fill with background color');

    const input = document.createElement('input');
    document.body.appendChild(input);
    act(() => {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', altKey: true, bubbles: true, cancelable: true }));
    });
    expect(bridge.applySelectionCoverage).toHaveBeenCalledTimes(3);
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    input.remove();

    unmount();
  });

  it('with nothing selected, a fill key lays the color over the photo on a layer of its own, as one Undo step', () => {
    const picture = emptyHistogramData();
    for (const levels of [picture.red, picture.green, picture.blue]) { levels[20] = 40; levels[200] = 24; }
    const bridge = { ...bridgeRecorder(), captureHistogram: vi.fn(() => ({ ...picture, sampleCount: 64 })) };
    const photo = createBlankDocument(8, 8, 'fill-over-photo');
    useEditorStore.setState({ document: photo, resourceBridge: bridge });
    const { unmount } = renderHook(useHarness);

    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', altKey: true, bubbles: true, cancelable: true })); });

    const filled = useEditorStore.getState();
    expect(filled.document?.layers).toEqual([photo.layers[0], expect.objectContaining({ id: filled.document?.activeLayerId })]);
    expect(bridge.createLayer).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: filled.document?.activeLayerId }), [1, 0, 0, 1]);
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
    act(() => { filled.undo(); });
    expect(useEditorStore.getState().document?.layers).toEqual(photo.layers);
    unmount();
  });
});
