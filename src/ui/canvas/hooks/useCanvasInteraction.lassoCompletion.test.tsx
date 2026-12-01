// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizePolygon } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { Toolbar } from '@/ui/layout/Toolbar';
import { TooltipProvider } from '@/ui/primitives';

import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function Canvas() {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor, activeRasterLayer: activeLayerOf,
  };
  const handlers = useCanvasInteraction(ports);
  const draft = state.interaction;
  const vertexCount = draft?.type === 'lasso' ? draft.points.length : draft?.type === 'magneticLasso' ? draft.anchors.length : 0;
  return (
    <section
      aria-label="Canvas"
      data-vertices={vertexCount}
      id="canvas-workspace"
      onClick={handlers.onCanvasClick}
      onDoubleClick={handlers.onCanvasDoubleClick}
      onPointerDown={handlers.onPointerDown}
      onPointerUp={handlers.endPointer}
      onPointerCancel={handlers.endPointer}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openEditor(tool: 'lasso' | 'magneticLasso' = 'lasso') {
  useEditorStore.getState().setActiveTool(tool);
  render(<TooltipProvider><Toolbar /><Canvas /></TooltipProvider>);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  screen.getByRole('toolbar', { name: 'Editor tools' }).scrollTo = vi.fn();
  const toolButton = screen.getByRole('button', { name: tool === 'lasso' ? /^Lasso tool/ : /^Magnetic Lasso tool/i });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  toolButton.focus();
  fireEvent.click(toolButton);
  expect(document.activeElement).toBe(toolButton);
  return { canvas, toolButton };
}

type Position = readonly [number, number];
const corners = [[10, 10], [50, 10], [50, 50], [10, 50]] as const;

function pointer(canvas: HTMLElement, type: 'pointerdown' | 'pointerup' | 'pointercancel', [clientX, clientY]: Position) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: type === 'pointerdown' ? 1 : 0, detail: 0,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function click(canvas: HTMLElement, point: Position, detail = 1) {
  pointer(canvas, 'pointerdown', point);
  pointer(canvas, 'pointerup', point);
  fireEvent.click(canvas, { detail, clientX: point[0], clientY: point[1] });
}

function doubleClick(canvas: HTMLElement, first: Position, second = first) {
  click(canvas, first);
  click(canvas, second, 2);
  fireEvent.doubleClick(canvas, { detail: 2, clientX: second[0], clientY: second[1] });
}

function expectOneSelectionAndUndo(canvas: HTMLElement, before: ReturnType<typeof useEditorStore.getState>, label: string) {
  const after = useEditorStore.getState();
  expect(canvas.dataset.vertices).toBe('0');
  expect(after.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
  expect(after.history.undoStack.at(-1)?.label).toBe(label);
  expect(after.document?.selection?.bounds).toBeTruthy();
  expect(after.document?.layers).toBe(before.document?.layers);
  act(() => after.undo());
  expect(useEditorStore.getState().document?.selection).toBe(before.document?.selection);
  expect(useEditorStore.getState().document?.layers).toBe(before.document?.layers);
  expect(useEditorStore.getState().history.undoStack).toEqual(before.history.undoStack);
}

describe('anchored lasso completion', () => {
  beforeEach(() => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(100, 100, 'Lasso completion'));
    store.updateToolOptions({ lassoMode: 'polygon', selectionMode: 'replace', featherRadius: 0 });
    useEditorStore.setState({
      experienceMode: 'pro', hubOpen: false,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });

  it.each([
    ['lasso', 'Polygon lasso select'],
    ['magneticLasso', 'Magnetic lasso select'],
  ] as const)('gives Enter to the %s trace after using the tool rail', (tool, label) => {
    const { canvas } = openEditor(tool);
    const before = useEditorStore.getState();
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    expect(canvas.dataset.vertices).toBe('3');
    expect(useEditorStore.getState().history).toBe(before.history);

    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expect(canvas.dataset.vertices).toBe('0');
    doubleClick(canvas, corners[3]);

    expect(document.activeElement).toBe(canvas);
    expectOneSelectionAndUndo(canvas, before, label);
  });

  it('uses the final double-click as one polygon vertex, even when the pointer shifts', () => {
    const { canvas } = openEditor();
    const priorSelection = rasterizePolygon([{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 60, y: 90 }], { width: 100, height: 100 });
    act(() => useEditorStore.getState().setSelectionDirect(priorSelection));
    const before = useEditorStore.getState();
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    doubleClick(canvas, corners[3], [12, 51]);

    const expected = rasterizePolygon(corners.map(([x, y]) => ({ x, y })), { width: 100, height: 100 });
    expect(useEditorStore.getState().document?.selection?.data).toEqual(expected.data);
    expectOneSelectionAndUndo(canvas, before, 'Polygon lasso select');
  });

  it('closes Magnetic Lasso with the final double-click and does not reopen at the first anchor', () => {
    const { canvas } = openEditor('magneticLasso');
    const before = useEditorStore.getState();
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    doubleClick(canvas, corners[3], [12, 51]);
    expectOneSelectionAndUndo(canvas, before, 'Magnetic lasso select');

    const beforeNearFirst = useEditorStore.getState();
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    doubleClick(canvas, corners[0]);
    expectOneSelectionAndUndo(canvas, beforeNearFirst, 'Magnetic lasso select');
  });

  it('dismisses an incomplete trace without editing the document', () => {
    const { canvas, toolButton } = openEditor();
    const before = useEditorStore.getState();
    doubleClick(canvas, [105, 10]);
    expect(document.activeElement).toBe(toolButton);
    click(canvas, corners[0]);
    doubleClick(canvas, corners[1]);
    expect(canvas.dataset.vertices).toBe('0');
    expect(useEditorStore.getState().history).toBe(before.history);
    click(canvas, corners[0]);
    click(canvas, corners[1]);
    pointer(canvas, 'pointerdown', corners[2]);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    pointer(canvas, 'pointerup', corners[2]);
    fireEvent.click(canvas, { detail: 1, clientX: corners[2][0], clientY: corners[2][1] });
    expect(canvas.dataset.vertices).toBe('0');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('does not treat an off-photo click as the first click of an on-photo completion', () => {
    const { canvas } = openEditor();
    const before = useEditorStore.getState();
    corners.slice(0, 3).forEach((point) => click(canvas, point));

    doubleClick(canvas, [100, 50], [98, 50]);

    expect(canvas.dataset.vertices).toBe('4');
    expect(useEditorStore.getState().history).toBe(before.history);
  });
});
