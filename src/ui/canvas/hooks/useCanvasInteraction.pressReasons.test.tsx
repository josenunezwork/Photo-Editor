// @vitest-environment jsdom
//
// Presses that used to do nothing in silence, or refuse only after the stroke,
// while the cursor promised they would work. Each test drives the real hook.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument, replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';

import { toolPressBlockCopy } from './toolPressBlockCopy';
import {
  PICKER_NO_PIXEL_LAYER,
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function resourceBridge(): LayerResourceBridge {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(),
    replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function pointerDown(x: number, y: number): PointerEvent<HTMLElement> {
  const target = globalThis.document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  return {
    altKey: false, type: 'pointerdown', button: 0, buttons: 1, clientX: x, clientY: y, currentTarget: target,
    pointerId: 31, pointerType: 'mouse', pressure: 0.5, preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

/** CanvasView's port: an unlocked pixel layer, or null. */
function lockExcludingRasterLayer(source: EditorDocument | null): Layer | null {
  const layer = activeLayerOf(source);
  return layer?.type === 'raster' && !layer.locked ? layer : null;
}

interface HarnessProps {
  readonly activeTool: CanvasInteractionPorts['activeTool'];
  readonly showToast: CanvasInteractionPorts['showToast'];
  readonly compositor?: Compositor;
}

function useHarness(props: HarnessProps): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(globalThis.document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state, containerRef, compositorRef: useRef(props.compositor ?? null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: props.activeTool, activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions, foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: false, showGuides: false, snapToGuides: false, openImageInDocumentTab: async () => undefined,
    showToast: props.showToast, setCursor: editor.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(),
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport, zoomAtPoint: editor.zoomAtPoint,
    addGuide: editor.addGuide, moveGuide: editor.moveGuide, deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange, executeManualDocumentGeometry: vi.fn(),
    commitCompletedResourceCommand: editor.commitCompletedResourceCommand, setForegroundColor: editor.setForegroundColor,
    setBackgroundColor: editor.setBackgroundColor, recordPickedColor: editor.recordPickedColor, activeRasterLayer: lockExcludingRasterLayer,
  };
  return useCanvasInteraction(ports);
}

function documentWithActive(layer: Layer): EditorDocument {
  const base = createBlankDocument(64, 64, 'press-reasons');
  return replaceLayers(base, [...base.layers, layer], layer.id);
}

const lockedPhoto = () => {
  const layer = createRasterLayer({ name: 'Photo', width: 64, height: 64 });
  layer.locked = true;
  return layer;
};

describe('press reasons the cursor used to hide', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      hubOpen: false,
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      foregroundColor: '#000000',
      cloneSource: null,
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('says why an arrow-key nudge does nothing on a locked layer', () => {
    act(() => useEditorStore.getState().setDocument(documentWithActive(lockedPhoto())));
    const showToast = vi.fn();
    const { unmount } = renderHook(useHarness, { initialProps: { activeTool: 'move' as const, showToast } });
    const before = useEditorStore.getState().document;
    const event = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });

    act(() => { window.dispatchEvent(event); });

    expect(showToast).toHaveBeenCalledExactlyOnceWith(toolPressBlockCopy['move-locked'], 'info');
    expect(event.defaultPrevented).toBe(true);
    expect(useEditorStore.getState().document).toBe(before);
    unmount();
  });

  it('picks a colour from a locked pixel layer in Layer mode', () => {
    act(() => {
      useEditorStore.getState().setDocument(documentWithActive(lockedPhoto()));
      useEditorStore.getState().updateToolOptions({ pickerSampleMerged: false, pickerSampleSize: 1, pickerTarget: 'foreground' });
    });
    const readLayerRegionPixelsSrgb = vi.fn((_layer: Layer, rect: { w: number; h: number }) => {
      const data = new Uint8ClampedArray(rect.w * rect.h * 4);
      for (let i = 0; i < data.length; i += 4) data.set([255, 0, 0, 255], i);
      return { width: rect.w, height: rect.h, data };
    });
    const compositor = { readLayerRegionPixelsSrgb } as unknown as Compositor;
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'picker' as const, showToast, compositor } });

    act(() => result.current.onPointerDown(pointerDown(12, 12)));

    expect(readLayerRegionPixelsSrgb).toHaveBeenCalledTimes(1);
    expect(showToast).not.toHaveBeenCalled();
    expect(useEditorStore.getState().foregroundColor.toLowerCase()).toBe('#ff0000');
    unmount();
  });

  it('asks for a pixel layer when the Layer-mode pick has none', () => {
    const group = createGroupLayer({ name: 'Group', width: 64, height: 64 });
    act(() => {
      useEditorStore.getState().setDocument(documentWithActive(group));
      useEditorStore.getState().updateToolOptions({ pickerSampleMerged: false, pickerSampleSize: 1 });
    });
    const compositor = { readLayerRegionPixelsSrgb: vi.fn() } as unknown as Compositor;
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'picker' as const, showToast, compositor } });

    act(() => result.current.onPointerDown(pointerDown(12, 12)));

    expect(showToast).toHaveBeenCalledExactlyOnceWith(PICKER_NO_PIXEL_LAYER, 'error');
    unmount();
  });

  it('shows not-allowed before the press for a locked Move target, Transform, and a sourceless Clone', () => {
    act(() => {
      useEditorStore.getState().setDocument(documentWithActive(lockedPhoto()));
      useEditorStore.getState().updateToolOptions({ moveAutoSelect: 'off' });
    });
    const showToast = vi.fn();
    const { result, rerender, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'move' as CanvasInteractionPorts['activeTool'], showToast } });
    expect(result.current.pressBlock?.kind).toBe('move-locked');
    expect(result.current.cursorClass).toContain('cursor-not-allowed');

    rerender({ activeTool: 'transform', showToast });
    expect(result.current.pressBlock?.kind).toBe('transform-locked');

    act(() => useEditorStore.getState().setDocument(documentWithActive(createRasterLayer({ name: 'Open', width: 64, height: 64 }))));
    rerender({ activeTool: 'clone', showToast });
    expect(result.current.pressBlock?.kind).toBe('clone-source');
    act(() => useEditorStore.getState().updateToolOptions({ cloneSourceArmed: true }));
    expect(result.current.pressBlock).toBeNull();
    unmount();
  });
});
