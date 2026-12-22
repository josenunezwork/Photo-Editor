import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeEllipse, type Selection } from '@/model/Selection';
import { encodeSelectionMask8 } from '@/model/selectionMask8';

import { readProjectCollectionSaveReceipt, recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';

import { commandPublishedForDocument, documentsSharePublishedLineage, useEditorStore } from './editorStore';
import { createHistoryState } from './history';

// 8-bit selection history; the 24 MP memory claim is in editorStore.selection8.heavy.test.ts (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md, phase 1).
const WIDTH = 600;
const HEIGHT = 400;
const MASK_BYTES = WIDTH * HEIGHT * 4;
/** The cropped snapshot length: the bounds window when it covers under 3/4 of the raster, else the full mask. */
function croppedBytes(bounds: { w: number; h: number } | null): number {
  return bounds && bounds.w * bounds.h < WIDTH * HEIGHT * 0.75 ? bounds.w * bounds.h : WIDTH * HEIGHT;
}
const MB = 1024 * 1024;

function forceGc(): () => void {
  try {
    setFlagsFromString('--expose-gc');
    const collector: unknown = runInNewContext('gc');
    if (typeof collector !== 'function') throw new Error('The retention guard requires a real garbage collector.');
    return collector as () => void;
  } finally {
    setFlagsFromString('--no-expose-gc');
  }
}
const gc = forceGc();

async function collect(): Promise<void> {
  // A WeakRef deref keeps its target alive for the current job, so collect across several turns.
  for (let pass = 0; pass < 6; pass += 1) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function openDocument(): void {
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name: 'Large', width: WIDTH }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history: createHistoryState(120, 4 * 1024 * MB),
    dirty: false,
  });
}

function ellipse(): Selection {
  return rasterizeEllipse({ x: 60, y: 40, w: 480, h: 320 }, { width: WIDTH, height: HEIGHT, antialias: true });
}

beforeEach(async () => {
  useEditorStore.setState({ document: null, history: createHistoryState() });
  await collect();
});

describe('selection history keeps older masks as 8-bit snapshots', () => {
  it('releases the replaced Float32 mask and bills the live mask plus one snapshot', async () => {
    openDocument();
    useEditorStore.getState().setSelectionDirect(ellipse(), 'Ellipse select');
    const first = new WeakRef(useEditorStore.getState().document!.selection!.data);
    const snapshotBytes = croppedBytes(useEditorStore.getState().document!.selection!.bounds);
    useEditorStore.getState().invertSelection();
    await collect();
    const history = useEditorStore.getState().history;
    expect(first.deref() === undefined, 'the replaced Float32 mask must be unreachable from history').toBe(true);
    expect(history.undoStack.map((command) => command.label)).toEqual(['Ellipse select', 'Invert selection']);
    expect(history.estimatedMemoryBytes).toBe(MASK_BYTES + snapshotBytes);
  });

  it('round-trips Undo/Redo within tolerance, byte-stable over 3 cycles, without new entries or dirty drift', async () => {
    openDocument();
    useEditorStore.getState().setSelectionDirect(ellipse(), 'Ellipse select');
    const original = encodeSelectionMask8(useEditorStore.getState().document!.selection!);
    const originalId = useEditorStore.getState().document!.selection!.id;
    useEditorStore.getState().invertSelection();
    const invertedBytes = encodeSelectionMask8(useEditorStore.getState().document!.selection!).bytes;
    const historyLengths = () => [useEditorStore.getState().history.undoStack.length, useEditorStore.getState().history.redoStack.length];
    expect(historyLengths()).toEqual([2, 0]);
    expect(useEditorStore.getState().dirty).toBe(true);

    let firstDecoded: Uint8Array | null = null;
    for (let cycle = 0; cycle < 3; cycle += 1) {
      await collect();
      useEditorStore.getState().undo();
      const restored = useEditorStore.getState().document!.selection!;
      // The original object is gone, so this is a decoded copy with a new id.
      expect(restored.id).not.toBe(originalId);
      expect(historyLengths()).toEqual([1, 1]);
      expect(useEditorStore.getState().dirty).toBe(true);
      const bytes = encodeSelectionMask8(restored).bytes;
      expect(Buffer.from(bytes).equals(Buffer.from(original.bytes))).toBe(true);
      const floats = new Uint8Array(restored.data.buffer.slice(0));
      firstDecoded ??= floats;
      expect(Buffer.from(floats).equals(Buffer.from(firstDecoded))).toBe(true);
      useEditorStore.getState().redo();
      expect(historyLengths()).toEqual([2, 0]);
      expect(Buffer.from(encodeSelectionMask8(useEditorStore.getState().document!.selection!).bytes).equals(Buffer.from(invertedBytes))).toBe(true);
    }
  });

  it('decodes once while the decoded document is still alive and keeps identity when the original is held', () => {
    openDocument();
    useEditorStore.getState().setSelectionDirect(ellipse(), 'Ellipse select');
    const held = useEditorStore.getState().document!;
    useEditorStore.getState().invertSelection();
    useEditorStore.getState().undo();
    // Something else holds the original: Undo returns that exact object, so identity checks keep holding.
    expect(useEditorStore.getState().document).toBe(held);
    useEditorStore.getState().redo();
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(held);
    // A new selection step from the restored document reuses the existing snapshot and leaves the redo branch.
    useEditorStore.getState().invertSelection();
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Ellipse select', 'Invert selection']);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(MASK_BYTES + croppedBytes(ellipse().bounds));
  });

  it('applies to marquee-style applySelection steps too', async () => {
    openDocument();
    useEditorStore.getState().applySelection(ellipse(), 'replace', 'Ellipse select');
    const first = new WeakRef(useEditorStore.getState().document!.selection!.data);
    useEditorStore.getState().applySelection(
      rasterizeEllipse({ x: 0, y: 0, w: 120, h: 80 }, { width: WIDTH, height: HEIGHT, antialias: true }), 'add', 'Ellipse select');
    await collect();
    expect(first.deref() === undefined).toBe(true);
    expect(useEditorStore.getState().history.estimatedMemoryBytes).toBe(MASK_BYTES + croppedBytes(ellipse().bounds));
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(useEditorStore.getState().document!.selection!.data[200 * WIDTH + 300]).toBe(1);
    expect(useEditorStore.getState().document!.selection!.data[1 * WIDTH + 1]).toBe(0);
  });

  it('keeps document-identity side tables on the decoded copy after the original is collected', async () => {
    openDocument();
    const opened = useEditorStore.getState().document!;
    useEditorStore.getState().setSelectionDirect(ellipse(), 'Ellipse select');
    const selected = new WeakRef(useEditorStore.getState().document!);
    recordProjectCollectionSave(selected.deref()!, {
      projectId: 'p1', projectName: 'Shop', refId: 'r1', tileDocumentId: 't1', fidelity: 'editable', savedAt: 1,
    });
    useEditorStore.getState().invertSelection();
    await collect();
    expect(selected.deref() === undefined).toBe(true);
    useEditorStore.getState().undo();
    const decoded = useEditorStore.getState().document!;
    const history = useEditorStore.getState().history;
    // The published-command proof, file lineage and save receipt the original carried follow the decoded copy.
    // Compare by identity into a boolean: a failing toBe on a Command would diff a 24 MP document and exhaust the heap.
    expect(commandPublishedForDocument(decoded) === history.undoStack.at(-1)).toBe(true);
    expect(commandPublishedForDocument(decoded)?.label).toBe('Ellipse select');
    expect(documentsSharePublishedLineage(opened, decoded)).toBe(true);
    expect(readProjectCollectionSaveReceipt(decoded, 'p1', 'r1')?.savedAt).toBe(1);
    // Redo and Undo again: the endpoint's entries hold for every later decode too.
    useEditorStore.getState().redo();
    expect(commandPublishedForDocument(useEditorStore.getState().document)?.label).toBe('Invert selection');
    useEditorStore.getState().undo();
    expect(commandPublishedForDocument(useEditorStore.getState().document)?.label).toBe('Ellipse select');
  });
});
