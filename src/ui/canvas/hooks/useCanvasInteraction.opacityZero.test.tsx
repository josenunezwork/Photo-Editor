// @vitest-environment jsdom
//
// Brush, Bucket and Gradient at 0% opacity paint nothing. Each gesture says why
// with one info toast and still leaves no history entry.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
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
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function event(type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): PointerEvent<HTMLElement> {
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 96, 96);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  return { type, button: 0, buttons: 1, clientX: x, clientY: y, currentTarget: target, pointerId: 7, pointerType: 'mouse', pressure: 0.5, preventDefault: vi.fn() } as unknown as PointerEvent<HTMLElement>;
}

function useHarness(showToast: CanvasInteractionPorts['showToast']) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(Object.assign(document.createElement('div'), {
    setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: vi.fn(() => true),
  }));
  const ports: CanvasInteractionPorts = {
    state, containerRef, compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool, activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor, showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast, setCursor: editor.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(), inlineTextEdit: null,
    showZoomReadout: vi.fn(), setViewport: editor.setViewport, zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide, deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection, previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange, executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor, recordPickedColor: editor.recordPickedColor, activeRasterLayer: (source) => activeLayerOf(source),
  };
  return useCanvasInteraction(ports);
}

const TOOLS = [
  { tool: 'brush', option: 'brushOpacity', gesture: 'drag' },
  { tool: 'bucket', option: 'fillOpacity', gesture: 'click' },
  { tool: 'gradient', option: 'fillOpacity', gesture: 'drag' },
] as const;

describe('zero opacity says why nothing was painted', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ hubOpen: false, resourceBridge: null, viewport: { zoom: 1, panX: 0, panY: 0 }, foregroundColor: '#ff0000', backgroundColor: '#0000ff' });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  async function run(tool: (typeof TOOLS)[number], opacity: number) {
    const bridge = bridgeRecorder();
    useEditorStore.setState({
      activeTool: tool.tool,
      resourceBridge: bridge,
      document: createBlankDocument(96, 96, 'zero-opacity'),
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 8, brushOpacity: opacity, fillOpacity: opacity },
    });
    const showToast = vi.fn();
    const { result, unmount } = renderHook(() => useHarness(showToast));
    const historyBefore = useEditorStore.getState().history.undoStack.length;
    act(() => result.current.onPointerDown(event('pointerdown', 20, 20)));
    if (tool.gesture === 'drag') act(() => result.current.onPointerMove(event('pointermove', 60, 40)));
    act(() => result.current.endPointer(event('pointerup', tool.gesture === 'drag' ? 60 : 20, tool.gesture === 'drag' ? 40 : 20)));
    // Bucket fills settle on a queued promise.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    const historyAfter = useEditorStore.getState().history.undoStack.length;
    unmount();
    return { showToast, historyDelta: historyAfter - historyBefore };
  }

  it.each(TOOLS)('$tool at 0% opacity shows one toast and no history entry', async (tool) => {
    const { showToast, historyDelta } = await run(tool, 0);
    const zeroCalls = showToast.mock.calls.filter((call) => call[0] === toolOptionsBarCopy.zeroOpacityNoPaint);
    expect(zeroCalls).toHaveLength(1);
    expect(zeroCalls[0]?.[1]).toBe('info');
    expect(historyDelta).toBe(0);
  });

  it.each(TOOLS)('$tool at 1% opacity shows no zero-opacity toast', async (tool) => {
    const { showToast } = await run(tool, 1);
    expect(showToast.mock.calls.some((call) => call[0] === toolOptionsBarCopy.zeroOpacityNoPaint)).toBe(false);
  });
});

const RETOUCH = [
  { tool: 'dodgeBurn', option: 'dodgeBurnExposure', copy: /Exposure is 0%/ },
  { tool: 'sponge', option: 'spongeRate', copy: /Rate is 0%/ },
] as const;

describe('zero-strength Dodge/Burn and Sponge change nothing', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ hubOpen: false, resourceBridge: null, viewport: { zoom: 1, panX: 0, panY: 0 } });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  async function stroke(tool: (typeof RETOUCH)[number], strength: number) {
    const bridge = bridgeRecorder();
    useEditorStore.setState({
      activeTool: tool.tool,
      resourceBridge: bridge,
      document: createBlankDocument(96, 96, 'zero-strength'),
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 8, brushOpacity: 100, [tool.option]: strength },
    });
    const showToast = vi.fn();
    const { result, unmount } = renderHook(() => useHarness(showToast));
    const historyBefore = useEditorStore.getState().history.undoStack.length;
    act(() => result.current.onPointerDown(event('pointerdown', 20, 20)));
    act(() => result.current.onPointerMove(event('pointermove', 60, 40)));
    act(() => result.current.endPointer(event('pointerup', 60, 40)));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
    const historyDelta = useEditorStore.getState().history.undoStack.length - historyBefore;
    unmount();
    return { bridge, showToast, historyDelta };
  }

  it.each(RETOUCH)('$tool at 0% restores the layer, says why, and adds no History entry', async (tool) => {
    const { bridge, showToast, historyDelta } = await stroke(tool, 0);
    expect(historyDelta).toBe(0);
    expect(bridge.restoreLayer).toHaveBeenCalled();
    expect(bridge.disposeBackup).toHaveBeenCalled();
    const notices = showToast.mock.calls.filter((call) => tool.copy.test(String(call[0])));
    expect(notices).toHaveLength(1);
    expect(notices[0]?.[1]).toBe('info');
  });

  it.each(RETOUCH)('$tool at 1% shows no zero-strength notice', async (tool) => {
    const { showToast } = await stroke(tool, 1);
    expect(showToast.mock.calls.some((call) => tool.copy.test(String(call[0])))).toBe(false);
  });
});
