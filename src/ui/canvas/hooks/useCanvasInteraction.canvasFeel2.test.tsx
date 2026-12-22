// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import type { Guide } from '@/model/Guide';
import { useEditorStore } from '@/state/editorStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts,
} from './useCanvasInteraction';
import { useZoomRegionGesture } from './useZoomRegionGesture';

const viewport = { zoom: 0.5, panX: 100, panY: 100 };
const showZoomReadout = vi.fn();
type Tool = 'crop' | 'marquee' | 'lasso' | 'zoom' | 'move';

function Canvas() {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const tabOperationBusyRef = useRef(false);
  const zoomRegion = useZoomRegionGesture({ enabled: editor.activeTool === 'zoom', containerRef, tabOperationBusyRef });
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef,
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: editor.showRulers, showGuides: editor.showGuides, snapToGuides: editor.snapToGuides,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    inlineTextEdit: null, showZoomReadout, setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor,
    activeRasterLayer: (source) => {
      const layer = activeLayerOf(source);
      return layer?.type === 'raster' && !layer.locked ? layer : null;
    },
    zoomRegionGesture: zoomRegion.gesture,
  };
  const gestures = useCanvasInteraction(ports);
  const crop = state.interaction?.type === 'crop' ? state.interaction : null;
  return (
    <section
      aria-label="Canvas"
      className={gestures.cursorClass}
      data-crop={crop ? [crop.rect.x, crop.rect.y, crop.rect.w, crop.rect.h].map(Math.round).join(',') : 'none'}
      data-crop-drag={crop?.drag?.kind ?? 'none'}
      data-carried={state.selectionMoveRef.current ? 'yes' : 'no'}
      data-zoom-frame={zoomRegion.preview.rect ? 'yes' : 'no'}
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={(event) => gestures.endPointer(event)}
      onPointerCancel={(event) => gestures.endPointer(event)}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openCanvas(activeTool: Tool, guides: Guide[] = []) {
  const before = { ...createBlankDocument(400, 300), guides };
  useEditorStore.getState().setDocument(before);
  useEditorStore.setState({ activeTool, viewport, hubOpen: false, showRulers: false, showGuides: true, snapToGuides: true });
  render(<Canvas />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  let captured = false;
  canvas.setPointerCapture = vi.fn(() => { captured = true; });
  canvas.hasPointerCapture = () => captured;
  canvas.releasePointerCapture = vi.fn(() => { captured = false; });
  // jsdom lays nothing out; the zoom frame asks whether its surface is on screen.
  canvas.getClientRects = () => [{ width: 800, height: 600 }] as unknown as DOMRectList;
  return { canvas, before };
}

function pointer(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  point: LocalPoint,
  modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {},
) {
  act(() => {
    fireEvent(canvas, Object.assign(new MouseEvent(type, {
      ...modifiers,
      bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: point.x * viewport.zoom + viewport.panX,
      clientY: point.y * viewport.zoom + viewport.panY,
    }), { pointerId: 1, pointerType: 'mouse' }));
  });
}
const undoLabels = () => useEditorStore.getState().history.undoStack.map(({ label }) => label);

afterEach(() => {
  cleanup();
  showZoomReadout.mockClear();
  useEditorStore.getState().setDocument(null);
});

const GUIDES: Guide[] = [
  { id: 'v', orientation: 'vertical', position: 200 },
  { id: 'h', orientation: 'horizontal', position: 150 },
];

describe('Nudging a guide with the arrow keys', () => {
  const position = (id: string) => useEditorStore.getState().document!.guides.find((guide) => guide.id === id)?.position;
  const press = (key: string, shiftKey = false) => act(() => { fireEvent.keyDown(window, { key, shiftKey }); });
  const pick = (canvas: HTMLElement, point: LocalPoint) => {
    pointer(canvas, 'pointerdown', point);
    pointer(canvas, 'pointerup', point);
  };

  it('Undo and Redo carry a whole run, for a layer as for a guide', () => {
    openCanvas('move', GUIDES);
    const offset = () => activeLayerOf(useEditorStore.getState().document!)?.offset;
    for (let i = 0; i < 3; i += 1) press('ArrowRight');
    expect(offset()).toEqual({ x: 3, y: 0 });
    expect(undoLabels()).toHaveLength(1);
    act(() => { useEditorStore.getState().undo(); });
    expect(offset()).toEqual({ x: 0, y: 0 });
    act(() => { useEditorStore.getState().redo(); });
    expect(offset()).toEqual({ x: 3, y: 0 });
  });

  it('starts a new run after another edit, so Undo never jumps past it', () => {
    const { canvas } = openCanvas('move', GUIDES);
    pick(canvas, { x: 200, y: 50 });
    press('ArrowRight');
    act(() => { useEditorStore.getState().addGuide('vertical', 20); });
    press('ArrowRight');
    act(() => { useEditorStore.getState().undo(); });
    expect(position('v')).toBe(201);
    expect(useEditorStore.getState().document!.guides).toHaveLength(3);
  });
});
