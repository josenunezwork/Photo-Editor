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
// phase 2). Three synthetic 24 MP tabs; no photo data.
const WIDTH = 6000;
const HEIGHT = 4000;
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
  ['hard', () => rasterizeRectangle({ x: 600, y: 400, w: 4800, h: 3200 }, { width: WIDTH, height: HEIGHT, antialias: false })],
  ['aa-ellipse', () => rasterizeEllipse({ x: 600, y: 400, w: 4800, h: 3200 }, { width: WIDTH, height: HEIGHT, antialias: true })],
  ['feather-r10', () => featherSelection(
    rasterizeEllipse({ x: 900, y: 600, w: 4200, h: 2800 }, { width: WIDTH, height: HEIGHT, antialias: true }), 10)],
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

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

beforeEach(async () => {
  useEditorStore.setState({ document: null, history: createHistoryState(), historyThumbnailCaptureTarget: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, savedDocumentByTabId: new Map() });
  await collect();
});

describe('inactive document tabs park their selection as 8-bit snapshots', () => {
  it('retains at least 180 MB less than Float32 tabs with three inactive 24 MP tabs, and bills the snapshot', async () => {
    const savedMB: number[] = [];
    const parkMs: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      let sessions: EditorDocumentSession[] | null = openThreeSelectedTabs();
      const floats = sessions.map((session) => new WeakRef(session.document!.selection!.data));
      const estimatesBefore = sessions.map((session) => estimateDocumentSessionBytes(session));
      const boundsBefore = sessions.map((session) => session.document!.selection!.bounds);
      await collect();
      // Float32 control in the same state: the three inactive tabs as main keeps them.
      const control = process.memoryUsage().arrayBuffers;
      for (const session of sessions) {
        const t0 = performance.now();
        expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
        parkMs.push(performance.now() - t0);
        expect(documentSelectionIsParked(session.document!)).toBe(true);
      }
      await collect();
      const parked = process.memoryUsage().arrayBuffers;
      // Compare booleans: printing a 24 MP Float32Array in a failure message exhausts the worker heap.
      expect(floats.every((ref) => ref.deref() === undefined), 'parked Float32 masks must be collectable').toBe(true);
      sessions.forEach((session, index) => {
        // One 8-bit snapshot, shared by the tab and the history endpoint, is billed once.
        expect(estimateDocumentSessionBytes(session)).toBe(estimatesBefore[index]! - MASK_BYTES + croppedBytes(boundsBefore[index]!));
        expect(parkedDocumentSelectionDecodes(session.document!)).toBe(0);
      });
      savedMB.push((control - parked) / MB);
      sessions = null;
      useEditorStore.setState({ document: null, history: createHistoryState() });
      await collect();
    }
    console.info(`[tabSelection8] 3 inactive 24 MP tabs: retained ${savedMB.map((mb) => mb.toFixed(1)).join(' / ')} MB less than Float32`
      + ` (median ${median(savedMB).toFixed(1)} MB, ${(median(savedMB) / 3).toFixed(1)} MB per tab); park (switch-away encode)`
      + ` median ${median(parkMs).toFixed(1)} ms`);
    expect(median(savedMB)).toBeGreaterThanOrEqual(180);
  });

  it('activates within tolerance and stays byte-stable over 10 park/activate cycles without dirty or history drift', async () => {
    const sessions = openThreeSelectedTabs();
    const expected = sessions.map((session) => encodeSelectionMask8(session.document!.selection!).bytes);
    const documents = sessions.map((session) => session.document!);
    const histories = sessions.map((session) => session.history);
    const shapes = sessions.map(historyShape);
    const activeSession = useEditorStore.getState().captureDocumentSession();
    for (const session of sessions) expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
    await collect();

    const activateMs: number[] = [];
    const baselineSwitchMs: number[] = [];
    let firstFloats: Uint8Array | null = null;
    for (let cycle = 0; cycle < 10; cycle += 1) {
      const index = cycle % 3;
      const session = sessions[index]!;
      await collect();
      // Nothing decodes while a parked tab is unread; activation resolves (decodes) once at most.
      expect(parkedDocumentSelectionDecodes(documents[index]!)).toBe(0);
      let t0 = performance.now();
      useEditorStore.getState().restoreDocumentSession(session);
      activateMs.push(performance.now() - t0);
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
      // Switch away: an unparked restore (main's switch) and then the park this lane adds.
      t0 = performance.now();
      const leaving = useEditorStore.getState().captureDocumentSession();
      useEditorStore.getState().restoreDocumentSession(activeSession);
      baselineSwitchMs.push(performance.now() - t0);
      expect(leaving.document === documents[index]).toBe(true);
      expect(useEditorStore.getState().parkDocumentSession(leaving)).toBe(true);
    }
    for (const [index, session] of sessions.entries()) {
      expect(session.document === documents[index]).toBe(true);
      expect(historyShape(session)).toBe(shapes[index]);
    }
    console.info(`[tabSelection8] 24 MP activation (decode when the original was collected) median ${median(activateMs).toFixed(1)} ms`
      + ` of ${activateMs.length}; switch-away without park median ${median(baselineSwitchMs).toFixed(1)} ms`);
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
