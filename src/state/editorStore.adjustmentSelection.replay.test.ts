import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedFromHistoryV1, type RecordedFromHistoryResultV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { recordedReplayDraftPhotoV1 } from '@/lib/automation/recorded/useRecordedReplayDraft';
import { createSelectionFromMask } from '@/model/Selection';
import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from '@/ui/panels/recorded-lazy/recordedContextCapture';
import { useEditorStore } from './editorStore';
import type { LayerResourceBridge } from './layerResourceBridge';

/** Records real store edits, plays the recording back on another photo, and compares it with the edits themselves. */
const SIZE = 64;
const FRESH = 96;
type Rect = readonly [number, number, number, number];
type Pixels = Readonly<{ width: number; height: number; data: Uint8Array }>;
const LEFT: Rect = [0, 0, 32, 64];
const TOP: Rect = [0, 0, 64, 24];
const MIDDLE: Rect = [16, 16, 48, 48];
const WHOLE = { kind: 'role', where: { role: 'full-frame' } };
const LEFT_BOX = { kind: 'relative-box', of: 'canvas', x0: 0, y0: 0, x1: 0.5, y1: 1 };

const store = () => useEditorStore.getState();
const masks = new Map<string, Float32Array>();

function openPhoto() {
  masks.clear();
  store().newDocument(SIZE, SIZE, 'white');
  useEditorStore.setState({
    droppedSelection: null,
    resourceBridge: {
      createLayer: vi.fn(), createMask: vi.fn(), uploadMask: vi.fn(), backupLayer: vi.fn(), restoreLayer: vi.fn(), disposeBackup: vi.fn(),
      uploadMaskTopDown: (id: string, _w: number, _h: number, data: Float32Array) => { masks.set(id, Float32Array.from(data)); },
      disposeLayer: (id: string) => { masks.delete(id); },
    } as unknown as LayerResourceBridge,
  });
  store().clearHistory();
}

function record() {
  const startIndex = store().history.undoStack.length;
  const capture = startRecordedContextCaptureV1(store().document!.id, store().history.undoStack);
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.history.undoStack === previous.history.undoStack) return;
    observeRecordedTransitionV1(
      capture,
      { document: previous.document, length: previous.history.undoStack.length, entries: previous.history.undoStack },
      { document: state.document, length: state.history.undoStack.length, entries: state.history.undoStack },
    );
  });
  return {
    startIndex,
    unsubscribe,
    stop: (): RecordedFromHistoryResultV1 => {
      unsubscribe();
      const stack = store().history.undoStack;
      return recordedFromHistoryV1(stack, { startIndex, endIndex: stack.length - 1 }, recordedContextsOfV1(capture));
    },
  };
}

function select([x0, y0, x1, y1]: Rect) {
  const data = new Float32Array(SIZE * SIZE);
  for (let y = y0; y < y1; y += 1) data.fill(1, y * SIZE + x0, y * SIZE + x1);
  store().setSelectionDirect(createSelectionFromMask(SIZE, SIZE, data), 'Marquee select');
}

const looks = () => store().document!.layers.filter((layer) => layer.type === 'adjustment');
const addLook = () => { store().addAdjustmentLayer('exposure'); return store().document!.activeLayerId!; };
const tune = (layerId: string, value: number) => {
  store().setEffectParam(layerId, looks().find((layer) => layer.id === layerId)!.effects[0]!.id, 'exposure', value);
};
const exposureOf = (step: RecordedStepV1) => (step.kind === 'role-layer' && step.literal.kind === 'adjust' ? step.literal.node.params.exposure : null);

const automationOf = (steps: readonly RecordedStepV1[]): RecordedAutomationV1 =>
  ({ schema: 'recorded-automation-v1', id: 'automation-1', name: 'Test', createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints: [], steps });

/** Another photo at another size, dark enough that no look clips. */
function freshPhoto(): Pixels {
  const data = new Uint8Array(FRESH * FRESH * 4);
  for (let y = 0; y < FRESH; y += 1) for (let x = 0; x < FRESH; x += 1) data.set([50 + (x >> 2), 60 + (y >> 2), 70, 255], (y * FRESH + x) * 4);
  return { width: FRESH, height: FRESH, data };
}

async function play(steps: readonly RecordedStepV1[], pixels: Pixels): Promise<Pixels> {
  if (steps.length === 0) return pixels;
  const { after, steps: played } = await recordedReplayDraftPhotoV1(automationOf(steps), { photoId: 'fresh', name: 'fresh', pixels });
  expect(played.filter((step) => !step.ok)).toEqual([]);
  return after ?? pixels;
}

/** What the edits themselves do: each touched look over the whole photo, kept only where the layer's real mask lets it through. */
async function editedPixels(touched: ReadonlySet<string>): Promise<Pixels> {
  let shown = freshPhoto();
  for (const layer of looks()) {
    const exposure = layer.effects[0]!.params.exposure as number;
    if (!touched.has(layer.id) || exposure === 0) continue;
    const step = { id: 's1', say: 'Look', from: { historyIndex: 0, producer: 'operator-add-adjustment' }, kind: 'role-layer', status: 'decided', binding: WHOLE,
      literal: { id: 's1', kind: 'adjust', intent: 'Look', where: { role: 'full-frame' }, node: { type: 'exposure', params: layer.effects[0]!.params } } } as unknown as RecordedStepV1;
    const everywhere = await play([step], shown);
    const mask = layer.hasMask && layer.maskEnabled ? masks.get(layer.id)! : null;
    const data = Uint8Array.from(shown.data);
    for (let y = 0; y < FRESH; y += 1) for (let x = 0; x < FRESH; x += 1) {
      const covered = !mask || mask[Math.floor(y * SIZE / FRESH) * SIZE + Math.floor(x * SIZE / FRESH)]! > 0.5;
      const i = (y * FRESH + x) * 4;
      if (covered) data.set(everywhere.data.subarray(i, i + 4), i);
    }
    shown = { ...shown, data };
  }
  return shown;
}

/** Largest channel difference. Two looks may play in either order, which rounds differently by a step or two. */
function worst(a: Pixels, b: Pixels): number {
  let max = 0;
  for (let i = 0; i < a.data.length; i += 1) max = Math.max(max, Math.abs(a.data[i]! - b.data[i]!));
  return max;
}

afterEach(() => {
  useEditorStore.setState({ resourceBridge: null, documentByteAdmissionWarning: null, droppedSelection: null });
  store().setDocument(null);
});

describe('a recording keeps where each look applied', () => {
  function bindingsAfter(edits: () => void): Record<string, unknown> {
    const recording = record();
    try {
      edits();
      return Object.fromEntries(recording.stop().steps.map((step) => [String(exposureOf(step)), step.binding]));
    } finally {
      recording.unsubscribe();
    }
  }

  it('keeps the first look on its area when a second look is added before tuning it', () => {
    openPhoto();
    expect(bindingsAfter(() => { select(LEFT); const first = addLook(); addLook(); tune(first, 0.6); })).toMatchObject({ 0.6: LEFT_BOX, 0: WHOLE });
  });

  it('keeps an unmasked look on the whole photo, whatever was selected while tuning it', () => {
    openPhoto();
    const look = addLook();
    expect(bindingsAfter(() => { select(LEFT); tune(look, 0.2); store().addLayer('Notes'); store().selectNone(); tune(look, 0.8); })).toEqual({ 0.8: WHOLE });
    expect(bindingsAfter(() => { select(LEFT); tune(look, 0.3); })).toEqual({ 0.3: WHOLE });
  });

  it('keeps the area of a look added before the recording started', () => {
    openPhoto();
    select(LEFT);
    const look = addLook();
    expect(bindingsAfter(() => { tune(look, 0.4); })).toMatchObject({ 0.4: LEFT_BOX });
  });

  it('records the whole photo once the mask is switched off', () => {
    openPhoto();
    expect(bindingsAfter(() => { select(LEFT); const look = addLook(); store().toggleLayerMaskEnabled(look); tune(look, 0.4); })).toEqual({ 0.4: WHOLE });
  });

  it('keeps a second effect on the masked look to the same area', () => {
    openPhoto();
    const recording = record();
    select(LEFT);
    addLook();
    store().addEffectToActiveLayer('vibrance');
    expect(recording.stop().steps.map((step) => step.binding)).toEqual([LEFT_BOX, LEFT_BOX]);
  });
});

describe('a recording plays back what the edits did', () => {
  function randomOf(seed: number) {
    let state = seed * 0x9e3779b1 >>> 0;
    return (below: number) => {
      state = state + 0x6d2b79f5 >>> 0;
      let t = Math.imul(state ^ state >>> 15, 1 | state);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) % below;
    };
  }

  it.each(Array.from({ length: 60 }, (_, seed) => seed + 1))('order %i', async (seed) => {
    const random = randomOf(seed);
    openPhoto();
    const areas = [LEFT, TOP, MIDDLE];
    const log: string[] = [];
    const step = () => {
      const all = looks();
      switch (random(10)) {
        case 0: case 1: log.push('select'); select(areas[random(3)]!); break;
        case 2: case 3: if (all.length < 3) { log.push('add'); addLook(); } break;
        case 4: case 5: case 6: if (all.length) { log.push('tune'); tune(all[random(all.length)]!.id, (1 + random(5)) / 10); } break;
        case 7: log.push('deselect'); store().selectNone(); break;
        case 8: log.push('reselect'); store().reselect(); break;
        default: if (store().history.undoStack.length > floor) { log.push('undo'); store().undo(); } break;
      }
    };
    let floor = 0;
    for (let i = random(5); i > 0; i -= 1) step();
    log.push('|');
    const before = new Map(looks().map((layer) => [layer.id, layer.effects]));
    const recording = record();
    floor = recording.startIndex;
    try {
      for (let i = 0; i < 12; i += 1) step();
      const recorded = recording.stop();
      expect(recorded.unrecorded, log.join(' ')).toEqual([]);
      const touched = new Set(looks().filter((layer) => before.get(layer.id) !== layer.effects).map((layer) => layer.id));
      expect(recorded.steps, log.join(' ')).toHaveLength(touched.size);
      const steps = recorded.steps.filter((entry) => exposureOf(entry) !== 0);
      expect(worst(await play(steps, freshPhoto()), await editedPixels(touched)), log.join(' ')).toBeLessThanOrEqual(3);
    } finally {
      recording.unsubscribe();
    }
  });
});
