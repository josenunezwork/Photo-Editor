import { afterEach, describe, expect, it, vi } from 'vitest';

import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { recordedFromHistoryV1, type RecordedFromHistoryResultV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { readHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { lookAreaV1 } from '@/lib/automation/recipe/lookArea';
import { recordedReplayDraftPhotoV1 } from '@/lib/automation/recorded/useRecordedReplayDraft';
import type { Layer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { recordedTracesOfV1 } from '@/ui/panels/recorded-lazy/RecordedAskModelCard';
import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from '@/ui/panels/recorded-lazy/recordedContextCapture';
import { recordedSheetRowsV1 } from '@/ui/panels/recorded-lazy/recordedSheetModel';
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
const tokens = new Map<string, number>();
let writes = 0;
const write = (id: string, data: Float32Array) => { masks.set(id, Float32Array.from(data)); tokens.set(id, writes += 1); };

function openPhoto() {
  masks.clear();
  tokens.clear();
  store().newDocument(SIZE, SIZE, 'white');
  useEditorStore.setState({
    droppedSelection: null,
    resourceBridge: {
      createLayer: vi.fn(), uploadMask: vi.fn(), backupLayer: vi.fn(), restoreLayer: vi.fn(), disposeBackup: (id: string) => { masks.delete(id); },
      createMask: (layer: { id: string }, fill: number) => write(layer.id, new Float32Array(SIZE * SIZE).fill(fill)),
      uploadMaskTopDown: (id: string, _w: number, _h: number, data: Float32Array) => write(id, data),
      copyMask: (id: string, backup: string) => write(backup, masks.get(id)!),
      restoreMask: (backup: string, id: string) => write(id, masks.get(backup)!),
      deleteMask: (id: string) => { masks.delete(id); },
      disposeLayer: (id: string) => { masks.delete(id); },
      maskPixelToken: (id: string) => (masks.has(id) ? String(tokens.get(id)) : null),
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
      return recordedFromHistoryV1(stack, { startIndex, endIndex: stack.length - 1 }, recordedContextsOfV1(capture), { document: store().document! });
    },
  };
}

function select([x0, y0, x1, y1]: Rect) {
  const data = new Float32Array(SIZE * SIZE);
  for (let y = y0; y < y1; y += 1) data.fill(1, y * SIZE + x0, y * SIZE + x1);
  store().setSelectionDirect(createSelectionFromMask(SIZE, SIZE, data), 'Marquee select');
}

/** A stroke on the mask, as the canvas commits one: pixels first, then the History entry. */
function paintMask(id: string, value: number) {
  const before = Float32Array.from(masks.get(id)!);
  const after = Float32Array.from(before).fill(value, 0, SIZE * 8);
  write(id, after);
  store().commitCompletedResourceCommand('Brush stroke', () => write(id, after), () => write(id, before));
}

const looks = () => store().document!.layers.filter((layer) => layer.type === 'adjustment');
const toggleShown = (id: string) => store().setLayerVisibility(id, !store().document!.layers.find((layer) => layer.id === id)!.visible, false);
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
    const mask = layer.hasMask && layer.maskEnabled && (layer.maskProperties?.density ?? 1) > 0 ? masks.get(layer.id)! : null;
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
    expect(bindingsAfter(() => { select(LEFT); tune(look, 0.2); store().addLayer(); store().selectNone(); tune(look, 0.8); })).toEqual({ 0.8: WHOLE });
    expect(bindingsAfter(() => { select(LEFT); tune(look, 0.3); })).toEqual({ 0.3: WHOLE });
  });

  it('keeps the area of a look added before the recording started', () => {
    openPhoto();
    select(LEFT);
    const look = addLook();
    expect(bindingsAfter(() => { tune(look, 0.4); })).toMatchObject({ 0.4: LEFT_BOX });
  });

  const CANNOT = { status: 'cannot-repeat', kind: 'document' };
  const changes: Array<[string, (id: string) => void]> = [
    ['inverted', (id) => store().setLayerMaskProperties(id, { inverted: true })],
    ['at half density', (id) => store().setLayerMaskProperties(id, { density: 0.5 })],
    ['feathered', (id) => store().setLayerMaskProperties(id, { feather: 4 })],
    ['painted', (id) => paintMask(id, 0.5)],
    ['replaced by a white mask', (id) => { store().deleteLayerMask(id); store().addLayerMask('white'); }],
    ['hidden with its layer', (id) => toggleShown(id)],
  ];
  describe.each(['before the recording', 'while recording', 'after the tuning'])('a mask changed %s', (when) => {
    it.each(changes)('says it cannot be repeated when %s', (_name, change) => {
      openPhoto();
      select(LEFT);
      let look = when === 'before the recording' ? addLook() : '';
      if (look) change(look);
      const recording = record();
      if (!look) look = addLook();
      if (when === 'while recording') change(look);
      tune(look, 0.4);
      if (when === 'after the tuning') change(look);
      const { steps } = recording.stop();
      expect(steps).toHaveLength(1);
      expect(steps[0]).toMatchObject(CANNOT);
      expect(steps[0]!.say).toMatch(/^Exposure: /);
    });
  });

  it('keeps the area when a mask stroke is undone, or the mask change is put back', () => {
    openPhoto();
    expect(bindingsAfter(() => {
      select(LEFT); const look = addLook(); paintMask(look, 0.5); store().undo();
      store().setLayerMaskProperties(look, { inverted: true }); store().setLayerMaskProperties(look, { inverted: false }); tune(look, 0.4);
    })).toEqual({ 0.4: LEFT_BOX });
  });

  it('keeps the area of a mask added to a look from a selection', () => {
    openPhoto();
    expect(bindingsAfter(() => { const look = addLook(); select(LEFT); store().addLayerMask('selection'); store().selectNone(); tune(look, 0.4); })).toEqual({ 0.4: LEFT_BOX });
  });

  it('no longer names the area once a picture layer carries its mask elsewhere', () => {
    openPhoto();
    store().addLayer();
    const id = store().document!.activeLayerId!;
    select(LEFT);
    store().addLayerMask('selection');
    const area = () => lookAreaV1(store().document!, id, store().history.undoStack);
    expect(area()).toMatchObject({ kind: 'area', fromSelection: true });
    store().setLayerOffset(id, { x: 8, y: 0 });
    expect(area()).toEqual({ kind: 'inexact', why: 'mask' });
  });

  it('leaves each step at its own entry, with the context of the area it was recorded on', () => {
    openPhoto();
    select(LEFT);
    const look = addLook();
    const recording = record();
    store().addLayer();
    tune(look, 0.6);
    const kept = recording.stop();
    expect(kept.steps[0]!.from.historyIndex).toBe(recording.startIndex + 1);
    expect(kept.contexts.get(recording.startIndex + 1)!.selection!.bbox).toMatchObject({ x0: 0, x1: 0.5 });
    expect(recordedSheetRowsV1(kept.steps, kept.unrecorded).map((row) => row.kind)).toEqual(['unrecorded', 'step']);

    const second = record();
    store().toggleLayerMaskEnabled(look);
    store().reselect();
    tune(look, 0.7);
    const whole = second.stop();
    expect(whole.steps[0]).toMatchObject({ binding: WHOLE, status: 'decided', candidates: [WHOLE, LEFT_BOX] });
    expect(recordedTracesOfV1(whole.steps, whole.contexts)).toEqual([]);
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

  /** True when the look applies exactly where its mask was made, or everywhere: what a recording can say. */
  const plain = (layer: Layer) => layer.visible && (!layer.hasMask || !layer.maskEnabled || layer.maskProperties?.density === 0
    || (!layer.maskProperties?.inverted && (layer.maskProperties?.density ?? 1) === 1 && !layer.maskProperties?.feather
      && masks.get(layer.id)!.includes(0) && masks.get(layer.id)!.every((value) => value === 0 || value === 1)));

  it('covers every kind of edit, and both outcomes', async () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 160; seed += 1) {
      const random = randomOf(seed);
      openPhoto();
      const areas = [LEFT, TOP, MIDDLE];
      const log: string[] = [];
      let floor = 0;
      const did = (name: string) => { log.push(name); seen.add(name); };
      const step = () => {
        const all = looks();
        const look = all.length ? all[random(all.length)]! : null;
        const kind = random(16);
        if (kind <= 1) { did('select'); select(areas[random(3)]!); }
        else if (kind <= 3) { if (all.length < 3) { did('add'); addLook(); } }
        else if (kind <= 6) { if (look) { did('tune'); tune(look.id, (1 + random(5)) / 10); } }
        else if (kind === 7) { did('deselect'); store().selectNone(); }
        else if (kind === 8) { did('reselect'); store().reselect(); }
        else if (kind <= 10) { if (store().history.undoStack.length > floor) { did('undo'); store().undo(); } }
        else if (kind === 11) { did('redo'); store().redo(); }
        else if (!look) return;
        else if (kind === 12) { did('hide/show'); toggleShown(look.id); }
        else if (!look.hasMask) {
          const from = store().document!.selection?.bounds && random(3) ? 'selection' : 'white';
          did(`mask from ${from}`); store().setActiveLayer(look.id); store().addLayerMask(from);
        }
        else if (kind === 13) { did('mask on/off'); store().toggleLayerMaskEnabled(look.id); }
        else if (kind === 14) {
          const change = [{ inverted: !look.maskProperties?.inverted }, { density: random(3) / 2 }, { feather: random(2) * 5 }][random(3)]!;
          did('mask ' + Object.keys(change)[0]!); store().setLayerMaskProperties(look.id, change);
        } else if (random(2)) { did('mask painted'); paintMask(look.id, 0.2 + writes / 1e5); }
        else { did('mask deleted'); store().deleteLayerMask(look.id); }
      };
      for (let i = random(8); i > 0; i -= 1) step();
      log.push('|');
      const before = new Map(looks().map((layer) => [layer.id, layer.effects]));
      const recording = record();
      floor = recording.startIndex;
      try {
        for (let i = 0; i < 14; i += 1) step();
        const recorded = recording.stop();
        const stack = store().history.undoStack;
        const layerOf = (entry: RecordedStepV1) => {
          const command = stack[entry.from.historyIndex]!;
          const node = readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)!.lineage.supersedesKey;
          return looks().find((layer) => layer.effects[0]!.id === node)!;
        };
        const said = `seed ${seed}: ${log.join(' ')}`;
        const touched = looks().filter((layer) => before.get(layer.id) !== layer.effects).map((layer) => layer.id).sort();
        expect(recorded.steps.map((entry) => layerOf(entry).id).sort(), said).toEqual(touched);
        for (const entry of recorded.steps) {
          expect(entry.status === 'cannot-repeat', said).toBe(!plain(layerOf(entry)));
          did(entry.status);
        }
        const kept = recorded.steps.filter((entry) => entry.status !== 'cannot-repeat');
        const replayed = await play(kept.filter((entry) => exposureOf(entry) !== 0), freshPhoto());
        expect(worst(replayed, await editedPixels(new Set(kept.map((entry) => layerOf(entry).id)))), said).toBeLessThanOrEqual(3);
      } finally {
        recording.unsubscribe();
      }
    }
    expect([...seen].sort()).toEqual(['add', 'cannot-repeat', 'decided', 'deselect', 'hide/show', 'mask deleted', 'mask density', 'mask feather',
      'mask from selection', 'mask from white', 'mask inverted', 'mask on/off', 'mask painted', 'redo', 'reselect', 'select', 'tune', 'undo']);
  }, 60_000);
});
