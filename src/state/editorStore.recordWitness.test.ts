import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  historyRecordedWitnessV1,
  readHistoryRecipeMintTransitionV1,
  readHistoryRecordedPayloadV1,
} from '@/lib/automation/recipe/historyRecipeMintWitness';
import { mintHistoryRecipeV1 } from '@/lib/automation/recipe/historyRecipeRecorder';
import { SUBJECT_SELECTION_COPY } from '@/lib/selection/subjectSelectionCopy';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { rasterizeEllipse, rasterizeRectangle } from '@/model/Selection';
import type { Command } from '@/state/history';

import { useEditorStore } from './editorStore';
import { createHistoryState } from './history';

// Recorded-only witnesses (lane rec-witness): History commands that carry no
// closed recipe step keep a local context payload, read through the module's
// own WeakMaps. Synthetic documents only; no photo data.
vi.mock('@/lib/text/text', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/text')>(),
  renderTextToPixels: vi.fn((_text, width: number, height: number) => new Uint8Array(width * height * 4).fill(37)),
}));

const WIDTH = 200;
const HEIGHT = 100;
const store = () => useEditorStore.getState();
const top = (): Command => store().history.undoStack.at(-1)!;
const payloadOf = (command: Command) => readHistoryRecordedPayloadV1(historyRecordedWitnessV1(command), command);

beforeEach(() => {
  const ctx = {
    font: '', textAlign: 'left', textBaseline: 'top',
    measureText(text: string) {
      const fontSize = Number(/([0-9.]+)px/.exec(this.font)?.[1] ?? 24);
      return { width: text.length * fontSize / 3, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * fontSize / 3,
        actualBoundingBoxAscent: 0, actualBoundingBoxDescent: fontSize * 5 / 24 };
    },
  };
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => ctx }) });
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });
  store().setResourceBridge(null);
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name: 'Record', width: WIDTH }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history: createHistoryState(120, 1024 * 1024 * 1024),
  });
});

afterEach(() => {
  store().updateToolOptions({ marqueeShape: 'rectangle' });
  store().clearHistory();
  vi.unstubAllGlobals();
});

describe('recorded witnesses through the production store actions', () => {
  it('Select Subject records the subject kind and canvas-fraction bbox, never the mask', () => {
    const subject = rasterizeRectangle({ x: 50, y: 25, w: 100, h: 50 }, { width: WIDTH, height: HEIGHT });
    store().setSelectionDirect(subject, SUBJECT_SELECTION_COPY.subject);
    const command = top();
    expect(command.label).toBe('Select Subject');
    const read = payloadOf(command);
    expect(read).toEqual({ producer: 'operator-selection', payload: {
      kind: 'selection', selectionKind: 'select-subject', mode: 'replace', subjectKind: 'subject',
      bbox: { x: 0.25, y: 0.25, w: 0.5, h: 0.5 },
    } });
    expect(JSON.stringify(read).length).toBeLessThan(400);
    // The closed recipe path is untouched: no mint witness, recorder blocker unchanged.
    expect(command.recipeMintWitness).toBeUndefined();
    expect(readHistoryRecipeMintTransitionV1(historyRecordedWitnessV1(command), command)).toBeNull();
    expect(mintHistoryRecipeV1(store().history.undoStack, { startIndex: 0, endIndex: 0 }, { name: '', description: '' }).blockers)
      .toEqual([{ historyIndex: 0, label: 'Select Subject', reason: 'missing-exact-step' }]);
  });

  it('Select Background added to a selection records its mode and kind', () => {
    store().applySelection(rasterizeRectangle({ x: 0, y: 0, w: 20, h: 100 }, { width: WIDTH, height: HEIGHT }), 'add', SUBJECT_SELECTION_COPY.background);
    expect(payloadOf(top())?.payload).toMatchObject({ selectionKind: 'select-background', mode: 'add', subjectKind: 'background', bbox: { x: 0, y: 0, w: 0.1, h: 1 } });
  });

  it.each(['replace', 'add', 'subtract'] as const)('marquee %s records mode, shape and operand bbox', (mode) => {
    store().applySelection(rasterizeRectangle({ x: 20, y: 10, w: 100, h: 60 }, { width: WIDTH, height: HEIGHT }), 'replace', 'Marquee select');
    store().updateToolOptions({ marqueeShape: 'ellipse' });
    store().applySelection(rasterizeEllipse({ x: 40, y: 20, w: 40, h: 40 }, { width: WIDTH, height: HEIGHT }), mode, 'Marquee select');
    const payload = payloadOf(top())?.payload;
    expect(payload).toMatchObject({ kind: 'selection', selectionKind: 'marquee-ellipse', mode, subjectKind: null });
    expect(payload?.kind === 'selection' && payload.bbox).toEqual({ x: 0.2, y: 0.2, w: 0.2, h: 0.4 });
    const first = store().history.undoStack.at(-2)!;
    expect(payloadOf(first)?.payload).toMatchObject({ selectionKind: 'marquee-rectangle', mode: 'replace' });
  });

  it('select all, invert and select none record their kinds', () => {
    store().selectAll();
    expect(payloadOf(top())?.payload).toMatchObject({ selectionKind: 'select-all', bbox: { x: 0, y: 0, w: 1, h: 1 } });
    store().applySelection(rasterizeRectangle({ x: 0, y: 0, w: 100, h: 100 }, { width: WIDTH, height: HEIGHT }), 'replace', 'Marquee select');
    store().invertSelection();
    expect(payloadOf(top())?.payload).toMatchObject({ selectionKind: 'invert', mode: 'replace' });
    store().selectNone();
    expect(payloadOf(top())?.payload).toEqual({ kind: 'selection', selectionKind: 'select-none', mode: 'replace', bbox: null, subjectKind: null });
  });

  it.each(['look', 'group'])('automated Canvas Size refuses a %s with a mask before anything changes', kind => {
    const size = { width: WIDTH, height: HEIGHT }, before = store().document!;
    const layer = kind === 'look' ? { ...createAdjustmentLayer({ id: 'masked', name: 'Look', ...size, effects: [] }), hasMask: true }
      : createGroupLayer({ id: 'masked', name: 'Group', ...size, hasMask: true });
    const document = { ...before, layers: [...before.layers, layer] };
    useEditorStore.setState({ document });
    const history = store().history, token = store().acquireDocumentIsolation(document.id, { mode: 'strict' });
    try {
      expect(() => store().resizeCanvas(300, 120, 'center', { isolationToken: token })).toThrow('mask');
      expect(store().document).toBe(document);
      expect(store().history).toBe(history);
      // The size it already has moves no mask.
      expect(() => store().resizeCanvas(WIDTH, HEIGHT, 'center', { isolationToken: token })).not.toThrow();
    } finally { store().releaseDocumentIsolation(token, () => true); }
  });

  it('resize canvas records width, height, anchor and the canvas before it', () => {
    const token = store().acquireDocumentIsolation(store().document!.id, { mode: 'strict' });
    store().resizeCanvas(300, 120, 'bottom-right', { isolationToken: token });
    const command = top();
    store().releaseDocumentIsolation(token, () => true);
    expect(command.label).toBe('Canvas size');
    expect(payloadOf(command)).toEqual({ producer: 'operator-resize-canvas', payload: { kind: 'resize-canvas', width: 300, height: 120, anchor: 'bottom-right', of: { width: WIDTH, height: HEIGHT } } });
    expect(command.recipeMintWitness).toBeUndefined();
  });

  it('add text layer records content, style and position as canvas fractions', () => {
    store().addTextLayer({ content: 'Sale', fontSize: 32, color: '#ff0000', bold: true, align: 'center', position: { x: 50, y: 25 } });
    const command = top();
    expect(command.label).toBe('Add text layer');
    const read = payloadOf(command);
    expect(read?.producer).toBe('operator-add-text');
    expect(read?.payload).toMatchObject({ kind: 'add-text', content: 'Sale', position: { x: 0.25, y: 0.25 },
      style: { align: 'center', bold: true, color: '#ff0000', fontSize: 32 } });
    expect(command.recipeMintWitness).toBeUndefined();
  });

  it('Undo and Redo keep each witness bound to its own command', () => {
    store().selectAll();
    store().addTextLayer({ content: 'Hi', position: { x: 10, y: 10 } });
    const [selectCommand, textCommand] = store().history.undoStack.slice(-2) as [Command, Command];
    const witnesses = [historyRecordedWitnessV1(selectCommand), historyRecordedWitnessV1(textCommand)];
    const payloads = [payloadOf(selectCommand), payloadOf(textCommand)];
    store().undo();
    store().undo();
    expect(store().history.redoStack).toHaveLength(2);
    store().redo();
    store().redo();
    const [selectAgain, textAgain] = store().history.undoStack.slice(-2) as [Command, Command];
    expect(selectAgain).toBe(selectCommand);
    expect(textAgain).toBe(textCommand);
    expect([historyRecordedWitnessV1(selectAgain), historyRecordedWitnessV1(textAgain)]).toEqual(witnesses);
    expect(historyRecordedWitnessV1(selectAgain)).toBe(witnesses[0]);
    expect([payloadOf(selectAgain), payloadOf(textAgain)]).toEqual(payloads);
    // A witness never reads under another command (consumedBy is fixed).
    expect(readHistoryRecordedPayloadV1(witnesses[0], textCommand)).toBeNull();
  });
});
