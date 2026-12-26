import { initializeCanvas, writePsdUint8Array } from 'ag-psd';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getPreset } from '@/engine/ops/presets';
import { executeAgentManageLayerMaskV1 } from '@/lib/automation/agent/layer/agentLayerMaskExecution';
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';
import { recordedFromHistoryV1, type RecordedFromHistoryResultV1 } from '@/lib/automation/recorded/recordedFromHistory';
import { readHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import { LOOK_AREA_LAYER_RULES, lookAreaV1 } from '@/lib/automation/recipe/lookArea';
import { automationEditorStatus, type AutomationEditorStatusInput } from '@/lib/automation/recipe/status';
import { recordedReplayDraftPhotoV1 } from '@/lib/automation/recorded/useRecordedReplayDraft';
import { putLookOn } from '@/lib/effect/putLookOn';
import { parsePhotoshopBuffer } from '@/lib/project/photoshop';
import {
  createLayerStyle,
  createSmartObjectContent,
  createTextContent,
  DEFAULT_BLEND_IF,
  type Layer,
} from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { recordedTracesOfV1 } from '@/ui/panels/recorded-lazy/RecordedAskModelCard';
import { observeRecordedChangeV1, observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from '@/ui/panels/recorded-lazy/recordedContextCapture';
import { recordedHandsV1 } from '@/ui/panels/recorded-lazy/recordedHandWork';
import { recordedLooksLeftV1 } from '@/ui/panels/recorded-lazy/recordedLooksLeft';
import { recordedSheetRowsV1 } from '@/ui/panels/recorded-lazy/recordedSheetModel';
import { useEditorStore } from './editorStore';
import type { Command } from './history';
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
      invalidateEffectCaches: vi.fn(), captureCompositeSample: () => null,
      createMask: (layer: { id: string }, fill: number) => write(layer.id, new Float32Array(SIZE * SIZE).fill(fill)),
      uploadMaskTopDown: (id: string, _w: number, _h: number, data: Float32Array) => write(id, data),
      copyMask: (id: string, backup: string) => write(backup, masks.get(id)!),
      restoreMask: (backup: string, id: string) => write(id, masks.get(backup)!),
      replaceMask: (backup: string, id: string) => write(id, masks.get(backup)!),
      deleteMask: (id: string) => { masks.delete(id); },
      disposeLayer: (id: string) => { masks.delete(id); },
      maskPixelToken: (id: string) => (masks.has(id) ? String(tokens.get(id)) : null),
      readMaskPixels: (layer: { id: string }) => {
        const data = masks.get(layer.id);
        if (!data) return null;
        const rgba = new Uint8ClampedArray(SIZE * SIZE * 4);
        for (let i = 0; i < data.length; i += 1) {
          const byte = Math.round(data[i]! * 255);
          rgba.set([byte, byte, byte, 255], i * 4);
        }
        return { width: SIZE, height: SIZE, data: rgba };
      },
    } as unknown as LayerResourceBridge,
  });
  store().clearHistory();
}

/** Records as the panel does (`RecordedAutomationHost`). */
function record() {
  const startIndex = store().history.undoStack.length;
  const capture = startRecordedContextCaptureV1(store().document!.id, store().history.undoStack);
  let settled = store().document!;
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.history.undoStack === previous.history.undoStack || !state.document) return;
    observeRecordedChangeV1(capture, { entries: previous.history.undoStack, settled }, { entries: state.history.undoStack, document: state.document });
    settled = state.document;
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
      const stack = store().history.undoStack, range = { startIndex, endIndex: stack.length - 1 }, document = store().document!;
      const handWork = recordedHandsV1(stack, range, capture.changes, document, () => null);
      const looks = recordedLooksLeftV1(stack, range, capture.changes, document, handWork);
      return recordedFromHistoryV1(stack, range, recordedContextsOfV1(capture), { document, handWork, ...(looks ? { looks } : {}) });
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

    // A Look too, at the strength it was given and with the part that was tuned, and it is saved like that.
    openPhoto();
    putLookOn(getPreset('vintage')!);
    const recording = record(), photo = store().document!.layers[0]!.id;
    expect(putLookOn(getPreset('teal-orange')!, 0.5)).toBe('');
    select(LEFT);
    store().setEffectParam(photo, store().document!.layers[0]!.effects.at(-1)!.id, 'amount', -0.9);
    const { steps, unrecorded } = recording.stop();
    expect(unrecorded).toEqual([]);
    expect(steps).toMatchObject([{ say: 'Apply Teal & Orange at 50%, adjusted', literal: { type: 'apply-look-preset', presetId: 'teal-orange' },
      look: { strength: 0.5, parts: [{ at: 3, node: { type: 'vignette', params: { amount: -0.9 } } }] } }]);
    expect(parseStoredRecordedAutomationV1(automationOf(steps))).toMatchObject({ ok: true, automation: { steps } });
  });

  it('keeps an area in its shape, however soft or faint, and refuses a broken one', async () => {
    /** Selects each pixel by its distance from the middle, brightens, and says how much brighter another photo gets at three places. */
    const played = async (takenAt: (distance: number) => number) => {
      openPhoto();
      const recording = record();
      const data = Float32Array.from({ length: SIZE * SIZE }, (_, at) => takenAt(Math.hypot((at % SIZE) + 0.5 - SIZE / 2, Math.floor(at / SIZE) + 0.5 - SIZE / 2)));
      store().setSelectionDirect(createSelectionFromMask(SIZE, SIZE, data), 'Lasso select');
      tune(addLook(), 0.8);
      const saved = parseStoredRecordedAutomationV1(JSON.parse(JSON.stringify(automationOf(recording.stop().steps))));
      if (!saved.ok) throw new Error(saved.errors.join());
      const { steps } = saved.automation, photo = freshPhoto(), { data: after } = await play(steps, photo);
      const brighter = (x: number, y: number) => after[(y * FRESH + x) * 4]! - photo.data[(y * FRESH + x) * 4]!;
      return { steps, middle: brighter(48, 48), halfway: brighter(72, 48), corner: brighter(21, 21) };
    };
    const { steps, ...soft } = await played((distance) => Math.min(1, Math.max(0, (20 - distance) / 8)));
    expect(steps).toMatchObject([{ kind: 'role-layer', binding: { kind: 'relative-box', of: 'canvas' }, shape: { columns: 40, rows: 40 } }]);
    expect(soft.corner).toBe(0);
    expect(soft.middle).toBeGreaterThan(12);
    expect(soft.halfway).toBeGreaterThan(soft.middle * 0.35);
    expect(soft.halfway).toBeLessThan(soft.middle * 0.65);
    const faint = await played((distance) => (distance < 20 ? 0.4 : 0));
    expect(faint.corner).toBe(0);
    expect(faint.middle).toBeGreaterThan(soft.middle * 0.25);
    expect(faint.middle).toBeLessThan(soft.middle * 0.55);
    const broken = automationOf(steps.map((step) => (step.kind === 'role-layer' && step.shape ? { ...step, shape: { ...step.shape, rows: 41 } } : step)));
    expect(parseStoredRecordedAutomationV1(broken)).toMatchObject({ ok: false });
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
    expect(area()).toEqual({ kind: 'inexact', why: 'layer' });
  });

  it('keeps a look on the photo in the area it was made in, and never in what is selected while tuning it', () => {
    openPhoto();
    const add = () => { store().addEffectToActiveLayer('exposure'); return store().selectedEffectId!; };
    const tuned = (node: string, value: number) => store().setEffectParam(store().document!.layers[0]!.id, node, 'exposure', value);
    expect(bindingsAfter(() => { select(LEFT); const look = add(); select(TOP); tuned(look, 0.4); })).toEqual({ 0.4: LEFT_BOX });
    expect(bindingsAfter(() => { store().selectNone(); const look = add(); select(LEFT); tuned(look, 0.2); })).toEqual({ 0.2: WHOLE });
    expect(bindingsAfter(() => {
      store().selectNone(); const look = add(); select(LEFT); store().setAdjustmentArea(store().document!.layers[0]!.id, look, 'selection'); store().selectNone();
    })).toEqual({ 0: LEFT_BOX });

    // After a move the area lies elsewhere than the selection it was made from, so the step is not replayed in the wrong place.
    store().setDocument(null);
    openPhoto();
    select(LEFT);
    const look = add();
    const recording = record();
    store().setLayerOffset(store().document!.layers[0]!.id, { x: 8, y: 0 });
    tuned(look, 0.6);
    expect(recording.stop().steps.at(-1)).toMatchObject({ status: 'cannot-repeat' });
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
    const live = second.stop();
    expect(live.steps[0]).toMatchObject({ binding: WHOLE, status: 'decided' });
    expect(live.steps[0]).not.toHaveProperty('candidates');
    expect(parseStoredRecordedAutomationV1(automationOf(live.steps)).ok).toBe(true);

    const third = record();
    tune(look, 0.8);
    store().selectNone();
    const settled = third.stop();
    expect(settled.steps[0]).toMatchObject({ binding: WHOLE, status: 'decided' });
    expect(recordedTracesOfV1(settled.steps, settled.contexts)).toEqual([]);
  });

  it('checks every Layer field in the allow-list on the look and its ancestor group', () => {
    openPhoto();
    store().addGroup({ name: 'Pass-through' });
    const groupId = store().document!.activeLayerId!;
    const lookId = addLook();
    const baseDoc = store().document!;
    const stack = store().history.undoStack;
    expect(lookAreaV1(baseDoc, lookId, stack)).toEqual({ kind: 'whole-photo' });

    const nonDefaultBlendIf = structuredClone(DEFAULT_BLEND_IF);
    Object.assign(nonDefaultBlendIf.underlying, { whiteFade: 20, whiteFull: 40 });
    const mutate: Readonly<Record<keyof Layer, (layer: Layer) => Layer>> = {
      id: (l) => l,
      name: (l) => ({ ...l, name: 'Renamed' }),
      aiMade: (l) => ({ ...l, aiMade: 'part' }),
      backgroundBlur: (l) => ({ ...l, backgroundBlur: { version: 1, sourceLayerId: 'photo', aperture: 0.68, focus: 0.35, groundY: 0.78, hasGround: true } }),
      locked: (l) => ({ ...l, locked: true }),
      transparencyLocked: (l) => ({ ...l, transparencyLocked: !l.transparencyLocked }),
      collapsed: (l) => ({ ...l, collapsed: true }),
      colorLabel: (l) => ({ ...l, colorLabel: 'blue' }),
      sourceProvenance: (l) => ({
        ...l,
        sourceProvenance: {
          version: 1, importMode: 'open',
          original: { name: 'a.png', type: 'image/png', byteSize: 10, lastModified: null, fingerprint: null },
          capabilities: { pixelStorage: 'embedded', originalFileBytes: 'not-retained', linkedFile: 'not-linked', refresh: 'reimport-required' },
        },
      }),
      type: (l) => l,
      visible: (l) => ({ ...l, visible: false }),
      parentId: (l) => ({ ...l, parentId: 'missing-parent' }),
      hasMask: (l) => ({ ...l, hasMask: true }),
      maskEnabled: (l) => ({ ...l, maskEnabled: false }),
      maskLinked: (l) => ({ ...l, maskLinked: false }),
      maskProperties: (l) => ({ ...l, maskProperties: { inverted: true } }),
      effects: (l) => ({ ...l, effects: [] }),
      adjustmentScope: (l) => ({ ...l, adjustmentScope: 'group' }),
      opacity: (l) => ({ ...l, opacity: 0.75 }),
      blendMode: (l) => ({ ...l, blendMode: l.type === 'group' ? 'normal' : 'multiply' }),
      offset: (l) => ({ ...l, offset: { x: 4, y: 0 } }),
      rotation: (l) => ({ ...l, rotation: 0.25 }),
      sourceSize: (l) => ({ ...l, sourceSize: { w: SIZE / 2, h: SIZE } }),
      size: (l) => ({ ...l, size: { w: SIZE / 2, h: SIZE } }),
      quad: (l) => ({ ...l, quad: { corners: [{ x: 0, y: 0 }, { x: SIZE, y: 0 }, { x: SIZE, y: SIZE }, { x: 0, y: SIZE }] } }),
      styles: (l) => ({ ...l, styles: [createLayerStyle('drop-shadow')] }),
      smartObject: (l) => ({ ...l, smartObject: createSmartObjectContent('Placed') }),
      blendIf: (l) => ({ ...l, blendIf: nonDefaultBlendIf }),
      text: (l) => ({ ...l, text: createTextContent(SIZE, SIZE) }),
      vector: (l) => ({ ...l, vector: { shapes: [] } }),
      clipToBelow: (l) => ({ ...l, clipToBelow: true }),
      adjustmentSelection: (l) => ({ ...l, adjustmentSelection: 'ignore' }),
    };

    const withLayer = (targetId: string, fn: (layer: Layer) => Layer) => ({
      ...baseDoc,
      layers: baseDoc.layers.map((each) => (each.id === targetId ? fn(each) : each)),
    });

    for (const [key, rule] of Object.entries(LOOK_AREA_LAYER_RULES) as Array<[keyof Layer, (typeof LOOK_AREA_LAYER_RULES)[keyof Layer]]>) {
      if (rule === 'must-be-default') {
        expect(lookAreaV1(withLayer(lookId, mutate[key]), lookId, stack).kind, `layer.${key}`).toBe('inexact');
        expect(lookAreaV1(withLayer(groupId, mutate[key]), lookId, stack).kind, `group.${key}`).toBe('inexact');
      } else if (rule === 'harmless') {
        expect(lookAreaV1(withLayer(lookId, mutate[key]), lookId, stack), `layer.${key}`).toEqual({ kind: 'whole-photo' });
        expect(lookAreaV1(withLayer(groupId, mutate[key]), lookId, stack), `group.${key}`).toEqual({ kind: 'whole-photo' });
      }
    }
  });

  /** Changes a layer the way an opened file brings it in, outside History. */
  const patch = (id: string, change: Partial<Layer>) => {
    const document = store().document!;
    store().setDocument({ ...document, layers: document.layers.map((layer) => (layer.id === id ? { ...layer, ...change } : layer)) });
  };
  const blendIf = structuredClone(DEFAULT_BLEND_IF);
  Object.assign(blendIf.underlying, { whiteFade: 20, whiteFull: 40 });

  it.each<[string, (look: string, group: string) => void, string]>([
    ['opacity', (look) => store().setLayerOpacity(look, 0.5), 'its layer is not at full opacity'],
    ['blend mode', (look) => patch(look, { blendMode: 'multiply' }), 'its layer has its own blend mode'],
    ['Blend If', (look) => store().setLayerBlendIf(look, blendIf), 'its layer uses Blend If'],
    ['clipping', (look) => patch(look, { clipToBelow: true, adjustmentScope: 'clipping-base' }), 'it is clipped to the layer below'],
    ['Normal group', (_look, group) => store().setLayerBlendMode(group, 'normal'), 'it is in a group that limits it'],
    ['group opacity', (_look, group) => store().setLayerOpacity(group, 0.5), 'it is in a group that limits it'],
    ['anything else', (look) => patch(look, { offset: { x: 4, y: 0 } }), 'its layer has settings that cannot be repeated'],
  ])('names the real reason when a look without a mask is refused: %s', (_name, change, reason) => {
    openPhoto();
    store().addGroup({ name: 'Group' });
    const group = store().document!.activeLayerId!;
    store().addLayer();
    const look = addLook();
    expect(store().document!.layers.find((layer) => layer.id === look)!.parentId).toBe(group);
    change(look, group);
    store().clearHistory();
    const recording = record();
    tune(look, 0.4);
    expect(recording.stop().steps[0]).toMatchObject({ status: 'cannot-repeat', say: `Exposure: ${reason}` });
  });

  it('refuses the layer change together with the look it belongs to, and leaves other layer changes alone', () => {
    openPhoto();
    const photo = store().document!.layers[0]!.id;
    store().addGroup({ name: 'Group' });
    const group = store().document!.activeLayerId!;
    const look = addLook();
    const statusesAfter = (edits: () => void) => {
      const recording = record();
      edits();
      return recording.stop().steps.map(({ say, status }) => [say, status]);
    };
    const refusedChange = ["Change the layer: the look on it can't be repeated", 'cannot-repeat'];
    // On a new photo the active layer is the photo itself, so a kept opacity step would fade the photo.
    expect(statusesAfter(() => { store().setLayerOpacity(look, 0.5); tune(look, 0.4); store().setLayerOpacity(photo, 0.9); })).toEqual([
      ['Exposure: its layer is not at full opacity', 'cannot-repeat'], refusedChange, ['Change the layer', 'decided'],
    ]);
    store().setLayerOpacity(look, 1);
    expect(statusesAfter(() => { tune(look, 0.5); store().setLayerBlendMode(group, 'normal'); })).toEqual([
      ['Exposure: it is in a group that limits it', 'cannot-repeat'], refusedChange,
    ]);
  });

  it('records a Levels layer opened from a PSD on the whole photo, and never asks about a selection that does not hold it', () => {
    initializeCanvas(() => { throw new Error('No canvas is needed for raw pixels.'); },
      (width, height) => ({ colorSpace: 'srgb', data: new Uint8ClampedArray(width * height * 4), width, height } as ImageData));
    const plain = { shadowInput: 0, highlightInput: 255, shadowOutput: 0, highlightOutput: 255, midtoneInput: 1 };
    const pixels = { width: 8, height: 8, data: new Uint8Array(8 * 8 * 4).fill(120) };
    const opened = parsePhotoshopBuffer(writePsdUint8Array({
      width: 8, height: 8, imageData: pixels,
      children: [
        { name: 'Photo', imageData: pixels },
        { name: 'Levels', adjustment: { type: 'levels', rgb: { ...plain, midtoneInput: 2 }, red: plain, green: plain, blue: plain } },
      ],
    }, { noBackground: true })).document;
    openPhoto();
    store().setDocument(opened);
    const look = looks()[0]!;
    expect(look).toMatchObject({ hasMask: false, adjustmentSelection: 'ignore' });
    const recording = record();
    store().setSelectionDirect(createSelectionFromMask(8, 8, Float32Array.from({ length: 64 }, (_, index) => (index % 8 < 4 ? 1 : 0))));
    store().setEffectOpacity(look.id, look.effects[0]!.id, 0.5);
    const step = recording.stop().steps[0]!;
    expect(step).toMatchObject({ status: 'decided', binding: WHOLE });
    expect(step.candidates).toBeUndefined();
  });

  it('does not leak a mask origin after a failed upload or cancelled agent command onto white, black, inverted or pasted masks', async () => {
    for (const nextMask of ['white', 'black', 'selection-inverted', 'paste'] as const) {
      openPhoto();
      const donor = nextMask === 'paste' ? (() => { select(TOP); return addLook(); })() : null;
      if (donor) store().copyLayerMaskToClipboard(donor);
      const look = addLook();
      select(LEFT);

      const bridge = store().resourceBridge as unknown as { uploadMaskTopDown: (id: string, w: number, h: number, data: Float32Array) => void };
      const upload = bridge.uploadMaskTopDown;
      bridge.uploadMaskTopDown = () => { throw new Error('upload failed'); };
      expect(() => store().addLayerMask('selection'), nextMask).toThrow('upload failed');
      bridge.uploadMaskTopDown = upload;

      if (nextMask === 'paste') store().pasteLayerMask(look);
      else store().addLayerMask(nextMask);
      store().selectNone();

      expect(lookAreaV1(store().document!, look, store().history.undoStack), `after failed upload -> ${nextMask}`).toEqual({ kind: 'inexact', why: 'mask' });
      expect(automationEditorStatus(store() as unknown as AutomationEditorStatusInput).activeLayer?.maskConfines, nextMask).toBe(false);
    }

    for (const nextMask of ['white', 'black', 'selection-inverted', 'paste'] as const) {
      openPhoto();
      const donor = nextMask === 'paste' ? (() => { select(TOP); return addLook(); })() : null;
      if (donor) store().copyLayerMaskToClipboard(donor);
      const look = addLook();
      select(LEFT);
      const before = store().document!;
      let checks = 0;
      const cancelled = await executeAgentManageLayerMaskV1(
        { operation: 'add-mask-from-selection' },
        { expectedDocument: before, assertActive: () => ++checks < 3 },
      );
      expect(cancelled.code, nextMask).toBe('cancelled');

      if (nextMask === 'paste') store().pasteLayerMask(look);
      else store().addLayerMask(nextMask);
      store().selectNone();

      expect(lookAreaV1(store().document!, look, store().history.undoStack), `after cancelled agent -> ${nextMask}`).toEqual({ kind: 'inexact', why: 'mask' });
    }

    openPhoto();
    const look = addLook();
    select(LEFT);
    const committed = await executeAgentManageLayerMaskV1({ operation: 'add-mask-from-selection' }, { expectedDocument: store().document!, assertActive: () => true });
    expect(committed.code).toBe('committed');
    expect(lookAreaV1(store().document!, look, store().history.undoStack)).toMatchObject({ kind: 'area', fromSelection: true });
  });

  it('refreshes mask tokens across tab switches (restoreDocumentSession) and restored graphics contexts (setResourceBridge)', () => {
    openPhoto();
    select(LEFT);
    const look = addLook();
    const sessionA = store().captureDocumentSession();

    // Tab switch + rehydration changes GPU mask tokens without modifying pixels.
    store().newDocument(SIZE, SIZE, 'white');
    tokens.set(look, writes += 100);
    store().restoreDocumentSession(sessionA);
    const rec1 = record();
    tune(look, 0.5);
    expect(rec1.stop().steps[0]).toMatchObject({ status: 'decided', binding: LEFT_BOX });
    expect(automationEditorStatus(store() as unknown as AutomationEditorStatusInput).activeLayer?.maskConfines).toBe(true);

    // Restored graphics context installs a new resource bridge with fresh tokens.
    const oldBridge = store().resourceBridge!;
    const restoredBridge: LayerResourceBridge = {
      ...oldBridge,
      maskPixelToken: (id: string) => (masks.has(id) ? `restored:${tokens.get(id)}` : null),
    };
    store().setResourceBridge(restoredBridge);
    const rec2 = record();
    tune(look, 0.7);
    expect(rec2.stop().steps[0]).toMatchObject({ status: 'decided', binding: LEFT_BOX });
    expect(automationEditorStatus(store() as unknown as AutomationEditorStatusInput).activeLayer?.maskConfines).toBe(true);
  });

  it('gives a merged or flattened look its own true reason instead of calling it hidden or removed', () => {
    openPhoto();
    const rec = record();
    select(LEFT);
    const look = addLook();
    tune(look, 0.4);
    const before = store().document!;
    const flat = { ...before, selection: null, layers: [{ ...before.layers[0]!, id: 'flat' }], activeLayerId: 'flat', revision: before.revision + 1 };
    store().commitCompletedDocumentResourceCommand('Flatten image', before, flat, () => undefined, () => undefined);
    const step = rec.stop().steps[0]!;
    expect(step).toMatchObject({ status: 'cannot-repeat' });
    expect(step.say).toBe('Exposure: it was merged or flattened');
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
  const plain = (layer: Layer) => !layer.hasMask || !layer.maskEnabled || layer.maskProperties?.density === 0
    || (!layer.maskProperties?.inverted && (layer.maskProperties?.density ?? 1) === 1 && !layer.maskProperties?.feather
      && masks.get(layer.id)!.includes(0) && masks.get(layer.id)!.every((value) => value === 0 || value === 1));
  const setBy = (command: Command) => readHistoryRecipeMintWitnessV1(command.recipeMintWitness, command)?.lineage.supersedesKey;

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
        const kind = random(19);
        if (kind <= 1) { did('select'); select(areas[random(3)]!); }
        else if (kind <= 3) { if (all.length < 3) { did('add'); addLook(); } }
        else if (kind <= 6) { if (look) { did('tune'); tune(look.id, (1 + random(5)) / 10); } }
        else if (kind === 7) { did('deselect'); store().selectNone(); }
        else if (kind === 8) { did('reselect'); store().reselect(); }
        else if (kind <= 10) { if (store().history.undoStack.length > floor) { did('undo'); store().undo(); } }
        else if (kind === 11) { did('redo'); store().redo(); }
        else if (!look) return;
        else if (kind === 12) { did('hide/show'); toggleShown(look.id); }
        else if (kind === 16) { did('look on/off'); store().toggleEffect(look.id, look.effects[0]!.id); }
        else if (kind === 17) { did('look moved up'); store().setActiveLayer(look.id); store().moveActiveLayer(1); }
        else if (kind === 18) { did('look deleted'); store().setActiveLayer(look.id); store().deleteActiveLayer(false); }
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
        const layerOf = (entry: RecordedStepV1) => looks().find((layer) => layer.effects[0]!.id === setBy(stack[entry.from.historyIndex]!))!;
        const said = `seed ${seed}: ${log.join(' ')}`;
        // Each look the recording set and that is still seen, in the order they lie. One from before that went is named.
        const set = new Set(stack.slice(floor).map(setBy));
        const touched = looks().filter(({ effects: [look], visible }) => visible && look!.enabled && set.has(look!.id)).map((layer) => layer.id);
        expect(recorded.steps.map((entry) => layerOf(entry).id), said).toEqual(touched);
        const isGone = ([id, [was]]: [string, Layer['effects']]) => was!.enabled && !looks().find((layer) => layer.id === id)?.effects[0]!.enabled;
        if ([...before].some(isGone)) expect(recorded.unrecorded, said).not.toEqual([]);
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
    expect([...seen].sort()).toEqual(['add', 'cannot-repeat', 'decided', 'deselect', 'hide/show', 'look deleted', 'look moved up', 'look on/off',
      'mask deleted', 'mask density', 'mask feather', 'mask from selection', 'mask from white', 'mask inverted', 'mask on/off', 'mask painted',
      'redo', 'reselect', 'select', 'tune', 'undo']);
  }, 60_000);
});
