import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cpuBudgetMs, measureCpuMs } from '@/test/cpuBudget';

import {
  documentSelectionIsParked, estimateDocumentSessionBytes, parkedDocumentSelectionDecodes,
} from '@/lib/document/documentTabs';
import { isTiledRecoverySession, loadRecoverySession, saveTiledRecoverySession } from '@/lib/platform/sessionRecovery';
import type { Document } from '@/model/Document';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { featherSelection, rasterizeEllipse, rasterizeRectangle, type Selection } from '@/model/Selection';
import { encodeSelectionMask8 } from '@/model/selectionMask8';

import { useDocumentTabsStore } from './documentTabsStore';
import { useEditorStore, type EditorDocumentSession } from './editorStore';
import { createHistoryState } from './history';

// Inactive tabs whose last step is a paint or an adjustment after a selection (ADR 0258 draft, "Paint after a
// selection"). The paint step's documents share the selection command's Selection object; parking must release the
// Float32 from all of them. Three synthetic 24 MP tabs; no photo data.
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

type Step = 'paint' | 'adjust';

/** A paint stroke: a resource command (tile diff) that publishes a revision bump of the same document. */
function paint(): number {
  return measureCpuMs(() => {
    useEditorStore.getState().commitCompletedResourceCommand('Brush', () => {}, () => {});
  }).cpuMs;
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

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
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
    it(`retains at least 180 MB less than Float32 tabs when each tab ends on a ${step} step, and bills the snapshot once`, async () => {
      const savedMB: number[] = [];
      for (let round = 0; round < 3; round += 1) {
        let sessions: EditorDocumentSession[] | null = openThreeTabs(step);
        const floats = sessions.map((session) => new WeakRef(session.document!.selection!.data));
        const estimatesBefore = sessions.map((session) => estimateDocumentSessionBytes(session));
      const boundsBefore = sessions.map((session) => session.document!.selection!.bounds);
        const historyBefore = sessions.map((session) => session.history);
        const shapes = sessions.map(historyShape);
        await collect();
        const control = process.memoryUsage().arrayBuffers;
        for (const session of sessions) expect(useEditorStore.getState().parkDocumentSession(session)).toBe(true);
        await collect();
        const parked = process.memoryUsage().arrayBuffers;
        console.info(`[tabSelectionPaint8] ${step} round ${round}: ${((control - parked) / MB).toFixed(1)} MB less after park`);
        // Compare booleans: printing a 24 MP Float32Array in a failure message exhausts the worker heap.
        expect(floats.map((ref) => ref.deref() === undefined), 'parked Float32 masks must be collectable')
          .toEqual([true, true, true]);
        sessions.forEach((session, index) => {
          expect(session.history === historyBefore[index]).toBe(true);
          expect(historyShape(session)).toBe(shapes[index]);
          expect(session.dirty).toBe(true);
          expect(estimateDocumentSessionBytes(session)).toBe(estimatesBefore[index]! - MASK_BYTES + croppedBytes(boundsBefore[index]!));
          expect(parkedDocumentSelectionDecodes(session.document!)).toBe(0);
        });
        savedMB.push((control - parked) / MB);
        sessions = null;
        useEditorStore.setState({ document: null, history: createHistoryState() });
        await collect();
      }
      console.info(`[tabSelectionPaint8] 3 inactive 24 MP tabs ending on ${step}: retained `
        + `${savedMB.map((mb) => mb.toFixed(1)).join(' / ')} MB less than Float32 (median ${median(savedMB).toFixed(1)} MB, `
        + `${(median(savedMB) / 3).toFixed(1)} MB per tab)`);
      expect(median(savedMB)).toBeGreaterThanOrEqual(180);
    });
  }

  it('undoes and redoes across the paint step within tolerance, byte-stable over 10 cycles', async () => {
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

    const activateMs: number[] = [];
    for (let cycle = 0; cycle < 10; cycle += 1) {
      const index = cycle % 3;
      const session = sessions[index]!;
      await collect();
      activateMs.push(measureCpuMs(() => {
        useEditorStore.getState().restoreDocumentSession(session);
      }).cpuMs);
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
    console.info(`[tabSelectionPaint8] 24 MP activation after paint median ${median(activateMs).toFixed(1)} ms CPU of ${activateMs.length}`);
    // Target under 40 ms median on an idle machine (report); this bound only catches a gross regression under load.
    expect(median(activateMs)).toBeLessThan(cpuBudgetMs(250));
  });

  it('adds no work to the paint record on the active tab', async () => {
    const before: number[] = [];
    openDocument('timing');
    useEditorStore.getState().setSelectionDirect(SELECTIONS[0]![1](), 'Select');
    for (let index = 0; index < 20; index += 1) before.push(paint());
    const document = useEditorStore.getState().document!;
    // Nothing is parked or encoded on the paint path: the live selection is a plain Float32 data property.
    expect(documentSelectionIsParked(document)).toBe(false);
    expect('value' in Object.getOwnPropertyDescriptor(document, 'selection')!).toBe(true);
    console.info(`[tabSelectionPaint8] paint record median ${median(before).toFixed(3)} ms CPU of ${before.length}`);
    expect(median(before)).toBeLessThan(cpuBudgetMs(5));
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
    console.info(`[tabSelectionPaint8] checkpoint writes ${statuses.join(', ')}; decodes ${parkedDocumentSelectionDecodes(document)}`);
    expect(statuses.slice(1).every((status) => status === 'unchanged')).toBe(true);
    expect(parkedDocumentSelectionDecodes(document)).toBeLessThanOrEqual(1);
    expect(documentSelectionIsParked(document)).toBe(true);
  });
});
