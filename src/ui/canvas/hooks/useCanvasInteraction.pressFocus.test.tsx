// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { TOOL_IDS, type ToolId } from '@/model/toolRegistry';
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

  return (
    <section
      aria-label="Canvas"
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
      <textarea aria-label="What would you like to change?" defaultValue="" />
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
  const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'What would you like to change?' });
  const zoomField = screen.getByRole<HTMLInputElement>('textbox', { name: 'Canvas zoom percentage' });
  return { canvas, prompt, zoomField };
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

function selectTool(activeTool: ToolId, toolOptions: Partial<ReturnType<typeof useEditorStore.getState>['toolOptions']> = {}) {
  act(() => {
    useEditorStore.setState((state) => ({ activeTool, toolOptions: { ...state.toolOptions, ...toolOptions } }));
  });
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

  it('gives a Move drag the keyboard, so the arrows nudge and the prompt keeps its text', () => {
    const { canvas, prompt } = openEditor();
    typeInto(prompt, 'make it brighter');
    const before = useEditorStore.getState();

    drag(canvas, [20, 20], [50, 20]);

    expect(document.activeElement).toBe(canvas);
    expect(layerOffset()).toEqual({ x: 30, y: 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length + 1);

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(layerOffset()).toEqual({ x: 31, y: 0 });

    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().undo());
    expect(layerOffset()).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length);
    expect(prompt.value).toBe('make it brighter');
  });

  it.each([
    { name: 'rectangle', marqueeStyle: 'normal' },
    { name: 'fixed-size', marqueeStyle: 'fixed-size' },
  ] as const)('gives a $name Marquee drag the keyboard', ({ marqueeStyle }) => {
    const { canvas, prompt } = openEditor();
    selectTool('marquee', { marqueeStyle, marqueeFixedWidth: 20, marqueeFixedHeight: 20 });
    typeInto(prompt, 'make it brighter');

    drag(canvas, [20, 20], [60, 50]);

    expect(document.activeElement).toBe(canvas);
    expect(useEditorStore.getState().document?.selection?.bounds).toBeTruthy();
    expect(prompt.value).toBe('make it brighter');
  });

  // Navigation never edits the document, and Text hands the keyboard to its
  // own inline editor, so those presses leave focus where it was.
  const keepsFocus = new Set<ToolId>(['hand', 'zoom', 'text']);

  it.each(TOOL_IDS.filter((tool) => !keepsFocus.has(tool)))('a %s press on the photo takes the keyboard', (tool) => {
    const { canvas, zoomField } = openEditor();
    selectTool(tool);
    typeInto(zoomField, '150');

    pointer(canvas, 'pointerdown', [40, 40]);

    expect(document.activeElement).toBe(canvas);
    pointer(canvas, 'pointerup', [40, 40]);
  });

  it.each([...keepsFocus])('a %s press leaves the keyboard with the field', (tool) => {
    const { canvas, zoomField } = openEditor();
    selectTool(tool);
    typeInto(zoomField, '150');

    pointer(canvas, 'pointerdown', [40, 40]);
    pointer(canvas, 'pointerup', [40, 40]);

    expect(document.activeElement).toBe(zoomField);
  });

  it('leaves the keyboard with the prompt while a spot is marked for Ask', () => {
    const { canvas, prompt } = openEditor({ askSpotPointActive: () => true });
    selectTool('heal');
    typeInto(prompt, 'remove this');

    pointer(canvas, 'pointerdown', [40, 40]);
    pointer(canvas, 'pointerup', [40, 40]);

    expect(document.activeElement).toBe(prompt);
  });

  it('gives a guide pulled from the ruler the keyboard', () => {
    const { canvas, prompt } = openEditor({ showGuides: true, showRulers: true });
    typeInto(prompt, 'make it brighter');

    pointer(canvas, 'pointerdown', [50, 10]);

    expect(document.activeElement).toBe(canvas);
    pointer(canvas, 'pointerup', [50, 10]);
  });

  it('leaves the keyboard with the field for a pan or an off-photo press', () => {
    const { canvas, prompt } = openEditor();
    typeInto(prompt, 'make it brighter');

    pointer(canvas, 'pointerdown', [20, 20], 1);
    pointer(canvas, 'pointerup', [20, 20], 1);
    expect(document.activeElement).toBe(prompt);
    pointer(canvas, 'pointerdown', [120, 120]);
    pointer(canvas, 'pointerup', [120, 120]);
    expect(document.activeElement).toBe(prompt);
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
});
