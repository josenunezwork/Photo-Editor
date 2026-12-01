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
import { useStraightPaintGesture, type StraightPaintGesturePort } from './useStraightPaintGesture';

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
  const focus = vi.spyOn(canvas, 'focus');
  const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'What would you like to change?' });
  const zoomField = screen.getByRole<HTMLInputElement>('textbox', { name: 'Canvas zoom percentage' });
  return { canvas, focus, prompt, zoomField };
}

/*
  A pointer press takes the keyboard without the canvas's keyboard focus ring,
  which is for Skip to canvas and Esc in Ask. Chromium would otherwise carry
  :focus-visible over from the text field the press left.
*/
const POINTER_FOCUS = { preventScroll: true, focusVisible: false };

function expectPointerFocusOnly(focus: { mock: { calls: unknown[][] } }) {
  expect(focus.mock.calls.length).toBeGreaterThan(0);
  for (const [options] of focus.mock.calls) expect(options).toEqual(POINTER_FOCUS);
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
    const { canvas, focus, prompt } = openEditor();
    typeInto(prompt, 'make it brighter');
    const before = useEditorStore.getState();

    drag(canvas, [20, 20], [50, 20]);

    expect(document.activeElement).toBe(canvas);
    expectPointerFocusOnly(focus);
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
    const { canvas, focus, prompt } = openEditor();
    selectTool('marquee', { marqueeStyle, marqueeFixedWidth: 20, marqueeFixedHeight: 20 });
    typeInto(prompt, 'make it brighter');

    drag(canvas, [20, 20], [60, 50]);

    expect(document.activeElement).toBe(canvas);
    expectPointerFocusOnly(focus);
    expect(useEditorStore.getState().document?.selection?.bounds).toBeTruthy();
    expect(prompt.value).toBe('make it brighter');
  });

  // Navigation never edits the document, and Text hands the keyboard to its
  // own inline editor, so those presses leave focus where it was.
  const keepsFocus = new Set<ToolId>(['hand', 'zoom', 'text']);

  it.each(TOOL_IDS.filter((tool) => !keepsFocus.has(tool)))('a %s press on the photo takes the keyboard', (tool) => {
    const { canvas, focus, zoomField } = openEditor();
    selectTool(tool);
    typeInto(zoomField, '150');

    pointer(canvas, 'pointerdown', [40, 40]);

    expect(document.activeElement).toBe(canvas);
    expectPointerFocusOnly(focus);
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
    const { canvas, focus, prompt } = openEditor({ showGuides: true, showRulers: true });
    typeInto(prompt, 'make it brighter');

    pointer(canvas, 'pointerdown', [50, 10]);

    expect(document.activeElement).toBe(canvas);
    expectPointerFocusOnly(focus);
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

  it('maps a Move drag through a zoom entered before the press', () => {
    const { canvas, zoomField } = openEditor();
    typeInto(zoomField, '200');
    act(() => useEditorStore.getState().setViewport(ZOOMED));

    drag(canvas, [20, 20], [50, 20]);

    expect(layerOffset()).toEqual({ x: 15, y: 0 });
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

  it('drops a Marquee press when leaving the zoom field applies its zoom', () => {
    const { canvas, zoomField } = openEditor();
    selectTool('marquee', { marqueeStyle: 'normal' });
    typeInto(zoomField, '200');
    zoomOnBlur(zoomField);

    drag(canvas, [20, 20], [60, 50]);

    expect(document.activeElement).toBe(canvas);
    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.selection ?? null).toBeNull();
  });

  it('drops a Marquee press when leaving a field changes the tool options', () => {
    const { canvas, zoomField } = openEditor();
    selectTool('marquee', { marqueeStyle: 'fixed-size', marqueeFixedWidth: 20, marqueeFixedHeight: 20 });
    typeInto(zoomField, '40');
    zoomField.addEventListener('blur', () => useEditorStore.setState((state) => ({
      toolOptions: { ...state.toolOptions, marqueeFixedWidth: 40 },
    })), { once: true });

    drag(canvas, [20, 20], [60, 50]);

    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.selection ?? null).toBeNull();
  });

  it('keeps a Pen draft when leaving the zoom field drops only the press', () => {
    const { canvas, zoomField } = openEditor();
    selectTool('pen');
    pointer(canvas, 'pointerdown', [20, 20]);
    pointer(canvas, 'pointerup', [20, 20]);
    expect(canvas.dataset.anchors).toBe('1');
    typeInto(zoomField, '200');
    zoomOnBlur(zoomField);

    pointer(canvas, 'pointerdown', [60, 60]);
    pointer(canvas, 'pointerup', [60, 60]);

    expect(document.activeElement).toBe(canvas);
    expect(canvas.dataset.anchors).toBe('1');
  });

  it('drops a guide caught under the old zoom when leaving the zoom field applies a new one', () => {
    const { canvas, zoomField } = openEditor({ showGuides: true });
    let guideId: string | null = null;
    act(() => { guideId = useEditorStore.getState().addGuide('vertical', 20); });
    expect(guideId).not.toBeNull();
    typeInto(zoomField, '200');
    zoomOnBlur(zoomField);

    drag(canvas, [20, 40], [60, 40]);

    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.guides).toEqual([
      expect.objectContaining({ id: guideId, orientation: 'vertical', position: 20 }),
    ]);
    expect(layerOffset()).toEqual({ x: 0, y: 0 });
  });

  it('drops a ruler pull when leaving the zoom field applies its zoom', () => {
    const { canvas, zoomField } = openEditor({ showGuides: true, showRulers: true });
    typeInto(zoomField, '200');
    zoomOnBlur(zoomField);

    drag(canvas, [50, 10], [50, 60]);

    expect(document.activeElement).toBe(canvas);
    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.guides ?? []).toEqual([]);
  });
});

describe('the straight-line paint press', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Straight paint focus'));
    useEditorStore.setState({ activeTool: 'brush', experienceMode: 'pro', hubOpen: false });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });

  it('takes the keyboard without the keyboard focus ring', () => {
    let gesture: StraightPaintGesturePort | null = null;
    function Probe() {
      const containerRef = useRef<HTMLElement | null>(null);
      gesture = useStraightPaintGesture({
        enabled: true, containerRef, spacePressedRef: useRef(false), tabOperationBusyRef: useRef(false),
      }).gesture;
      return <section aria-label="Canvas" ref={containerRef} tabIndex={-1} />;
    }
    render(<><textarea aria-label="What would you like to change?" /><Probe /></>);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    const focus = vi.spyOn(canvas, 'focus');
    act(() => screen.getByRole('textbox').focus());

    act(() => {
      gesture!.prepare({ button: 0, currentTarget: canvas, pointerType: 'mouse' } as never, { x: 10, y: 10 });
    });

    expect(document.activeElement).toBe(canvas);
    expectPointerFocusOnly(focus);
  });
});
