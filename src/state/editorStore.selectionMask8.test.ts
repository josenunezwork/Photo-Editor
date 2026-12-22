import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { beforeEach, describe, expect, it, afterEach, vi } from 'vitest';

import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeEllipse, type Selection, featherSelection, rasterizeRectangle } from '@/model/Selection';
import { encodeSelectionMask8 } from '@/model/selectionMask8';

import { readProjectCollectionSaveReceipt, recordProjectCollectionSave } from '@/ui/projects/projectCollectionSaveState';

import {
  commandPublishedForDocument,
  documentsSharePublishedLineage,
  useEditorStore,
  type EditorDocumentSession,
} from './editorStore';
import { createHistoryState } from './history';
import * as editorStoreModule from './editorStore';
import {
  documentSelectionIsParked,
  estimateDocumentSessionBytes,
  parkedDocumentSelectionDecodes,
  type DocumentTabSession,
} from '@/lib/document/documentTabs';
import { activeTabSavepointMatches, useDocumentTabsStore } from './documentTabsStore';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { isTiledRecoverySession, loadRecoverySession, saveTiledRecoverySession } from '@/lib/platform/sessionRecovery';

// 8-bit selection history (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md, phase 1).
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

describe('editorStore.selectionMask8Deep', () => {
// Older selections deeper in History (ADR 0258 draft): `select A, paint x3, select B, paint x3, select C` on the active
// tab. The paint steps' documents share the earlier Selection objects; once a later selection replaces one, it is
// parked on one 8-bit snapshot. Small synthetic masks; no photo data.
const { useEditorStore } = editorStoreModule;
// Optional so the failing-first run on main (which has neither) fails on the retention assertions, not on an import.
const setCompaction = (enabled: boolean) => (editorStoreModule as {
  setHistorySelectionCompactionEnabled?: (enabled: boolean) => void;
}).setHistorySelectionCompactionEnabled?.(enabled);
const compactionStats = () => (editorStoreModule as {
  historySelectionCompactionStats?: () => { parkedDocuments: number; encodes: number };
}).historySelectionCompactionStats?.() ?? { parkedDocuments: 0, encodes: 0 };

const WIDTH = 96;
const HEIGHT = 64;
const MASK_BYTES = WIDTH * HEIGHT * 4;
/** The cropped snapshot length: the bounds window when it covers under 3/4 of the raster, else the full mask. */
function croppedBytes(bounds: { w: number; h: number } | null): number {
  return bounds && bounds.w * bounds.h < WIDTH * HEIGHT * 0.75 ? bounds.w * bounds.h : WIDTH * HEIGHT;
}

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

const store = () => useEditorStore.getState();

function openDocument(): void {
  const layer = createRasterLayer({ height: HEIGHT, name: 'Base', width: WIDTH });
  useEditorStore.setState({
    document: createDocument({ activeLayerId: layer.id, height: HEIGHT, layers: [layer], name: 'Deep', width: WIDTH }),
    activeLayerId: layer.id,
    selectedLayerIds: [layer.id],
    history: createHistoryState(120, 1024 * 1024 * 1024),
    historyThumbnailCaptureTarget: null,
    dirty: false,
  });
}

type Paint = 'resource' | 'closure' | 'document';

function paint(kind: Paint, index: number): void {
  if (kind === 'resource') {
    // A brush stroke: a resource command (witness) publishing a revision bump of the same document.
    store().commitCompletedResourceCommand('Brush', () => {}, () => {});
  } else if (kind === 'closure') {
    // A closure-only executeCommand step (runDocumentCommand, no witness).
    store().addGuide('vertical', 4 + index);
  } else {
    const before = store().document!;
    store().commitDocumentChange('Rename layer', before, {
      ...before, layers: before.layers.map((layer) => ({ ...layer, name: `${layer.name}*` })),
    });
  }
}

function select(at: number, label: string): void {
  store().setSelectionDirect(rasterizeEllipse(
    { x: WIDTH * at, y: HEIGHT * at, w: WIDTH * 0.5, h: HEIGHT * 0.5 }, { width: WIDTH, height: HEIGHT, antialias: true }), label);
}

/** Cropped snapshot length of the 50% selection `select(at)` makes. */
function selectedSnapshotBytes(at: number): number {
  return croppedBytes(rasterizeEllipse(
    { x: WIDTH * at, y: HEIGHT * at, w: WIDTH * 0.5, h: HEIGHT * 0.5 }, { width: WIDTH, height: HEIGHT, antialias: true }).bounds);
}

interface Step {
  document: Document;
  bytes: string;
  lengths: string;
  dirty: boolean;
}

function capture(): Step {
  const { document, history, dirty } = store();
  const selection = document!.selection;
  return {
    document: document!,
    bytes: selection ? Buffer.from(encodeSelectionMask8(selection).bytes).toString('base64') : 'none',
    lengths: `${history.undoStack.length}/${history.redoStack.length}`,
    dirty,
  };
}

/** Runs the sequence; returns the state after each step plus weak refs to the two replaced Float32 masks. */
function runSequence(paints: readonly Paint[]): { steps: Step[]; replaced: Array<WeakRef<ArrayBufferLike>> } {
  openDocument();
  const steps: Step[] = [capture()];
  const replaced: Array<WeakRef<ArrayBufferLike>> = [];
  let index = 0;
  for (const [at, label] of [[0.1, 'Select A'], [0.2, 'Select B']] as const) {
    select(at, label);
    replaced.push(new WeakRef(store().document!.selection!.data.buffer));
    steps.push(capture());
    for (const kind of paints) {
      paint(kind, index += 1);
      steps.push(capture());
    }
  }
  select(0.3, 'Select C');
  steps.push(capture());
  return { steps, replaced };
}

beforeEach(async () => {
  setCompaction(true);
  useEditorStore.setState({ document: null, history: createHistoryState() });
  await collect();
});

afterEach(() => setCompaction(true));

describe('older selections deeper in History are held as 8-bit snapshots', () => {
  it.each<[string, Paint[]]>([
    ['resource (witness) paints', ['resource', 'resource', 'resource']],
    ['closure-only executeCommand steps', ['closure', 'closure', 'closure']],
    ['mixed paint / closure / document change', ['resource', 'closure', 'document']],
  ])('keeps 0 Float32 masks for replaced selections after %s', async (_name, paints) => {
    const before = compactionStats();
    const { steps, replaced } = runSequence(paints);
    const reached = compactionStats();
    // Rule 12: the production executeCommand path (setSelectionDirect) reached the retire step and parked the paint
    // steps' documents: at least the three paint documents of each replaced selection.
    expect(reached.parkedDocuments - before.parkedDocuments).toBeGreaterThanOrEqual(2 * paints.length);
    expect(reached.encodes - before.encodes).toBeLessThanOrEqual(2);
    await collect();
    expect(replaced.map((ref) => ref.deref() === undefined)).toEqual([true, true]);
    // Billed: the live Float32 once, plus one snapshot per replaced selection.
    expect(store().history.estimatedMemoryBytes).toBe(MASK_BYTES + selectedSnapshotBytes(0.1) + selectedSnapshotBytes(0.2));
    const live = store().document!;
    for (const step of steps) {
      if (step.bytes !== 'none' && step.document.selection !== live.selection) {
        expect(documentSelectionIsParked(step.document)).toBe(true);
      }
    }
  });

  it('Undo and Redo restore the same documents and bytes as a control run with compaction off', async () => {
    const paints: Paint[] = ['resource', 'closure', 'document'];
    setCompaction(false);
    const control = runSequence(paints).steps;
    const controlBack: Step[] = [];
    while (store().history.undoStack.length > 0) { store().undo(); controlBack.push(capture()); }
    const controlForward: Step[] = [];
    while (store().history.redoStack.length > 0) { store().redo(); controlForward.push(capture()); }
    // Which Undo/Redo steps return the exact Document the forward step published (a resource step publishes a
    // revision bump instead); compaction must not change this pattern.
    const controlUndoIdentity = controlBack.map((step, index) => step.document === control[control.length - 2 - index]!.document);
    const controlRedoIdentity = controlForward.map((step, index) => step.document === control[index + 1]!.document);
    expect(controlUndoIdentity.filter(Boolean).length).toBeGreaterThan(0);
    const plain = (steps: Step[]) => steps.map(({ bytes, lengths, dirty }) => ({ bytes, lengths, dirty }));

    setCompaction(true);
    useEditorStore.setState({ document: null, history: createHistoryState() });
    await collect();
    const { steps } = runSequence(paints);
    expect(plain(steps)).toEqual(plain(control));
    await collect();

    const back: Step[] = [];
    let previousSelection = store().document!.selection;
    let selectionChanges = 0;
    while (store().history.undoStack.length > 0) {
      store().undo();
      const step = capture();
      back.push(step);
      // While live, the selection reads one stable object (unparked by the store), shared across the paint steps.
      expect(store().document!.selection === store().document!.selection).toBe(true);
      if (store().document!.selection !== previousSelection) selectionChanges += 1;
      previousSelection = store().document!.selection;
    }
    // One Selection object per selection step on the way back (decoded once, shared by its paint documents).
    expect(selectionChanges).toBe(3);
    expect(plain(back)).toEqual(plain(controlBack));
    // Identity: Undo returns the exact Document History held wherever main does, never a copy.
    expect(back.map((step, index) => step.document === steps[steps.length - 2 - index]!.document)).toEqual(controlUndoIdentity);

    const forward: Step[] = [];
    while (store().history.redoStack.length > 0) {
      store().redo();
      const step = capture();
      forward.push(step);
    }
    expect(plain(forward)).toEqual(plain(controlForward));
    expect(forward.map((step, index) => step.document === steps[index + 1]!.document)).toEqual(controlRedoIdentity);

    // Redo re-parked the decoded copies on their snapshots: nothing regrew to Float32 in History.
    await collect();
    expect(store().history.estimatedMemoryBytes).toBe(MASK_BYTES + selectedSnapshotBytes(0.1) + selectedSnapshotBytes(0.2));
    const live = store().document!;
    for (const step of steps) {
      if (step.bytes !== 'none' && step.document !== live && step.bytes !== capture().bytes) {
        expect(documentSelectionIsParked(step.document)).toBe(true);
      }
    }
  });

  it('a new step after Undo into a parked selection starts from the same document and re-parks without encoding', async () => {
    runSequence(['resource', 'resource', 'resource']);
    // Back to the last paint on selection B, paint again (drops the redo branch), then select again.
    store().undo();
    const restored = store().document!;
    const bytesB = Buffer.from(encodeSelectionMask8(restored.selection!).bytes).toString('base64');
    paint('resource', 99);
    expect(store().history.redoStack).toHaveLength(0);
    const encodes = compactionStats().encodes;
    select(0.35, 'Select D');
    // B's decoded copy re-parks on its known snapshot: no second encode of B (D's predecessor endpoint is new).
    expect(compactionStats().encodes - encodes).toBeLessThanOrEqual(0);
    expect(documentSelectionIsParked(restored)).toBe(true);
    expect(Buffer.from(encodeSelectionMask8(restored.selection!).bytes).toString('base64')).toBe(bytesB);
    await collect();
    expect(store().history.estimatedMemoryBytes).toBe(MASK_BYTES + selectedSnapshotBytes(0.1) + selectedSnapshotBytes(0.2));
  });
});

describe('History bills what it actually retains when an isolation-owned document holds the replaced selection', () => {
  // Review round 1: the source document of a command run under document isolation is never parked, so it keeps the
  // replaced Float32 alive; History must keep billing that Float32 (as a compaction-off control does), not 8 bits.
  async function isolatedRun(mode: 'permissive' | 'strict', enabled: boolean) {
    setCompaction(enabled);
    useEditorStore.setState({ document: null, history: createHistoryState() });
    await collect();
    openDocument();
    select(0.1, 'Select A');
    const replaced = new WeakRef(store().document!.selection!.data.buffer);
    paint('resource', 1);
    const token = store().acquireDocumentIsolation(store().document!.id, { mode });
    if (mode === 'permissive') select(0.2, 'Select B');
    else store().resizeCanvas(WIDTH - 16, HEIGHT - 16, 'top-left', { isolationToken: token });
    store().releaseDocumentIsolation(token, () => true);
    await collect();
    return { alive: replaced.deref() !== undefined, estimate: store().history.estimatedMemoryBytes };
  }

  it.each(['permissive', 'strict'] as const)('%s isolation: the estimate matches the compaction-off control', async (mode) => {
    const control = await isolatedRun(mode, false);
    const compacted = await isolatedRun(mode, true);
    expect(compacted.alive).toBe(control.alive);
    expect(compacted.estimate).toBe(control.estimate);
    if (compacted.alive) expect(compacted.estimate).toBeGreaterThanOrEqual(MASK_BYTES);
  });
});
});

describe('editorStore.tabSelection8', () => {
// Inactive tabs hold their selection as the 8-bit history snapshot (docs/adr/0258-draft-8-bit-selection-masks-in-undo-history.md,
// phase 2). Three small synthetic tabs.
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
});

describe('editorStore.tabSelectionPaint8', () => {
// Inactive tabs whose last step is a paint or an adjustment after a selection (ADR 0258 draft, "Paint after a
// selection"). The paint step's documents share the selection command's Selection object; parking must release the
// Float32 from all of them. Three small synthetic tabs.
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

type Step = 'paint' | 'adjust';

/** A paint stroke: a resource command (tile diff) that publishes a revision bump of the same document. */
function paint(): void {
  useEditorStore.getState().commitCompletedResourceCommand('Brush', () => {}, () => {});
}

/** An adjustment: a document-pair command whose before and after share the selection. */
function adjust(): void {
  const before = useEditorStore.getState().document!;
  useEditorStore.getState().commitDocumentChange('Rename layer', before, {
    ...before, layers: before.layers.map((layer) => ({ ...layer, name: `${layer.name}*` })),
  });
}

/** Opens three tabs, each "select, then one paint (or adjust) step", and leaves a fourth (no selection) active. */
function openThreeTabs(step: Step): EditorDocumentSession[] {
  const sessions: EditorDocumentSession[] = [];
  for (const [name, make] of SELECTIONS) {
    openDocument(name);
    useEditorStore.getState().setSelectionDirect(make(), `Select ${name}`);
    if (step === 'paint') paint(); else adjust();
    sessions.push(useEditorStore.getState().captureDocumentSession());
  }
  openDocument('active');
  return sessions;
}

function historyShape(session: EditorDocumentSession): string {
  return `${session.history.undoStack.length}/${session.history.redoStack.length}`;
}

function maskError(actual: Float32Array, expected: Float32Array): { max: number; mean: number } {
  let max = 0;
  let sum = 0;
  for (let index = 0; index < expected.length; index += 1) {
    const error = Math.abs(actual[index]! - expected[index]!);
    if (error > max) max = error;
    sum += error;
  }
  return { max: max * 255, mean: (sum / expected.length) * 255 };
}

beforeEach(async () => {
  useEditorStore.setState({ document: null, history: createHistoryState(), historyThumbnailCaptureTarget: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null, savedDocumentByTabId: new Map() });
  await collect();
});

describe('inactive tabs ending on a paint step share the parked 8-bit selection with history', () => {
  for (const step of ['paint', 'adjust'] as const) {
    it(`releases every Float32 mask when each tab ends on a ${step} step, and bills the snapshot once`, async () => {
      const sessions = openThreeTabs(step);
      const floats = sessions.map((session) => new WeakRef(session.document!.selection!.data));
      const estimatesBefore = sessions.map((session) => estimateDocumentSessionBytes(session));
      const boundsBefore = sessions.map((session) => session.document!.selection!.bounds);
      const historyBefore = sessions.map((session) => session.history);
      const shapes = sessions.map(historyShape);
      for (const session of sessions) expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
      await collect();
      expect(floats.map((ref) => ref.deref() === undefined), 'parked Float32 masks must be collectable')
        .toEqual([true, true, true]);
      sessions.forEach((session, index) => {
        expect(session.history === historyBefore[index]).toBe(true);
        expect(historyShape(session)).toBe(shapes[index]);
        expect(session.dirty).toBe(true);
        expect(estimateDocumentSessionBytes(session)).toBe(estimatesBefore[index]! - MASK_BYTES + croppedBytes(boundsBefore[index]!));
        expect(parkedDocumentSelectionDecodes(session.document!)).toBe(0);
      });
    });
  }

  it('undoes and redoes across the paint step within tolerance, byte-stable over 6 cycles', async () => {
    const sessions = openThreeTabs('paint');
    const originals = sessions.map((session) => new Float32Array(session.document!.selection!.data));
    const expectedBytes = sessions.map((session) => encodeSelectionMask8(session.document!.selection!).bytes);
    const meta = sessions.map((session) => {
      const selection = session.document!.selection!;
      return JSON.stringify({ bounds: selection.bounds, feather: selection.feather });
    });
    const histories = sessions.map((session) => session.history);
    const shapes = sessions.map(historyShape);
    const activeSession = useEditorStore.getState().captureDocumentSession();
    for (const session of sessions) expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
    await collect();

    for (let cycle = 0; cycle < 6; cycle += 1) {
      const index = cycle % 3;
      const session = sessions[index]!;
      await collect();
      useEditorStore.getState().restoreDocumentSession(session);
      let state = useEditorStore.getState();
      expect(state.history === histories[index]).toBe(true);
      expect(state.dirty).toBe(true);
      expect(historyShape(state.captureDocumentSession())).toBe(shapes[index]);
      const check = (selection: Selection | null) => {
        expect(selection?.data).toBeInstanceOf(Float32Array);
        expect(JSON.stringify({ bounds: selection!.bounds, feather: selection!.feather })).toBe(meta[index]);
        expect(Buffer.from(encodeSelectionMask8(selection!).bytes).equals(Buffer.from(expectedBytes[index]!))).toBe(true);
        const error = maskError(selection!.data, originals[index]!);
        if (index === 0) expect(error.max).toBe(0);
        expect(error.max).toBeLessThanOrEqual(0.5 + 1e-4);
        expect(error.mean).toBeLessThanOrEqual(0.03);
      };
      check(state.document!.selection);
      const liveSelection = state.document!.selection;
      // Undo the paint: the selection document comes back with the same (decoded) Selection, not a second decode.
      useEditorStore.getState().undo();
      state = useEditorStore.getState();
      expect(documentSelectionIsParked(state.document!)).toBe(false);
      expect(state.document!.selection === liveSelection).toBe(true);
      check(state.document!.selection);
      // Undo the selection, then redo both.
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document!.selection).toBeNull();
      useEditorStore.getState().redo();
      check(useEditorStore.getState().document!.selection);
      useEditorStore.getState().redo();
      state = useEditorStore.getState();
      expect(documentSelectionIsParked(state.document!)).toBe(false);
      check(state.document!.selection);
      expect(historyShape(state.captureDocumentSession())).toBe(shapes[index]);
      const leaving = useEditorStore.getState().captureDocumentSession();
      useEditorStore.getState().restoreDocumentSession(activeSession);
      expect(useEditorStore.getState().parkDocumentSession(leaving)).toBe(true);
      sessions[index] = leaving;
      histories[index] = leaving.history;
    }
  });

  it('parks and encodes nothing on the paint path of the active tab', () => {
    openDocument('active-paint');
    useEditorStore.getState().setSelectionDirect(SELECTIONS[0]![1](), 'Select');
    paint();
    const document = useEditorStore.getState().document!;
    expect(documentSelectionIsParked(document)).toBe(false);
    expect('value' in Object.getOwnPropertyDescriptor(document, 'selection')!).toBe(true);
  });
});

describe('recovery checkpoints of a parked inactive tab', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('decodes the parked mask at most once across repeated checkpoint writes of an unchanged tab', async () => {
    const sessions = openThreeTabs('paint');
    const session = sessions[1]!;
    const document: Document = session.document!;
    const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
    const write = (tabId: string) => saveTiledRecoverySession({
      document,
      tabId,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      readLayerPixels: () => ({ width: WIDTH, height: HEIGHT, data: pixels }),
      readMaskPixels: () => null,
    });
    // Control: the same document checkpointed before it is parked (main's shape).
    expect((await write('tab-control')).status).toBe('saved');
    for (const each of sessions) expect(useEditorStore.getState().parkDocumentSession(each)).toBe(true);
    await collect();
    const statuses: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      statuses.push((await write('tab-b')).status);
      await collect();
    }
    // The parked tab's record is the same as the unparked one's: same selection tile bytes and metadata.
    const control = await loadRecoverySession('tab-control');
    const parked = await loadRecoverySession('tab-b');
    if (!control || !parked || !isTiledRecoverySession(control) || !isTiledRecoverySession(parked)) throw new Error('Expected tiled records.');
    expect(parked.selectionResource?.contentHash).toBeTruthy();
    // Same content hash (the store dedups the tile across tabs, so only the first write records its byte length).
    const { byteLength: _ignored, ...controlReference } = control.selectionResource!;
    void _ignored;
    expect({ ...parked.selectionResource, byteLength: undefined }).toEqual({ ...controlReference, byteLength: undefined });
    expect(parked.document.selection).toEqual(control.document.selection);
    expect(statuses.slice(1).every((status) => status === 'unchanged')).toBe(true);
    expect(parkedDocumentSelectionDecodes(document)).toBeLessThanOrEqual(1);
    expect(documentSelectionIsParked(document)).toBe(true);
  });
});
});
