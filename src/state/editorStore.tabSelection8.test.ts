import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  documentSelectionIsParked, estimateDocumentSessionBytes, parkedDocumentSelectionDecodes, type DocumentTabSession,
} from '@/lib/document/documentTabs';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { featherSelection, rasterizeEllipse, rasterizeRectangle, type Selection } from '@/model/Selection';
import { encodeSelectionMask8 } from '@/model/selectionMask8';
import { readProjectCollectionSaveReceipt, recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';

import { activeTabSavepointMatches, useDocumentTabsStore } from './documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from './editorStore';
import { createHistoryState } from './history';

// Inactive tabs hold their selection as the 8-bit history snapshot (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md,
// phase 2). Three small synthetic tabs; the 24 MP memory claim is in editorStore.selection8.heavy.test.ts.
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
  for (let pass = 0; pass < 6; pass += 1) {
    gc();
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
}

function openDocument(name: string): void {
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name, width: WIDTH }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history: createHistoryState(120, 4 * 1024 * MB),
    historyThumbnailCaptureTarget: null,
    dirty: false,
  });
}

const SELECTIONS: ReadonlyArray<readonly [string, () => Selection]> = [
  ['hard', () => rasterizeRectangle({ x: 60, y: 40, w: 480, h: 320 }, { width: WIDTH, height: HEIGHT, antialias: false })],
  ['aa-ellipse', () => rasterizeEllipse({ x: 60, y: 40, w: 480, h: 320 }, { width: WIDTH, height: HEIGHT, antialias: true })],
  ['feather-r10', () => featherSelection(
    rasterizeEllipse({ x: 90, y: 60, w: 420, h: 280 }, { width: WIDTH, height: HEIGHT, antialias: true }), 10)],
];

/** Opens three selected tabs and leaves a fourth (no selection) active, as the tab strip would. */
function openThreeSelectedTabs(): EditorDocumentSession[] {
  const sessions: EditorDocumentSession[] = [];
  for (const [name, make] of SELECTIONS) {
    openDocument(name);
    useEditorStore.getState().setSelectionDirect(make(), `Select ${name}`);
    sessions.push(useEditorStore.getState().captureDocumentSession());
  }
  openDocument('active');
  return sessions;
}

function historyShape(session: EditorDocumentSession): string {
  return `${session.history.undoStack.length}/${session.history.redoStack.length}`;
}

beforeEach(async () => {
  useEditorStore.setState({ document: null, history: createHistoryState(), historyThumbnailCaptureTarget: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, savedDocumentByTabId: new Map() });
  await collect();
});

describe('inactive document tabs park their selection as 8-bit snapshots', () => {
  it('releases the Float32 masks of three inactive tabs and bills one 8-bit snapshot each', async () => {
    const sessions = openThreeSelectedTabs();
    const floats = sessions.map((session) => new WeakRef(session.document!.selection!.data));
    const estimatesBefore = sessions.map((session) => estimateDocumentSessionBytes(session));
    const boundsBefore = sessions.map((session) => session.document!.selection!.bounds);
    for (const session of sessions) {
      expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
      expect(documentSelectionIsParked(session.document!)).toBe(true);
    }
    await collect();
    expect(floats.every((ref) => ref.deref() === undefined), 'parked Float32 masks must be collectable').toBe(true);
    sessions.forEach((session, index) => {
      // One 8-bit snapshot, shared by the tab and the history endpoint, is billed once.
      expect(estimateDocumentSessionBytes(session)).toBe(estimatesBefore[index]! - MASK_BYTES + croppedBytes(boundsBefore[index]!));
      expect(parkedDocumentSelectionDecodes(session.document!)).toBe(0);
    });
  });

  it('activates within tolerance and stays byte-stable over 6 park/activate cycles without dirty or history drift', async () => {
    const sessions = openThreeSelectedTabs();
    const expected = sessions.map((session) => encodeSelectionMask8(session.document!.selection!).bytes);
    const documents = sessions.map((session) => session.document!);
    const histories = sessions.map((session) => session.history);
    const shapes = sessions.map(historyShape);
    const activeSession = useEditorStore.getState().captureDocumentSession();
    for (const session of sessions) expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
    await collect();

    let firstFloats: Uint8Array | null = null;
    for (let cycle = 0; cycle < 6; cycle += 1) {
      const index = cycle % 3;
      const session = sessions[index]!;
      await collect();
      // Nothing decodes while a parked tab is unread; activation resolves (decodes) once at most.
      expect(parkedDocumentSelectionDecodes(documents[index]!)).toBe(0);
      useEditorStore.getState().restoreDocumentSession(session);
      const state = useEditorStore.getState();
      expect(state.document === documents[index]).toBe(true);
      expect(state.history === histories[index]).toBe(true);
      expect(state.dirty).toBe(session.dirty);
      expect(historyShape(state.captureDocumentSession())).toBe(shapes[index]);
      expect(documentSelectionIsParked(documents[index]!)).toBe(false);
      const selection = state.document!.selection!;
      expect(selection.data).toBeInstanceOf(Float32Array);
      expect(Buffer.from(encodeSelectionMask8(selection).bytes).equals(Buffer.from(expected[index]!))).toBe(true);
      if (index === 0) {
        const floats = new Uint8Array(selection.data.buffer.slice(0));
        firstFloats ??= floats;
        expect(Buffer.from(floats).equals(Buffer.from(firstFloats))).toBe(true);
      }
      // Switch away: an unparked restore and then the park.
      const leaving = useEditorStore.getState().captureDocumentSession();
      useEditorStore.getState().restoreDocumentSession(activeSession);
      expect(leaving.document === documents[index]).toBe(true);
      expect(useEditorStore.getState().parkDocumentSession(leaving)).toBe(true);
    }
    for (const [index, session] of sessions.entries()) {
      expect(session.document === documents[index]).toBe(true);
      expect(historyShape(session)).toBe(shapes[index]);
    }
  });

  it('reads a valid selection from a parked tab (save, export, recovery) and decodes once while it is held', async () => {
    const sessions = openThreeSelectedTabs();
    const expected = encodeSelectionMask8(sessions[1]!.document!.selection!).bytes;
    const document = sessions[1]!.document!;
    expect(useEditorStore.getState().parkDocumentSession(sessions[1]!)).toBe(true);
    await collect();
    const read = document.selection!;
    const again = document.selection!;
    expect(read === again).toBe(true);
    expect(parkedDocumentSelectionDecodes(document)).toBe(1);
    expect(Buffer.from(encodeSelectionMask8(read).bytes).equals(Buffer.from(expected))).toBe(true);
    // A spread (how save, export and recovery copy a document) carries a plain Float32 selection.
    const copy = { ...document };
    expect(Object.getOwnPropertyDescriptor(copy, 'selection')?.value === read).toBe(true);
    expect(JSON.stringify(Object.keys(copy))).toBe(JSON.stringify(Object.keys(document)));
    // A second park of the same document is refused; the snapshot is already the one billed.
    expect(useEditorStore.getState().parkDocumentSession(sessions[1]!)).toBe(false);
  });

  it('keeps savepoints, save receipts and dirty state across park and activation', async () => {
    const sessions = openThreeSelectedTabs();
    const document = sessions[0]!.document!;
    const tab: DocumentTabSession = {
      id: 'tab-a', title: 'hard', kind: 'document', dirty: true, memoryBytes: estimateDocumentSessionBytes(sessions[0]!), session: sessions[0]!,
    };
    useDocumentTabsStore.setState({ tabs: [tab], activeTabId: 'other', savedDocumentByTabId: new Map() });
    expect(useDocumentTabsStore.getState().markSavedDocument('tab-a', document, 'hard.gimpshop', 'on-disk')).toBe(true);
    recordProjectCollectionSave(document, {
      projectId: 'p1', projectName: 'Shop', refId: 'r1', tileDocumentId: 't1', fidelity: 'editable', savedAt: 1,
    });
    const savedSession = useDocumentTabsStore.getState().tabs[0]!.session!;
    expect(savedSession.dirty).toBe(false);
    expect(useEditorStore.getState().parkDocumentSession(savedSession)).toBe(true);
    await collect();
    useDocumentTabsStore.getState().publish(useDocumentTabsStore.getState().tabs, 'other');
    const published = useDocumentTabsStore.getState().tabs[0]!;
    expect(published.dirty).toBe(false);
    expect(published.session!.document === document).toBe(true);
    expect(readProjectCollectionSaveReceipt(document, 'p1', 'r1')?.savedAt).toBe(1);

    useEditorStore.getState().restoreDocumentSession(published.session!);
    useDocumentTabsStore.setState({ activeTabId: 'tab-a' });
    expect(activeTabSavepointMatches(useDocumentTabsStore.getState(), useEditorStore.getState().document)).toBe(true);
    expect(useEditorStore.getState().dirty).toBe(false);
    expect(readProjectCollectionSaveReceipt(useEditorStore.getState().document!, 'p1', 'r1')?.savedAt).toBe(1);
  });

  it('never parks the live document or a transition rollback witness', () => {
    const sessions = openThreeSelectedTabs();
    useEditorStore.getState().restoreDocumentSession(sessions[0]!);
    const live = useEditorStore.getState().captureDocumentSession();
    expect(useEditorStore.getState().parkDocumentSession(live)).toBe(false);
    const witness = live.document!.selection!;

    const token = useEditorStore.getState().acquireDocumentTransition();
    useEditorStore.getState().restoreDocumentSession(sessions[1]!, undefined, token);
    // The switch is not settled: the rollback session must stay restorable byte for byte.
    expect(useEditorStore.getState().parkDocumentSession(live)).toBe(false);
    expect(documentSelectionIsParked(live.document!)).toBe(false);
    expect(live.document!.selection === witness).toBe(true);
    useEditorStore.getState().releaseDocumentTransition(token);
    expect(useEditorStore.getState().parkDocumentSession(live)).toBe(true);
  });
});
