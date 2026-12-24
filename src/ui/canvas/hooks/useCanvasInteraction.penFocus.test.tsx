// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import * as bundleModule from '@/engine/agentDocumentGeometryResources';
import type { Compositor } from '@/engine/Compositor';
import * as resourceModule from '@/engine/documentGeometryResources';
import { estimateDocumentGeometryResourceByteAccounting, planDocumentGeometryResources } from '@/engine/documentGeometryResources';
import * as documentGeometryModule from '@/lib/document/documentGeometry';
import { planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { canvasDraftRedoLabel, canvasDraftUndoLabel, redoCanvasDraft } from '@/lib/shell/canvasDraftUndo';
import { TOOL_LABELS, useGlobalKeymap } from '@/lib/shell/keymap';
import { newVectorPaint } from '@/lib/shell/toolOptionControls';
import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { Toolbar } from '@/ui/layout/Toolbar';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { executeCheckedGeometry } from '@/ui/canvas/manualGeometryTransaction';
import { penPathLeftBehindMessage } from '@/ui/canvas/textEditCopy';
import { HistoryPanel } from '@/ui/panels/HistoryPanel';
import { TooltipProvider } from '@/ui/primitives';

import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

const canvasToast = vi.fn();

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
    openImageInDocumentTab: async () => undefined, showToast: canvasToast, setCursor: editor.setCursor,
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
      data-points={JSON.stringify(draft?.anchors.map(({ x, y }) => [x, y]) ?? [])}
      id="canvas-workspace"
      onPointerDown={handlers.onPointerDown}
      onPointerUp={handlers.endPointer}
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

function selectPen() {
  render(<TooltipProvider><Toolbar /><Keymap /><Canvas /></TooltipProvider>);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  const rail = screen.getByRole('toolbar', { name: 'Editor tools' });
  // The slot shows the tool used last in it, so use Pen once and put it down.
  act(() => useEditorStore.getState().setActiveTool('pen'));
  act(() => useEditorStore.getState().setActiveTool('move'));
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
    canvasToast.mockReset();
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
    act(() => useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'One'));
    const before = useEditorStore.getState();
    const chord = (shiftKey = false, repeat = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey, repeat });
    const untouched = () => {
      expect(useEditorStore.getState().document).toBe(before.document);
      expect(useEditorStore.getState().history).toBe(before.history);
    };
    expect(canvasDraftUndoLabel()).toBeNull();
    anchors.forEach((point) => press(canvas, point));
    expect([canvasDraftUndoLabel(), canvasDraftRedoLabel()]).toEqual(['Pen anchor', null]);
    chord(true);
    expect(canvas.dataset.anchors).toBe('3');
    chord();
    chord();
    expect([canvas.dataset.anchors, canvasDraftRedoLabel()]).toEqual(['1', 'Pen anchor']);
    chord(true);
    expect(canvas.dataset.anchors).toBe('2');
    act(() => { redoCanvasDraft(); });
    expect([canvas.dataset.anchors, canvasDraftRedoLabel()]).toEqual(['3', null]);

    // A new anchor retires the ones taken back.
    chord();
    press(canvas, [80, 80]);
    chord(true);
    expect(canvas.dataset.anchors).toBe('3');
    untouched();

    chord();
    chord(false, true);
    chord(false, true);
    expect([canvas.dataset.anchors, canvasDraftUndoLabel()]).toEqual(['0', null]);
    // Still the same held key: it stops with the draft. The next press is the document's own Undo.
    chord(false, true);
    untouched();
    chord();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before.history.undoStack.length - 1);
  });

  it.each(['Enter', 'click'] as const)('the History panel Redo button does what it names, pressed by %s', (how) => {
    const { canvas } = selectPen();
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    const chord = () => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true });
    const guides = () => useEditorStore.getState().document!.guides.length;
    act(() => useEditorStore.getState().addGuide('vertical', 20));
    chord();
    anchors.forEach((point) => press(canvas, point));
    chord(); chord(); chord();
    const button = screen.getAllByRole('button').find((b) => /^Redo/.test(b.getAttribute('aria-label') ?? ''))!;
    expect(button.getAttribute('aria-label')).toMatch(/Pen anchor/);
    act(() => button.focus());
    // A browser turns an Enter keydown nobody prevented into a click on the button.
    const go = how === 'click' || fireEvent.keyDown(button, { key: 'Enter' });
    if (go) fireEvent.click(button);
    expect({ anchors: canvas.dataset.anchors, guides: guides() }).toEqual({ anchors: '1', guides: 0 });
  });

  it.each(['Undo'] as const)('Enter on the History %s button takes back a point instead of finishing the path', () => {
    const { canvas } = selectPen();
    render(<CanvasActionsProvider><TooltipProvider><HistoryPanel /></TooltipProvider></CanvasActionsProvider>);
    anchors.forEach((point) => press(canvas, point));
    const button = screen.getAllByRole('button').find((b) => /^Undo/.test(b.getAttribute('aria-label') ?? ''))!;
    act(() => button.focus());
    if (fireEvent.keyDown(button, { key: 'Enter' })) fireEvent.click(button);
    expect({ anchors: canvas.dataset.anchors, layers: useEditorStore.getState().document!.layers.length }).toEqual({ anchors: '2', layers: 1 });
  });

  it('redoes all three undone pen points then the older undone guide, naming each truly, and drops them on Escape or tool change', () => {
    const { canvas } = selectPen();
    const chord = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey });
    const guides = () => useEditorStore.getState().document!.guides.length;
    const redoName = () => canvasDraftRedoLabel() ?? useEditorStore.getState().history.redoStack.at(-1)?.label ?? null;

    act(() => useEditorStore.getState().addGuide('vertical', 20));
    expect(guides()).toBe(1);
    chord();
    expect([guides(), redoName()]).toEqual([0, 'Add vertical guide']);

    anchors.forEach((point) => press(canvas, point));
    expect(canvas.dataset.anchors).toBe('3');
    chord();
    chord();
    chord();
    expect([canvas.dataset.anchors, guides(), redoName()]).toEqual(['0', 0, 'Pen anchor']);

    const afterRedo = [];
    for (let step = 0; step < 4; step += 1) {
      const label = redoName();
      chord(true);
      afterRedo.push([label, canvas.dataset.anchors, guides()]);
    }
    expect(afterRedo).toEqual([
      ['Pen anchor', '1', 0],
      ['Pen anchor', '2', 0],
      ['Pen anchor', '3', 0],
      ['Add vertical guide', '3', 1],
    ]);

    // Escape after undoing points drops the path's Redo entries for good.
    chord();
    chord();
    expect(canvasDraftRedoLabel()).toBe('Pen anchor');
    key('Escape');
    expect([canvas.dataset.anchors, canvasDraftRedoLabel()]).toEqual(['0', null]);
    chord(true);
    expect(canvas.dataset.anchors).toBe('0');

    // Under another tool Redo is the document's; back on the Pen the path starts again from its first point.
    anchors.forEach((point) => press(canvas, point));
    chord();
    chord();
    chord();
    expect(canvasDraftRedoLabel()).toBe('Pen anchor');
    act(() => useEditorStore.getState().setActiveTool('brush'));
    expect(canvasDraftRedoLabel()).toBeNull();
    act(() => useEditorStore.getState().setActiveTool('pen'));
    expect(canvasDraftRedoLabel()).toBe('Pen anchor');
    chord(true);
    expect(canvas.dataset.anchors).toBe('1');
  });

  it('keeps an unfinished path while another tool is used, and goes on from it', () => {
    const { canvas } = selectPen();
    const chord = (shiftKey = false) => fireEvent.keyDown(canvas, { key: 'z', metaKey: true, shiftKey });
    const tool = (id: 'move' | 'hand' | 'crop' | 'lasso' | 'pen') => act(() => useEditorStore.getState().setActiveTool(id));
    anchors.forEach((point) => press(canvas, point));
    chord();
    for (const other of ['move', 'crop', 'lasso', 'hand'] as const) {
      tool(other);
      expect(canvas.dataset.anchors).toBe(other === 'hand' ? '2' : '0');
      tool('pen');
      expect(canvas.dataset.anchors).toBe('2');
    }

    // An edit made under the other tool is newer than every point, and Redo of the point outlives a tool change.
    chord(true);
    expect(canvas.dataset.anchors).toBe('3');
    tool('move');
    act(() => useEditorStore.getState().addGuide('vertical', 20));
    tool('pen');
    chord();
    expect([canvas.dataset.anchors, useEditorStore.getState().document!.guides.length]).toEqual(['3', 0]);
    chord();
    chord();
    expect(canvas.dataset.anchors).toBe('1');
    chord(true);
    press(canvas, [80, 80]);
    expect(canvas.dataset.anchors).toBe('3');

    act(() => canvas.focus());
    key('Enter');
    expect(activeLayerOf(useEditorStore.getState().document)?.vector?.shapes[0]?.path.subpaths[0]?.anchors)
      .toEqual([[10, 10], [65, 25], [80, 80]].map(([x, y]) => ({ x, y })));
    tool('move');
    tool('pen');
    expect(canvas.dataset.anchors).toBe('0');
  });

  // One checked whole-photo step, as Image > Crop and the rest make it, on a photo with no pixels of its own.
  const changePhoto = async (operation: DocumentGeometryOperation) => {
    const initial = useEditorStore.getState();
    const beforeDocument = initial.document!;
    const planned = planDocumentGeometry(beforeDocument, operation);
    if (planned.kind !== 'planned') throw new Error('The test step was not planned.');
    const work = planDocumentGeometryResources(planned);
    expect(work.beforePlan).toHaveLength(0);
    const runtime = {
      caps: { maxTextureSize: 4096 }, isContextLost: () => false, prepareAgentDocumentGeometryResources: async () => undefined,
    } as unknown as Compositor;
    await act(async () => {
      expect(await executeCheckedGeometry({
        planned, runtime, work, beforeDocument, initial, operation, showToast: vi.fn(),
        accounting: estimateDocumentGeometryResourceByteAccounting(work, 'float16', 1_000_000),
        companion: undefined, bridge: initial.resourceBridge!, compositorRef: { current: runtime }, sourceDocumentEditIsActive: () => false,
        bundleModule, documentGeometryModule, resourceModule, afterTransform: undefined, historyLabel: undefined,
        fitViewportOnAspectChange: false, fitViewportOnSizeChange: false,
      })).toBeTruthy();
    });
  };
  const shown = (canvas: HTMLElement) => JSON.parse(canvas.dataset.points!) as [number, number][];

  it.each([
    ['crop', { kind: 'crop', x: 5, y: 8, width: 80, height: 70 }, [[5, 2], [60, 17], [30, 62]]],
    ['Image Size', { kind: 'scale-image', width: 200, height: 50 }, [[20, 5], [130, 12.5], [70, 35]]],
    ['Canvas Size', { kind: 'resize-canvas', width: 140, height: 120, anchor: 'center' }, [[30, 20], [85, 35], [55, 80]]],
    ['a turn', { kind: 'rotate-90-cw' }, [[90, 10], [75, 65], [30, 35]]],
    ['a half turn', { kind: 'rotate-180' }, [[90, 90], [35, 75], [65, 30]]],
    ['a flip', { kind: 'flip-horizontal' }, [[90, 10], [35, 25], [65, 70]]],
  ] as const)('moves an unfinished path with the picture on %s, and back on Undo', async (_name, operation, moved) => {
    useEditorStore.getState().setDocument({ ...createBlankDocument(100, 100, 'Moving'), layers: [], activeLayerId: null });
    const { canvas } = selectPen();
    const chord = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey });
    const tool = (id: 'move' | 'pen') => act(() => useEditorStore.getState().setActiveTool(id));
    anchors.forEach((point) => press(canvas, point));

    // Put away under another tool while the photo changes.
    tool('move');
    await changePhoto(operation);
    tool('pen');
    expect(shown(canvas)).toEqual(moved);
    tool('move');
    act(() => useEditorStore.getState().undo());
    tool('pen');
    expect(shown(canvas)).toEqual(anchors);
    act(() => useEditorStore.getState().redo());
    expect(shown(canvas)).toEqual(moved);

    // On the canvas: Undo takes the photo step first, then the points, and Redo returns them in turn.
    chord();
    expect(shown(canvas)).toEqual(anchors);
    chord();
    expect(shown(canvas)).toEqual(anchors.slice(0, 2));
    chord(true);
    expect(shown(canvas)).toEqual(anchors);
    chord(true);
    expect(shown(canvas)).toEqual(moved);
    press(canvas, [50, 40]);
    chord();
    chord();
    chord(true);
    expect(shown(canvas)).toEqual(moved);
    chord(true);
    expect(shown(canvas)).toEqual([...moved, [50, 40]]);
  });

  it('removes a path it cannot place after the photo changed size, and says so', () => {
    const { canvas } = selectPen();
    anchors.forEach((point) => press(canvas, point));
    act(() => useEditorStore.getState().setActiveTool('move'));
    const before = useEditorStore.getState();
    act(() => { before.commitDocumentChange('Automation size', before.document!, { ...before.document!, width: 80 }); });
    expect(canvasToast).toHaveBeenCalledExactlyOnceWith(penPathLeftBehindMessage, 'info');
    act(() => useEditorStore.getState().setActiveTool('pen'));
    expect(canvas.dataset.anchors).toBe('0');
  });

  it('forgets an abandoned path, and shows a kept one only on its own photo', () => {
    const { canvas } = selectPen();
    const first = useEditorStore.getState().document!;
    anchors.forEach((point) => press(canvas, point));
    act(() => useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Next photo')));
    expect(canvas.dataset.anchors).toBe('0');
    act(() => useEditorStore.getState().setActiveTool('move'));
    act(() => useEditorStore.getState().setActiveTool('pen'));
    expect(canvas.dataset.anchors).toBe('0');
    act(() => useEditorStore.getState().setDocument(first));
    expect(canvas.dataset.anchors).toBe('3');
    act(() => canvas.focus());
    key('Escape');
    act(() => useEditorStore.getState().setActiveTool('move'));
    act(() => useEditorStore.getState().setActiveTool('pen'));
    expect(canvas.dataset.anchors).toBe('0');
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
    expect(canvasDraftUndoLabel()).toBeNull();
  });

  it('takes back an Ask Keep that landed on an unfinished path first, and the path stays', () => {
    const { canvas } = selectPen();
    anchors.forEach((point) => press(canvas, point));
    const chord = (shiftKey = false) => fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true, shiftKey });
    const before = useEditorStore.getState();
    act(() => { before.commitDocumentChange('Ask edit', before.document!, { ...before.document!, name: 'Kept' }); });
    chord();
    expect([canvas.dataset.anchors, useEditorStore.getState().document!.name]).toEqual(['3', before.document!.name]);
    chord();
    expect(canvas.dataset.anchors).toBe('2');
    // Redo returns them in the opposite order.
    chord(true);
    expect([canvas.dataset.anchors, useEditorStore.getState().document!.name]).toEqual(['3', before.document!.name]);
    chord(true);
    expect(useEditorStore.getState().document!.name).toBe('Kept');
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
