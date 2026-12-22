// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { TOOL_LABELS } from '@/lib/shell/keymap';
import { newVectorPaint } from '@/lib/shell/toolStatus';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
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
  const draft = state.interaction?.type === 'pen' ? state.interaction : null;

  return (
    <section
      aria-label="Canvas"
      data-anchors={draft?.anchors.length ?? 0}
      id="canvas-workspace"
      onPointerDown={handlers.onPointerDown}
      onPointerUp={handlers.endPointer}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function selectPen() {
  render(<TooltipProvider><Toolbar /><Canvas /></TooltipProvider>);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  const rail = screen.getByRole('toolbar', { name: 'Editor tools' });
  const penTool = screen.getByRole('button', { name: new RegExp(`^${TOOL_LABELS.pen} tool`) });
  rail.scrollTo = vi.fn();
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  act(() => penTool.focus());
  fireEvent.click(penTool);
  expect(document.activeElement).toBe(penTool);
  expect(useEditorStore.getState().activeTool).toBe('pen');
  return { canvas, penTool };
}

const anchors = [[10, 10], [65, 25], [35, 70]] as const;

function press(canvas: HTMLElement, [clientX, clientY]: readonly [number, number], button = 0, shiftKey = false) {
  for (const type of ['pointerdown', 'pointerup']) {
    fireEvent(canvas, Object.assign(new MouseEvent(type, {
      bubbles: true, cancelable: true, clientX, clientY, button, shiftKey, buttons: type === 'pointerup' ? 0 : 1,
    }), { pointerId: 1, pointerType: 'mouse' }));
  }
}

function key(key: string) {
  fireEvent.keyDown(document.activeElement!, { key });
}

describe('keyboard ownership of Pen pointer gestures', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Pen focus'));
    useEditorStore.setState({
      activeTool: 'move', experienceMode: 'pro', hubOpen: false,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });

  it.each(['rail', 'canvas'] as const)('commits the same open path with one Enter starting from the %s', (initialFocus) => {
    const { canvas } = selectPen();
    if (initialFocus === 'canvas') act(() => canvas.focus());
    const before = useEditorStore.getState();
    anchors.forEach((point) => press(canvas, point));
    expect(canvas.dataset.anchors).toBe('3');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);

    key('Enter');

    const after = useEditorStore.getState();
    expect(after.document?.layers).toHaveLength(before.document!.layers.length + 1);
    expect(document.activeElement).toBe(canvas);
    expect(canvas.dataset.anchors).toBe('0');
    expect(activeLayerOf(after.document)?.vector?.shapes[0]?.path.subpaths).toEqual([{
      closed: false,
      anchors: anchors.map(([x, y]) => ({ x, y })),
    }]);
    expect(after.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(after.history.undoStack.at(-1)?.label).toBe('Add path layer');
    key('Enter');
    expect(useEditorStore.getState().history).toBe(after.history);

    act(() => after.undo());
    expect(useEditorStore.getState().document).toEqual(before.document);
    expect(useEditorStore.getState().history.undoStack).toEqual(before.history.undoStack);
  });

  it.each([['Escape', '0'], ['Backspace', '2'], ['Delete', '2']])(
    'handles %s in the draft without a document edit', (shortcut, remainingAnchors) => {
      const { canvas } = selectPen();
      const before = useEditorStore.getState();
      anchors.forEach((point) => press(canvas, point));
      expect(canvas.dataset.anchors).toBe('3');

      key(shortcut);

      expect(canvas.dataset.anchors).toBe(remainingAnchors);
      expect(document.activeElement).toBe(canvas);
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
    },
  );

  it('takes anchors back and puts them back with Undo and Redo, never touching the document', () => {
    const { canvas } = selectPen();
    const layerId = useEditorStore.getState().activeLayerId!;
    act(() => {
      useEditorStore.getState().setLayerName(layerId, 'One');
      useEditorStore.getState().setLayerName(layerId, 'Two');
      useEditorStore.getState().undo();
    });
    const before = useEditorStore.getState();
    expect([before.history.undoStack.length, before.history.redoStack.length]).toEqual([1, 1]);
    const documentUndo = vi.fn();
    window.addEventListener('keydown', documentUndo);
    const chord = (shiftKey = false, repeat = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey, repeat });
    const draft = () => useCanvasDraftHistoryStore.getState().draft;
    const untouched = () => {
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
      expect(documentUndo).not.toHaveBeenCalled();
    };
    try {
      expect(draft()).toBeNull();
      anchors.forEach((point) => press(canvas, point));
      expect(draft()).toMatchObject({ stepLabel: 'Pen anchor', canRedo: false });
      chord(true);
      expect(canvas.dataset.anchors).toBe('3');
      chord();
      chord();
      expect(canvas.dataset.anchors).toBe('1');
      expect(draft()).toMatchObject({ canRedo: true });
      chord(true);
      expect(canvas.dataset.anchors).toBe('2');
      act(() => draft()!.step('redo'));
      expect(canvas.dataset.anchors).toBe('3');
      expect(draft()).toMatchObject({ canRedo: false });

      // A new anchor retires the ones taken back.
      chord();
      press(canvas, [80, 80]);
      chord(true);
      expect(canvas.dataset.anchors).toBe('3');
      untouched();

      chord();
      chord(false, true);
      chord(false, true);
      expect(canvas.dataset.anchors).toBe('0');
      expect(draft()).toBeNull();
      // Still the same held key: it stops with the draft.
      chord(false, true);
      untouched();

      // The next press is the document's own Undo.
      expect(chord()).toBe(true);
      expect(documentUndo).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener('keydown', documentUndo);
    }
  });

  it.each([
    ['a text field', '<input data-target>'],
    ['the Ask composer', '<div data-automation-workspace-host data-ask-document-shortcuts><textarea data-target></textarea></div>'],
    ['an open dialog', '<div role="dialog" aria-modal="true"><button data-target>Close</button></div>'],
    ['an open menu', '<div role="menu"><div role="menuitem" tabindex="-1" data-target>Row</div></div>'],
  ])('leaves Undo and Redo pressed in %s alone while a path is unfinished', (_name, html) => {
    const { canvas } = selectPen();
    anchors.forEach((point) => press(canvas, point));
    const host = document.body.appendChild(document.createElement('div'));
    host.innerHTML = html;
    const reached = vi.fn();
    const target = host.querySelector<HTMLElement>('[data-target]')!;
    target.addEventListener('keydown', reached);
    try {
      act(() => target.focus());
      expect(fireEvent.keyDown(target, { key: 'z', metaKey: true })).toBe(true);
      expect(fireEvent.keyDown(target, { key: 'z', metaKey: true, shiftKey: true })).toBe(true);
      expect(reached).toHaveBeenCalledTimes(2);
      expect(canvas.dataset.anchors).toBe('3');
    } finally {
      host.remove();
    }
  });

  it.each([
    ['another tool', () => useEditorStore.getState().setActiveTool('brush')],
    ['another photo', () => useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Next photo'))],
  ])('gives Undo back to the document after moving to %s with a path unfinished', (_name, leave) => {
    const { canvas } = selectPen();
    anchors.forEach((point) => press(canvas, point));
    act(leave);
    expect(canvas.dataset.anchors).toBe('0');
    expect(useCanvasDraftHistoryStore.getState().draft).toBeNull();
    expect(fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true })).toBe(true);
  });

  it('keeps stepping the path when an Ask Keep and its Undo land while it is unfinished', () => {
    const { canvas } = selectPen();
    anchors.forEach((point) => press(canvas, point));
    const chord = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey });
    const before = useEditorStore.getState();
    act(() => { before.commitDocumentChange('Ask edit', before.document!, { ...before.document!, name: 'Kept' }); });
    const kept = useEditorStore.getState();
    const keep = kept.history.undoStack.at(-1)!;
    chord();
    expect(canvas.dataset.anchors).toBe('2');
    expect(useEditorStore.getState().history).toBe(kept.history);
    // Ask's own Undo names its command, so the open path neither takes it nor is changed by it.
    act(() => { expect(kept.undoExpectedCommand(keep).code).toBe('undone'); });
    expect(useEditorStore.getState().history.redoStack).toEqual([keep]);
    expect(canvas.dataset.anchors).toBe('2');
    chord(true);
    expect(canvas.dataset.anchors).toBe('3');
    expect(useEditorStore.getState().history.redoStack).toEqual([keep]);
  });

  it('commits the anchors Undo and Redo left, as one History step', () => {
    const { canvas } = selectPen();
    const depth = useEditorStore.getState().history.undoStack.length;
    anchors.forEach((point) => press(canvas, point));
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'y', ctrlKey: true });
    fireEvent.keyDown(document.activeElement!, { key: 'z', ctrlKey: true });
    key('Enter');
    const after = useEditorStore.getState();
    expect(activeLayerOf(after.document)?.vector?.shapes[0]?.path.subpaths[0]?.anchors).toEqual(anchors.slice(0, 2).map(([x, y]) => ({ x, y })));
    expect(after.history.undoStack).toHaveLength(depth + 1);
  });

  it('keeps a Shift-placed anchor on 45° from the last one, and still closes on the first', () => {
    const { canvas } = selectPen();
    press(canvas, [10, 10]);
    press(canvas, [60, 13], 0, true);
    press(canvas, [62, 70], 0, true);
    press(canvas, [12, 11], 0, true);
    const [subpath] = activeLayerOf(useEditorStore.getState().document)!.vector!.shapes[0]!.path.subpaths;
    expect(subpath!.closed).toBe(true);
    expect(subpath!.anchors).toHaveLength(3);
    expect(subpath!.anchors[1]!.y).toBeCloseTo(10);
    expect(subpath!.anchors[2]!.x).toBeCloseTo(subpath!.anchors[1]!.x);
  });

  it('takes up the shape under a Direct Selection press, but not a locked one', () => {
    const { canvas } = selectPen();
    const draw = (x: number) => {
      ([[x, 10], [x + 30, 10], [x + 30, 40], [x, 40], [x, 10]] as const).forEach((point) => press(canvas, point));
      return useEditorStore.getState().activeLayerId!;
    };
    const left = draw(5);
    const right = draw(60);
    act(() => useEditorStore.getState().setActiveTool('directSelect'));
    const { history } = useEditorStore.getState();

    press(canvas, [20, 25]);
    expect(useEditorStore.getState().activeLayerId).toBe(left);
    expect(useEditorStore.getState().history).toBe(history);

    act(() => useEditorStore.setState((state) => ({
      document: { ...state.document!, layers: state.document!.layers.map((layer) => (layer.id === right ? { ...layer, locked: true } : layer)) },
    })));
    press(canvas, [75, 25]);
    expect(useEditorStore.getState().activeLayerId).toBe(left);
  });

  it('lets go of the selected anchor on Escape in Direct Selection, with no edit', () => {
    const { canvas } = selectPen();
    anchors.forEach((point) => press(canvas, point));
    key('Enter');
    act(() => useEditorStore.getState().setActiveTool('directSelect'));
    const before = useEditorStore.getState();
    act(() => before.setVectorSelection({ shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 }));
    expect(useEditorStore.getState().vectorSelection).not.toBeNull();

    key('Escape');

    expect(useEditorStore.getState().vectorSelection).toBeNull();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('leaves Enter with the rail if the person focuses it again', () => {
    const { canvas, penTool } = selectPen();
    const before = useEditorStore.getState();
    anchors.forEach((point) => press(canvas, point));
    act(() => penTool.focus());

    key('Enter');

    expect(document.activeElement).toBe(penTool);
    expect(canvas.dataset.anchors).toBe('3');
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it('leaves focus on the rail after a pan or an off-photo press', () => {
    const { canvas, penTool } = selectPen();
    press(canvas, anchors[0], 1);
    expect(document.activeElement).toBe(penTool);
    press(canvas, [120, 120]);
    expect(document.activeElement).toBe(penTool);
    expect(canvas.dataset.anchors).toBe('0');
  });

  it('does not stack a second anchor when the last one is double-clicked', () => {
    const { canvas } = selectPen();
    anchors.forEach((point) => press(canvas, point));
    press(canvas, [36, 71]);
    expect(canvas.dataset.anchors).toBe('3');
    press(canvas, [45, 80]);
    expect(canvas.dataset.anchors).toBe('4');
  });

  it('still closes and commits a path when the first anchor is clicked', () => {
    const { canvas, penTool } = selectPen();
    const before = useEditorStore.getState();
    anchors.forEach((point) => press(canvas, point));
    act(() => penTool.focus());

    press(canvas, anchors[0]);

    const after = useEditorStore.getState();
    expect(document.activeElement).toBe(canvas);
    expect(canvas.dataset.anchors).toBe('0');
    expect(activeLayerOf(after.document)?.vector?.shapes[0]?.path.subpaths).toEqual([{
      closed: true,
      anchors: anchors.map(([x, y]) => ({ x, y })),
    }]);
    expect(after.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
  });

  it.each([
    [true, false], [false, true], [true, true], [false, false],
  ])('draws what the options row says with Fill %s and Stroke %s', (vectorFillEnabled, vectorStrokeEnabled) => {
    const initial = useEditorStore.getState().toolOptions;
    useEditorStore.getState().updateToolOptions({ vectorFillEnabled, vectorStrokeEnabled });
    try {
      const row = newVectorPaint('pen', useEditorStore.getState().toolOptions);
      const { canvas } = selectPen();
      const drawn = () => activeLayerOf(useEditorStore.getState().document)?.vector?.shapes[0];

      anchors.forEach((point) => press(canvas, point));
      key('Enter');
      expect(drawn()?.path.subpaths[0]?.closed).toBe(false);
      expect(drawn()?.fill.enabled).toBe(row.fill);
      expect(drawn()?.stroke.enabled).toBe(row.stroke);

      anchors.forEach((point) => press(canvas, point));
      press(canvas, anchors[0]);
      expect(drawn()?.path.subpaths[0]?.closed).toBe(true);
      expect(drawn()?.fill.enabled).toBe(row.fill);
      expect(drawn()?.stroke.enabled).toBe(row.stroke);
    } finally {
      useEditorStore.getState().updateToolOptions(initial);
    }
  });

  it('strokes a straight line drawn with Fill alone, which would otherwise paint nothing', () => {
    const { canvas } = selectPen();
    press(canvas, anchors[0]);
    press(canvas, anchors[1]);
    key('Enter');
    expect(activeLayerOf(useEditorStore.getState().document)?.vector?.shapes[0]?.stroke.enabled).toBe(true);
  });

  it.each(['first anchor', 'closing anchor'] as const)('drops the %s press when focus switches documents', (anchor) => {
    const { canvas, penTool } = selectPen();
    if (anchor === 'closing anchor') {
      anchors.forEach((point) => press(canvas, point));
      act(() => penTool.focus());
    }
    vi.mocked(canvas.setPointerCapture).mockClear();
    const replacement = createBlankDocument(100, 100, 'Another document');
    penTool.addEventListener('blur', () => useEditorStore.getState().setDocument(replacement), { once: true });

    press(canvas, anchors[0]);

    expect(useEditorStore.getState().document?.id).toBe(replacement.id);
    expect(canvas.dataset.anchors).toBe('0');
    expect(canvas.setPointerCapture).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.layers).toEqual(replacement.layers);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
