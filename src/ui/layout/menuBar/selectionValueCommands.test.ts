// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SELECTION_COMMAND_VALUES } from '@/lib/automation/recipe/commandValues/sel';
import { executePreparedEditorCommand, prepareEditorCommandExecution } from '@/lib/automation/recipe/editorCommandExecution';
import { editorCommandAutomationMeta, type EditorCommandSource } from '@/lib/automation/recipe/editorCommands';
import { historyRecordedWitnessV1, readHistoryRecordedPayloadV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { refinementMask, type RefinementKind } from '@/lib/selection/refinementMask';
import { createBlankDocument } from '@/model/Document';
import { createEmptySelection, createSelectionFromMask } from '@/model/Selection';
import { ensureSelectionBlockSummary } from '@/model/selectionBlockSummary';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { RefinementWorkerRequest } from '@/ui/canvas/selection-refinement-lazy/refinement.worker';
import { runSelectionRefinement } from '@/ui/canvas/selection-refinement-lazy/runSelectionRefinement';
import { savedSelectionCommand, selectionRefinementCommand } from './selectionValueCommands';
import { selectRectangleCommand } from './selectRectangleCommand';

const SIDE = 24;
const box = (left: number, right: number) => createSelectionFromMask(SIDE, SIDE, Float32Array.from({ length: SIDE * SIDE },
  (_, i) => (i % SIDE >= left && i % SIDE < right && i >= SIDE * 6 && i < SIDE * 18 ? 1 : 0)));
const initial = useEditorStore.getState();
const store = () => useEditorStore.getState();
const isFree = vi.fn(() => true);

class RefinementWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  postMessage(request: RefinementWorkerRequest) {
    if (request.type === 'finish-edge' || request.type === 'release' || !request.source) return;
    const result = refinementMask(request.source, request.kind === 'edge' ? 'feather' : request.kind, request.radius);
    queueMicrotask(() => this.onmessage?.({ data: { type: 'result', requestId: 1, result, summary: ensureSelectionBlockSummary(result) } }));
  }
  terminate() { /* nothing runs */ }
}

const actions = {
  openSelectionRefinement: (kind: RefinementKind, radius: number) => runSelectionRefinement({ kind, radius, before: store().document, isFree, refineEdge: async () => null }),
} as unknown as CanvasActions;
const noWindow = () => { throw new Error('opened a window'); };

function run(id: string, parameters: Record<string, unknown>) {
  const kind = { feather: 'feather', grow: 'grow', shrink: 'shrink', smooth: 'smooth', border: 'border', 'refine-edge': 'edge' }[id.slice('editor.select.'.length)] as RefinementKind | undefined;
  const source: EditorCommandSource = {
    automation: editorCommandAutomationMeta('Select', id, { id, requiresInput: true, sideEffect: 'reversible-edit' }),
    enabled: true, group: 'Select', id, title: id,
    run: id === 'editor.select.rectangle' ? selectRectangleCommand()
      : id.endsWith('save-selection') ? savedSelectionCommand('save') : id.endsWith('load-selection') ? savedSelectionCommand('load')
      : selectionRefinementCommand(actions, noWindow, kind),
  };
  return executePreparedEditorCommand(prepareEditorCommandExecution([source], { id, parameters }));
}

beforeEach(() => {
  vi.stubGlobal('Worker', RefinementWorker);
  isFree.mockReturnValue(true);
  useEditorStore.setState({ ...initial, document: { ...createBlankDocument(SIDE, SIDE, 'Values'), selection: box(6, 18) }, history: createHistoryState(), savedSelections: {}, hubOpen: false });
});
afterEach(() => { vi.unstubAllGlobals(); useEditorStore.setState(initial, true); });

it('runs every command with values as one step that one Undo takes back', async () => {
  store().saveActiveSelection();
  store().setSelectionDirect(box(10, 22));
  for (const id of Object.keys(SELECTION_COMMAND_VALUES)) {
    const before = store().document!, saved = store().savedSelectionsForDocument(), steps = store().history.undoStack.length;
    const { result } = await run(id, id === 'editor.select.rectangle' ? { x: 2, y: 4, width: 10, height: 8, mode: 'replace' }
      : id.endsWith('-selection') && id.startsWith('editor.select') ? { mode: 'add', slot: 1 }
      : id.startsWith('editor.layer') ? { adjustment: 'shrink', radius: 2 } : { radius: 2 });
    expect(result, id).toMatchObject({ sideEffect: 'document', documentRevisionBefore: before.revision, documentRevisionAfter: store().document!.revision });
    expect(store().history.undoStack.length, id).toBe(steps + 1);
    store().undo();
    expect(store().document?.selection, id).toBe(before.selection);
    expect(store().savedSelectionsForDocument(), id).toBe(saved);
  }
});

it('joins the active selection to a saved one in the asked way', async () => {
  store().saveActiveSelection();
  store().setSelectionDirect(box(10, 22));
  const columns = () => { const { x, w } = store().savedSelectionsForDocument()[0]!.bounds; return [x, x + w]; };
  for (const [mode, expected] of [['add', [6, 22]], ['subtract', [6, 10]], ['intersect', [10, 18]], ['replace', [10, 22]]] as const) {
    await run('editor.select.save-selection', { mode, slot: 1 });
    expect(columns(), mode).toEqual(expected);
    store().undo();
    expect(columns(), mode).toEqual([6, 18]);
  }
});

it('refuses what does not fit, names the way on and leaves the photo alone', async () => {
  store().saveActiveSelection();
  const untouched = async (id: string, parameters: Record<string, unknown>, message: RegExp) => {
    const { document, history, savedSelections } = store();
    await expect(run(id, parameters)).rejects.toThrow(message);
    expect(store()).toMatchObject({ document, history, savedSelections });
  };
  await untouched('editor.select.feather', { radius: 5000 }, /params-out-of-bounds/);
  await untouched('editor.select.shrink', { radius: 20 }, /smaller radius/);
  await untouched('editor.select.load-selection', { mode: 'replace', slot: 3 }, /no higher than 1/);
  await untouched('editor.select.save-selection', { mode: 'replace', slot: 4 }, /slot 2/);
  await untouched('editor.select.save-selection', { mode: 'subtract', slot: 1 }, /nothing selected/);
  isFree.mockReturnValue(false);
  await untouched('editor.select.grow', { radius: 2 }, /run-no-op/);
  isFree.mockReturnValue(true);
  store().setSelectionDirect(createEmptySelection(SIDE, SIDE));
  await untouched('editor.select.border', { radius: 2 }, /editor\.select\.subject/);
});

it('selects a rectangle in all four modes with Marquee select history label and refuses invalid boxes', async () => {
  // Even when the user last picked Elliptical Marquee, numeric Select Rectangle records marquee-rectangle and leaves the tool option alone.
  store().updateToolOptions({ marqueeShape: 'ellipse' });
  for (const [mode, expected] of [
    ['replace', { x: 2, y: 4, w: 8, h: 16 }],
    ['add', { x: 2, y: 4, w: 16, h: 16 }],
    ['subtract', { x: 10, y: 6, w: 8, h: 12 }],
    ['intersect', { x: 6, y: 6, w: 4, h: 12 }],
  ] as const) {
    const before = store().document!;
    const { result } = await run('editor.select.rectangle', { x: 2, y: 4, width: 8, height: 16, mode });
    expect(result, mode).toMatchObject({ sideEffect: 'document', documentRevisionBefore: before.revision, documentRevisionAfter: store().document!.revision });
    expect(store().document?.selection?.bounds, mode).toEqual(expected);
    const cmd = store().history.undoStack.at(-1)!;
    expect(cmd.label, mode).toBe('Marquee select');
    expect(readHistoryRecordedPayloadV1(historyRecordedWitnessV1(cmd), cmd)?.payload, mode).toMatchObject({ kind: 'selection', selectionKind: 'marquee-rectangle', mode });
    expect(store().toolOptions.marqueeShape, mode).toBe('ellipse');
    store().undo();
    expect(store().document?.selection, mode).toBe(before.selection);
  }

  // Human invocation activates Rectangular Marquee with valid marqueeShape `'rectangle'`.
  selectRectangleCommand()();
  expect(store().activeTool).toBe('marquee');
  expect(store().toolOptions.marqueeShape).toBe('rectangle');

  const before = store().document!;
  await expect(run('editor.select.rectangle', { x: 20, y: 0, width: 10, height: 10, mode: 'replace' })).rejects.toThrow(/24 × 24 px/);
  await expect(run('editor.select.rectangle', { x: 0, y: 0, width: 4, height: 4, mode: 'intersect' })).rejects.toThrow(/overlap/);
  await expect(run('editor.select.rectangle', { x: 0, y: 0, width: 24, height: 24, mode: 'subtract' })).rejects.toThrow(/nothing selected/);
  // L-shaped mask: bounding box covers [2..14)x[2..14), but [8..14)x[8..14) has zero pixels inside the bounds.
  const lMask = createSelectionFromMask(SIDE, SIDE, Float32Array.from({ length: SIDE * SIDE }, (_, i) => {
    const px = i % SIDE, py = Math.floor(i / SIDE);
    return (px >= 2 && px < 8 && py >= 2 && py < 14) || (px >= 2 && px < 14 && py >= 2 && py < 8) ? 1 : 0;
  }));
  store().setSelectionDirect(lMask);
  const afterL = store().document!;
  await expect(run('editor.select.rectangle', { x: 8, y: 8, width: 6, height: 6, mode: 'intersect' })).rejects.toThrow(/overlap/);
  expect(store().document).toBe(afterL);
  store().undo();
  expect(store().document).toBe(before);
});
