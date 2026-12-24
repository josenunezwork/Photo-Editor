// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { canvasDraftRedoLabel, canvasDraftUndoLabel } from '@/lib/shell/canvasDraftUndo';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizePolygon } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { Toolbar } from '@/ui/layout/Toolbar';
import { EditorCommandRegistryProvider } from '@/ui/automation/shared/EditorCommandRegistry';
import { MenuBar } from '@/ui/layout/MenuBar';
import { ToolOptionsBar } from '@/ui/layout/ToolOptionsBar';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

let liveInteractionRef: ReturnType<typeof useCanvasInteractionState>['interactionRef'];
const polygonTrace = () => {
  const live = liveInteractionRef.current;
  if (live?.type !== 'lasso') throw new Error('No polygon trace');
  return live;
};

function Canvas({ compositor = null }: { readonly compositor?: Compositor | null }) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(compositor), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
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
  liveInteractionRef = state.interactionRef;
  const vertexCount = draft?.type === 'lasso' ? draft.points.length : draft?.type === 'magneticLasso' ? draft.anchors.length : 0;
  const livePathCount = draft?.type === 'magneticLasso' ? draft.livePath.length : 0;
  return (
    <section
      aria-label="Canvas"
      data-livepath={livePathCount}
      data-cursor={handlers.cursorClass}
      data-vertices={vertexCount}
      id="canvas-workspace"
      onClick={handlers.onCanvasClick}
      onDoubleClick={handlers.onCanvasDoubleClick}
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.endPointer}
      onPointerCancel={handlers.endPointer}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

const dialogs = {
  toggleCommandPalette: vi.fn(), toggleShortcuts: vi.fn(), openNewDocument: vi.fn(),
  openNewLayer: vi.fn(), openExport: vi.fn(), openMergeDown: vi.fn(), copyEditorHandoffPack: vi.fn(),
};
// The editor keymap owns Undo and Redo; the canvas owns its drafts.
function Keymap() { useGlobalKeymap(null, dialogs); return null; }

function openEditor(tool: 'lasso' | 'magneticLasso' = 'lasso', compositor: Compositor | null = null) {
  useEditorStore.getState().setActiveTool(tool);
  render(<TooltipProvider><Toolbar /><Keymap /><Canvas compositor={compositor} /></TooltipProvider>);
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

function pointer(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  [clientX, clientY]: Position,
  modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {},
) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    ...modifiers,
    bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: type === 'pointerdown' ? 1 : 0, detail: 0,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function click(
  canvas: HTMLElement,
  point: Position,
  detail = 1,
  modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {},
) {
  pointer(canvas, 'pointerdown', point, modifiers);
  pointer(canvas, 'pointerup', point, modifiers);
  fireEvent.click(canvas, { ...modifiers, detail, clientX: point[0], clientY: point[1] });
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

  const TOOLS = [['pen', /^Pen tool/], ['lasso', /^Lasso tool/], ['magneticLasso', /^Magnetic Lasso tool/i]] as const;
  const PICKS = ['mouse', 'Enter', 'Space', 'options button', 'body'] as const;
  const layerCount = () => useEditorStore.getState().document!.layers.length;
  const steps = () => useEditorStore.getState().history.undoStack.length;
  const pick = (name: RegExp, how: (typeof PICKS)[number]) => {
    render(<CanvasActionsProvider><TooltipProvider><Toolbar /><ToolOptionsBar /><Keymap /><Canvas compositor={null} /></TooltipProvider></CanvasActionsProvider>);
    const canvas = screen.getByRole('region', { name: 'Canvas' });
    screen.getByRole('toolbar', { name: 'Editor tools' }).scrollTo = vi.fn();
    canvas.setPointerCapture = vi.fn(); canvas.hasPointerCapture = () => true; canvas.releasePointerCapture = vi.fn();
    // The slot shows the tool used last in it, so use this one once and put it down.
    act(() => useEditorStore.getState().setActiveTool(TOOLS.find(([, label]) => label === name)![0]));
    act(() => useEditorStore.getState().setActiveTool('hand'));
    const button = screen.getByRole('button', { name });
    act(() => button.focus());
    if (how === 'Enter' || how === 'Space') { if (fireEvent.keyDown(button, { key: how === 'Enter' ? 'Enter' : ' ' })) fireEvent.click(button); } else fireEvent.click(button);
    if (how === 'options button') {
      const rail = screen.getByRole('toolbar', { name: 'Editor tools' });
      const option = [...document.querySelectorAll('button')].find((b) => !rail.contains(b))!;
      expect(option).toBeTruthy();
      act(() => option.focus());
      expect(document.activeElement).toBe(option);
    }
    if (how === 'body') act(() => (document.activeElement as HTMLElement).blur());
    return canvas;
  };
  it.each(TOOLS.flatMap(([tool, name]) => PICKS.map((how) => [tool, how, name] as const)))(
    'Enter finishes a %s path started after picking by %s', (tool, how, name) => {
      const canvas = pick(name, how);
      expect(useEditorStore.getState().activeTool).toBe(tool);
      const [layers, before] = [layerCount(), steps()];
      corners.slice(0, 3).forEach((point) => click(canvas, point));
      expect(document.activeElement).toBe(canvas);
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      expect({ steps: steps() - before, layers: layerCount() - layers, live: liveInteractionRef.current ?? null })
        .toEqual({ steps: 1, layers: tool === 'pen' ? 1 : 0, live: null });
    });
  it.each(TOOLS)('with a %s path open, Enter on a button only presses it, and Enter on the canvas still finishes', (tool, name) => {
    const canvas = pick(name, 'mouse');
    const before = steps();
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    const button = screen.getByRole('button', { name });
    act(() => button.focus());
    if (fireEvent.keyDown(button, { key: 'Enter' })) fireEvent.click(button);
    expect({ steps: steps() - before, live: liveInteractionRef.current?.type }).toEqual({ steps: 0, live: tool });
    act(() => canvas.focus());
    fireEvent.keyDown(canvas, { key: 'Enter' });
    expect(steps() - before).toBe(1);
  });

  it.each(TOOLS.flatMap(([tool, name]) => (['close', 'undo'] as const).map((what) => [tool, what, name] as const)))(
    'Enter still finishes a %s path after Search Commands closes (%s)', async (tool, what, name) => {
    Element.prototype.scrollIntoView ??= () => undefined;
    const rects = vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([new DOMRect(0, 0, 10, 10)] as unknown as DOMRectList);
    try {
      const canvas = pick(name, 'mouse');
      render(<CanvasActionsProvider><EditorCommandRegistryProvider><TooltipProvider><MenuBar /></TooltipProvider></EditorCommandRegistryProvider></CanvasActionsProvider>);
      const before = steps();
      corners.forEach((point) => click(canvas, point));
      expect(document.activeElement).toBe(canvas);
      // The harness keymap stubs the palette toggle, so the launcher opens it here.
      fireEvent.click(screen.getAllByRole('button', { name: /Search commands/i })[0]!);
      const dialog = await screen.findByRole('dialog', {}, { timeout: 4000 });
      const input = dialog.querySelector('input')!;
      if (what === 'close') fireEvent.keyDown(input, { key: 'Escape' });
      else {
        fireEvent.change(input, { target: { value: 'undo' } });
        const row = (await screen.findAllByRole('option')).find((o) => /^Undo (Pen|Lasso)/.test(o.textContent ?? ''))!;
        expect(row).toBeTruthy();
        fireEvent.click(row);
      }
      await vi.waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 4000 });
      await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
      const focused = document.activeElement as HTMLElement;
      if (fireEvent.keyDown(focused, { key: 'Enter' }) && focused.tagName === 'BUTTON') fireEvent.click(focused);
      expect({ focus: focused.getAttribute('aria-label') ?? focused.id, steps: steps() - before, live: liveInteractionRef.current?.type ?? null, palette: screen.queryByRole('dialog') !== null })
        .toEqual({ focus: expect.any(String), steps: 1, live: null, palette: false });
    } finally { rects.mockRestore(); }
  }, 15000);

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

  it.each([['lasso', 'shift'], ['lasso', 'none'], ['magneticLasso', 'shift'], ['magneticLasso', 'none']] as const)(
    '%s (%s) points all undone, all redone, then Enter selects as if nothing was undone', (tool, mod) => {
    const run = (undoFirst: boolean) => {
      useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Combine'));
      const { canvas } = openEditor(tool);
      const chord = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey });
      act(() => useEditorStore.getState().selectAll());
      const far = [[60, 60], [90, 60], [90, 90]] as const;
      act(() => useEditorStore.getState().invertSelection?.());
      act(() => useEditorStore.getState().selectAll());
      far.forEach((point, i) => click(canvas, point, 1, i === 0 && mod === 'shift' ? { altKey: true } : {}));
      const latched = canvas.dataset.vertices;
      if (undoFirst) {
        for (let round = 0; round < 2; round += 1) {
          chord(); chord();
          fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
          expect(canvas.dataset.vertices).toBe('0');
          pointer(canvas, 'pointermove', [30, 30]);
          chord(true); chord(true); chord(true);
          expect(canvas.dataset.vertices).toBe('3');
        }
      }
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      const sel = useEditorStore.getState().document!.selection;
      const out = { latched, bounds: sel?.bounds, sum: sel?.data ? Array.from(sel.data as unknown as number[]).reduce((a, b) => a + b, 0) : null, label: useEditorStore.getState().history.undoStack.at(-1)?.label };
      cleanup();
      return out;
    };
    const plain = run(false);
    expect(plain.sum).not.toBeNull();
    expect(run(true)).toEqual(plain);
  });

  it.each([
    ['lasso', 'Polygon lasso select'],
    ['magneticLasso', 'Magnetic lasso select'],
  ] as const)('takes %s points back and puts them back with Undo and Redo, leaving History alone', (tool, label) => {
    const { canvas } = openEditor(tool);
    act(() => useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'Renamed'));
    const before = useEditorStore.getState();
    const chord = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey });
    corners.forEach((point) => click(canvas, point));

    expect(chord()).toBe(false);
    chord();
    expect(canvas.dataset.vertices).toBe('2');
    chord(true);
    expect(canvas.dataset.vertices).toBe('3');
    fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
    expect(canvas.dataset.vertices).toBe('2');
    chord(true);
    chord(true);
    chord(true);
    expect(canvas.dataset.vertices).toBe('4');
    const trace = liveInteractionRef.current;
    if (trace?.type === 'magneticLasso') expect(trace.segments).toHaveLength(3);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
    expectOneSelectionAndUndo(canvas, before, label);

    click(canvas, corners[0]);
    expect(chord()).toBe(false);
    expect(canvas.dataset.vertices).toBe('0');
    chord();
    expect(useEditorStore.getState().document!.selection?.bounds ?? null).toBeNull();
  });

  it.each(['lasso', 'magneticLasso'] as const)(
    'redoes all three undone %s points then the older undone guide, naming each truly, and drops them on Escape or tool change',
    (tool) => {
      const { canvas } = openEditor(tool);
      const chord = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey });
      const guides = () => useEditorStore.getState().document!.guides.length;
      const redoName = () => canvasDraftRedoLabel() ?? useEditorStore.getState().history.redoStack.at(-1)?.label ?? null;

      act(() => useEditorStore.getState().addGuide('vertical', 20));
      chord();
      expect([guides(), redoName()]).toEqual([0, 'Add vertical guide']);

      corners.slice(0, 3).forEach((point) => click(canvas, point));
      expect(canvas.dataset.vertices).toBe('3');
      chord();
      chord();
      chord();
      expect([canvas.dataset.vertices, guides(), redoName()]).toEqual(['0', 0, 'Lasso point']);

      const afterRedo = [];
      for (let step = 0; step < 4; step += 1) {
        const label = redoName();
        chord(true);
        afterRedo.push([label, canvas.dataset.vertices, guides()]);
      }
      expect(afterRedo).toEqual([
        ['Lasso point', '1', 0],
        ['Lasso point', '2', 0],
        ['Lasso point', '3', 0],
        ['Add vertical guide', '3', 1],
      ]);

      // Escape drops undone points for good.
      chord();
      chord();
      expect(canvasDraftRedoLabel()).toBe('Lasso point');
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect([canvas.dataset.vertices, canvasDraftRedoLabel()]).toEqual(['0', null]);
      chord(true);
      expect(canvas.dataset.vertices).toBe('0');

      // Leaving the tool drops undone points even after returning to it.
      corners.slice(0, 3).forEach((point) => click(canvas, point));
      chord();
      chord();
      chord();
      expect(canvasDraftRedoLabel()).toBe('Lasso point');
      act(() => useEditorStore.getState().setActiveTool('brush'));
      expect(canvasDraftRedoLabel()).toBeNull();
      act(() => useEditorStore.getState().setActiveTool(tool));
      expect(canvasDraftRedoLabel()).toBeNull();
      chord(true);
      expect(canvas.dataset.vertices).toBe('0');
    },
  );

  it.each(['lasso', 'magneticLasso'] as const)('drops an unfinished %s trace when the photo changes, so Undo is the new photo\'s', (tool) => {
    const { canvas } = openEditor(tool);
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    expect(canvas.dataset.vertices).toBe('3');
    act(() => useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Next photo')));
    expect(canvas.dataset.vertices).toBe('0');
    expect(canvasDraftUndoLabel()).toBeNull();
    click(canvas, corners[0]);
    expect(canvas.dataset.vertices).toBe('1');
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

  it('keeps double-click close and live-path preview working after Backspace on Magnetic Lasso', async () => {
    const frames: FrameRequestCallback[] = [];
    const rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => frames.push(cb));
    const cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    try {
      const data = new Uint8Array(100 * 100 * 4);
      for (let y = 0; y < 100; y += 1) {
        for (let x = 0; x < 100; x += 1) {
          const i = (y * 100 + x) * 4;
          const v = x < 50 ? 240 : 10;
          data[i] = v;
          data[i + 1] = v;
          data[i + 2] = v;
          data[i + 3] = 255;
        }
      }
      const pixels = { data, width: 100, height: 100 };
      const compositor = {
        readLayerPixelsSrgb: vi.fn(() => pixels),
        readCompositePixelsSrgb: vi.fn(() => pixels),
      } as unknown as Compositor;

      const { canvas } = openEditor('magneticLasso', compositor);
      const before = useEditorStore.getState();

      corners.forEach((point) => click(canvas, point));
      expect(canvas.dataset.vertices).toBe('4');

      // Move cursor to give Backspace a live pointer target to reconnect to.
      pointer(canvas, 'pointermove', [20, 45]);
      frames.splice(0);

      fireEvent.keyDown(document.activeElement!, { key: 'Backspace' });
      expect(canvas.dataset.vertices).toBe('3');

      // Backspace must re-request the live wire from the new last anchor to the current cursor.
      await act(async () => {
        const due = frames.splice(0);
        for (const cb of due) cb(0);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(Number(canvas.dataset.livepath)).toBeGreaterThan(1);

      // A detail=2 click on the new last anchor closes the trace (click ref tracks the sliced anchors).
      click(canvas, corners[2], 2);
      expectOneSelectionAndUndo(canvas, before, 'Magnetic lasso select');
    } finally {
      rafSpy.mockRestore();
      cafSpy.mockRestore();
    }
  });

  it('clears prior Shift add-mode when Backspace abandons the single remaining Magnetic Lasso anchor', () => {
    const { canvas } = openEditor('magneticLasso');
    const priorSelection = rasterizePolygon(
      [{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 90, y: 90 }, { x: 60, y: 90 }],
      { width: 100, height: 100 },
    );
    act(() => useEditorStore.getState().setSelectionDirect(priorSelection));

    // Start a Shift-add trace with one anchor, then immediately back out and start a fresh replace trace.
    click(canvas, corners[0], 1, { shiftKey: true });
    expect(canvas.dataset.vertices).toBe('1');
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
      // Immediately start a new trace without Shift in the same turn (no prior Shift mode or old anchor may survive).
      pointer(canvas, 'pointerdown', [10, 10]);
      pointer(canvas, 'pointerup', [10, 10]);
      fireEvent.click(canvas, { detail: 1, clientX: 10, clientY: 10 });
    });
    expect(canvas.dataset.vertices).toBe('1');

    click(canvas, [40, 10]);
    click(canvas, [40, 40]);
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' });

    const finalSelection = useEditorStore.getState().document?.selection;
    expect(finalSelection?.bounds).toBeTruthy();
    // Replace mode must replace the right-side prior selection rather than leaking Shift-add mode.
    expect(finalSelection!.data[75 * 100 + 75]).toBe(0);
    expect(finalSelection!.data[20 * 100 + 30]).toBe(1);
  });

  it.each([
    ['a tool switch', () => useEditorStore.getState().setActiveTool('brush')],
    ['a Lasso mode switch', () => useEditorStore.getState().updateToolOptions({ lassoMode: 'freehand' })],
    ['a switch to another photo', () => useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Other photo'))],
  ] as const)('drops an unfinished Polygon Lasso draft on %s, so Enter and Backspace do nothing to it', (_name, leave) => {
    const { canvas } = openEditor();
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    expect(canvas.dataset.vertices).toBe('3');

    act(() => leave());
    expect(canvas.dataset.vertices).toBe('0');
    const before = useEditorStore.getState();

    const backspace = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true });
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(enter); });
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    act(() => { window.dispatchEvent(backspace); });
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('keeps the Polygon Lasso draft through a content edit of the same photo', () => {
    const { canvas } = openEditor();
    corners.slice(0, 3).forEach((point) => click(canvas, point));
    const priorSelection = rasterizePolygon([{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 60, y: 90 }], { width: 100, height: 100 });
    act(() => useEditorStore.getState().setSelectionDirect(priorSelection));
    expect(canvas.dataset.vertices).toBe('3');
  });

  describe('Shift while tracing a Polygon Lasso', () => {
    const shift = { shiftKey: true };
    const pressShift = (type: 'keydown' | 'keyup') => act(() => {
      window.dispatchEvent(new KeyboardEvent(type, { key: 'Shift', shiftKey: type === 'keydown', bubbles: true }));
    });
    const selectRightCorner = () => {
      const prior = rasterizePolygon([{ x: 60, y: 60 }, { x: 90, y: 60 }, { x: 90, y: 90 }, { x: 60, y: 90 }], { width: 100, height: 100 });
      act(() => useEditorStore.getState().setSelectionDirect(prior));
    };
    const valueAt = (x: number, y: number) => useEditorStore.getState().document!.selection!.data[y * 100 + x];

    it('straightens the live line and each new vertex to 45 degree steps', () => {
      const { canvas } = openEditor();
      click(canvas, [10, 10]);
      pointer(canvas, 'pointermove', [60, 22], shift);
      expect(polygonTrace().preview!.y).toBe(10);
      click(canvas, [60, 22], 1, shift);
      const [, second] = polygonTrace().points;
      expect(second!.y).toBe(10);
      expect(second!.x).toBeCloseTo(60, 6);
      click(canvas, [60, 40]);
      expect(polygonTrace().points[2]).toEqual({ x: 60, y: 40 });
    });

    it('straightens and frees the live line when Shift changes without a mouse move', () => {
      const { canvas } = openEditor();
      click(canvas, [10, 10]);
      pointer(canvas, 'pointermove', [60, 22]);
      pressShift('keydown');
      expect(polygonTrace().preview!.y).toBe(10);
      pressShift('keyup');
      expect(polygonTrace().preview).toEqual({ x: 60, y: 22 });
    });

    it('closes on the first vertex with Shift held and still replaces the old selection', () => {
      const { canvas } = openEditor();
      selectRightCorner();
      corners.slice(0, 3).forEach((point) => click(canvas, point));
      pressShift('keydown');
      expect(canvas.dataset.cursor).toBe('cursor-select-constrain');
      pointer(canvas, 'pointermove', [12, 11], shift);
      // Over the close target the line meets the pointer, so the target lights up.
      expect(polygonTrace().preview).toEqual({ x: 12, y: 11 });
      click(canvas, [12, 11], 1, shift);
      expect(canvas.dataset.vertices).toBe('0');
      expect(valueAt(45, 20)).toBe(1);
      expect(valueAt(75, 75)).toBe(0);
    });

    it('still adds when the first click held Shift', () => {
      const { canvas } = openEditor();
      selectRightCorner();
      click(canvas, corners[0], 1, shift);
      corners.slice(1, 3).forEach((point) => click(canvas, point));
      fireEvent.keyDown(document.activeElement!, { key: 'Enter' });
      expect(valueAt(45, 20)).toBe(1);
      expect(valueAt(75, 75)).toBe(1);
    });
  });

  describe('first-vertex close target at fit zoom (8 screen px)', () => {
    beforeEach(() => {
      useEditorStore.getState().setDocument(createBlankDocument(400, 400, 'Large lasso photo'));
      useEditorStore.setState({ viewport: { zoom: 0.25, panX: 0, panY: 0 } });
    });

    it('closes Polygon Lasso by clicking near the first vertex and does not start a new trace', () => {
      const { canvas } = openEditor();
      const before = useEditorStore.getState();
      corners.slice(0, 3).forEach((point) => click(canvas, point));
      // 6 screen px from vertex 0 is 24 document px at 25 %.
      click(canvas, [16, 10]);
      click(canvas, [16, 10], 2);
      const expected = rasterizePolygon(corners.slice(0, 3).map(([x, y]) => ({ x: x * 4, y: y * 4 })), { width: 400, height: 400 });
      expect(useEditorStore.getState().document?.selection?.data).toEqual(expected.data);
      expectOneSelectionAndUndo(canvas, before, 'Polygon lasso select');
    });

    it('does not close a two-point Polygon Lasso on its first vertex', () => {
      const { canvas } = openEditor();
      const before = useEditorStore.getState();
      corners.slice(0, 2).forEach((point) => click(canvas, point));
      click(canvas, [12, 10]);
      expect(canvas.dataset.vertices).toBe('3');
      expect(useEditorStore.getState().history).toBe(before.history);
    });

    it('closes Magnetic Lasso by clicking 6 screen px from the first anchor', () => {
      const { canvas } = openEditor('magneticLasso');
      const before = useEditorStore.getState();
      corners.slice(0, 3).forEach((point) => click(canvas, point));
      click(canvas, [16, 10]);
      expectOneSelectionAndUndo(canvas, before, 'Magnetic lasso select');
    });

    it('adds a vertex, not a close, just outside the screen radius', () => {
      const { canvas } = openEditor();
      corners.slice(0, 3).forEach((point) => click(canvas, point));
      click(canvas, [19, 10]);
      expect(canvas.dataset.vertices).toBe('4');
    });
  });
});
