// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

/*
  Every canvas press cancels pointer-down's default, and with it the browser's
  own focus move. A press a tool accepts on the photo must therefore take
  keyboard focus itself. Otherwise Cmd+Z, Cmd+D and the arrow nudge stay with
  the last text field (the Ask prompt, a number field), whose own keys the
  keymap correctly leaves alone.
*/

type PortOverrides = Partial<Pick<CanvasInteractionPorts, 'askSpotPointActive' | 'showGuides' | 'showRulers'>>;

function Canvas({ overrides }: { overrides: PortOverrides }) {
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
    ...overrides,
  };
  const handlers = useCanvasInteraction(ports);
  const penDraft = state.interaction?.type === 'pen' ? state.interaction : null;

  return (
    <section
      aria-label="Canvas"
      data-anchors={penDraft?.anchors.length ?? 0}
      id="canvas-workspace"
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.endPointer}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openEditor(overrides: PortOverrides = {}) {
  render(
    <>
      <textarea aria-label="Describe a change…" defaultValue="" />
      <input aria-label="Canvas zoom percentage" defaultValue="100" type="text" />
      <Canvas overrides={overrides} />
    </>,
  );
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  const bounds = new DOMRect(0, 0, 100, 100);
  vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(bounds);
  vi.spyOn(canvas, 'getClientRects').mockReturnValue(Object.assign([bounds], {
    item: (index: number) => index === 0 ? bounds : null,
  }));
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  const focus = vi.spyOn(canvas, 'focus');
  const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Describe a change…' });
  const zoomField = screen.getByRole<HTMLInputElement>('textbox', { name: 'Canvas zoom percentage' });
  return { canvas, focus, prompt, zoomField };
}

/*
  The zoom fields apply a typed draft on blur, so the press that blurs one was
  mapped through the viewport before it. Zooming to 200% about the centre
  (50, 50) moves every point away from the centre: screen (20, 20) is document
  (20, 20) before and (35, 35) after, and a 30 px drag is 30 then 15 document px.
*/
const ZOOMED = { zoom: 2, panX: -50, panY: -50 };

function zoomOnBlur(field: HTMLElement) {
  field.addEventListener('blur', () => useEditorStore.getState().setViewport(ZOOMED), { once: true });
}

function typeInto(field: HTMLTextAreaElement | HTMLInputElement, value: string) {
  act(() => field.focus());
  fireEvent.change(field, { target: { value } });
  expect(document.activeElement).toBe(field);
}

function pointer(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  [clientX, clientY]: readonly [number, number],
  button = 0,
) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button, buttons: type === 'pointerup' ? 0 : 1,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function drag(canvas: HTMLElement, from: readonly [number, number], to: readonly [number, number]) {
  pointer(canvas, 'pointerdown', from);
  pointer(canvas, 'pointermove', [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]);
  pointer(canvas, 'pointermove', to);
  pointer(canvas, 'pointerup', to);
}

function layerOffset() {
  return { ...activeLayerOf(useEditorStore.getState().document)!.offset };
}

describe('keyboard ownership of canvas presses that start from a text field', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Press focus'));
    useEditorStore.setState((state) => ({
      activeTool: 'move', experienceMode: 'pro', hubOpen: false,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: { ...state.toolOptions, moveAutoSelect: 'off' },
    }));
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });

  it('drops a Move press when leaving the field commits a document change', () => {
    const { canvas, zoomField } = openEditor();
    typeInto(zoomField, '150');
    const replacement = createBlankDocument(100, 100, 'Committed on blur');
    zoomField.addEventListener('blur', () => useEditorStore.getState().setDocument(replacement), { once: true });

    drag(canvas, [20, 20], [50, 20]);

    expect(document.activeElement).toBe(canvas);
    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.id).toBe(replacement.id);
    expect(layerOffset()).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('drops a Move press when leaving the zoom field applies its zoom', () => {
    const { canvas, zoomField } = openEditor();
    typeInto(zoomField, '200');
    zoomOnBlur(zoomField);

    drag(canvas, [20, 20], [50, 20]);

    expect(document.activeElement).toBe(canvas);
    expect(useEditorStore.getState().viewport).toEqual(ZOOMED);
    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(layerOffset()).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
