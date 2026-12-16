import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { documentSelectionIsParked } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { rasterizeEllipse } from '@/model/Selection';
import { encodeSelectionMask8 } from '@/model/selectionMask8';

import * as editorStoreModule from './editorStore';
import { createHistoryState } from './history';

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
