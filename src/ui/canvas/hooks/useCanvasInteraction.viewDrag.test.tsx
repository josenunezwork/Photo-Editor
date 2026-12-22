// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Profiler, useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

let canvasRenders = 0;
let frames: FrameRequestCallback[] = [];
const nextFrame = () => act(() => { const due = frames; frames = []; due.forEach(callback => callback(0)); });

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
  const interaction = useCanvasInteraction(ports);
  return (
    <section aria-label="Canvas" onPointerDown={interaction.onPointerDown} onPointerMove={interaction.onPointerMove}
      onPointerUp={event => interaction.endPointer(event)} ref={containerRef} />
  );
}

// jsdom has no PointerEvent, so the pointer fields ride on a mouse event.
function pointer(type: string, pointerId: number, clientX: number, clientY: number, pointerType = 'mouse') {
  fireEvent(screen.getByRole('region', { name: 'Canvas' }), Object.assign(
    new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX, clientY }),
    { pointerId, pointerType },
  ));
}
const viewport = () => useEditorStore.getState().viewport;

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  useEditorStore.getState().setDocument(createBlankDocument(8000, 6000, 'Large'));
  useEditorStore.setState({ activeTool: 'hand', experienceMode: 'pro', hubOpen: false, viewport: { zoom: 0.5, panX: 0, panY: 0 } });
  render(<Profiler id="canvas" onRender={() => { canvasRenders += 1; }}><Canvas /></Profiler>);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  Object.assign(canvas, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn(), hasPointerCapture: () => false });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  vi.unstubAllGlobals();
});

it('renders the canvas once per frame while two fingers pinch, and ends on the last finger positions', () => {
  pointer('pointerdown', 1, 100, 100, 'touch');
  pointer('pointerdown', 2, 200, 100, 'touch');
  nextFrame();
  canvasRenders = 0;
  for (let step = 1; step <= 10; step += 1) {
    pointer('pointermove', 1, 100 - step, 100, 'touch');
    pointer('pointermove', 2, 200 + step, 100, 'touch');
    nextFrame();
  }
  // Ten frames plus the first event's own; one per event was twenty.
  expect(canvasRenders).toBe(11);
  expect(viewport().zoom).toBeCloseTo(0.5 * 1.2, 9);

  pointer('pointermove', 1, 80, 100, 'touch');
  pointer('pointermove', 2, 220, 100, 'touch');
  pointer('pointerup', 1, 80, 100, 'touch');
  expect(viewport().zoom).toBeCloseTo(0.5 * 1.4, 9);
});

it('renders the canvas once per frame for a fast mouse pan and loses none of the distance', () => {
  pointer('pointerdown', 1, 300, 300);
  nextFrame();
  canvasRenders = 0;
  for (let move = 1; move <= 40; move += 1) {
    pointer('pointermove', 1, 300 - move, 300 - move * 2);
    if (move % 8 === 0) nextFrame();
  }
  // Forty moves over five frames.
  expect(canvasRenders).toBe(6);
  pointer('pointermove', 1, 250, 200);
  pointer('pointerup', 1, 250, 200);
  expect(viewport()).toEqual({ zoom: 0.5, panX: -50, panY: -100 });
  nextFrame();
  expect(viewport()).toEqual({ zoom: 0.5, panX: -50, panY: -100 });
});
