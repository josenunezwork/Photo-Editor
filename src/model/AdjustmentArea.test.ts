import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { addAdjustments, adjustmentAreaSelection, adoptLegacySelectionAreas, missingAreaMessage, moveAdjustmentArea, restoreStoredAdjustmentAreas, stampAdjustmentArea, storedAdjustmentAreas, adoptStoredAdjustmentAreas, ADJUSTMENT_AREA_LIMIT_MESSAGE, MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES } from './AdjustmentArea';
import { documentAdjustmentAreaRecords, knownAdjustmentArea, resolveAdjustmentArea } from './adjustmentAreaRecords';
import type { Document } from './Document';
import { createDocument } from './Document';
import { createAdjustmentLayer, createRasterLayer } from './Layer';
import { createFullSelection, createSelectionFromMask, rasterizeRectangle, type Selection } from './Selection';
import { useEditorStore } from '@/state/editorStore';

const SIZE = { width: 12, height: 10 };
const box = (x: number, y: number, w: number, h: number) => rasterizeRectangle({ x, y, w, h }, { ...SIZE, antialias: false });
const node = () => createNewAdjustmentNode('exposure');
const blank = (selection: Selection | null = null): Document => ({
  ...createDocument({ id: 'doc', name: 'Doc', ...SIZE, layers: [createRasterLayer({ id: 'photo', name: 'Photo', ...SIZE })], activeLayerId: 'photo' }), selection,
});
function add(document: Document, count = 1): Document {
  const added = addAdjustments(document, 'photo', Array.from({ length: count }, node));
  if (!added.ok) throw new Error(added.message);
  return added.document;
}
const effects = (document: Document) => document.layers[0]!.effects;
const recordOf = (document: Document, index = 0) => resolveAdjustmentArea(effects(document)[index]!.area!);

describe('the area of an adjustment', () => {
  it('is shared under one selection, and new once the selection changes, so a record in use never changes', () => {
    const first = box(1, 1, 3, 3);
    const twice = add(add(blank(first)));
    expect(recordOf(twice, 1)).toBe(recordOf(twice, 0));
    const bytes = Uint8Array.from(recordOf(twice)!.data);

    // The same object with other coverage is another selection too.
    first.data = Float32Array.from(first.data, (value) => 1 - value);
    first.bounds = { x: 0, y: 0, w: SIZE.width, h: SIZE.height };
    const thrice = add({ ...twice, selection: first });
    expect(recordOf(thrice, 2)!.id).not.toBe(recordOf(thrice, 0)!.id);
    expect(recordOf(thrice, 0)).toBe(recordOf(twice, 0));
    expect(recordOf(thrice, 0)!.data).toEqual(bytes);
  });

  it('is absent for Select All, and keeps soft edges to the nearest 1/255', () => {
    expect(effects(add(blank(createFullSelection(SIZE.width, SIZE.height))))[0]).not.toHaveProperty('area');
    const soft = Float32Array.from({ length: 120 }, (_, index) => (index % 12) / 11);
    const document = add(blank(createSelectionFromMask(12, 10, soft)));
    const back = adjustmentAreaSelection(document, document.layers[0]!, effects(document)[0]!)!;
    expect(Math.max(...back.data.map((value, index) => Math.abs(value - soft[index]!)))).toBeLessThanOrEqual(0.5 / 255 + 1e-6);
  });

  it('refuses the add once the areas of one document would pass their limit', () => {
    const document = add(blank(box(1, 1, 3, 3)));
    const record = recordOf(document)!;
    Object.defineProperty(record.data, 'byteLength', { value: MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES });
    const next = { ...document, selection: box(5, 5, 2, 2) };
    expect(stampAdjustmentArea(next, next.layers[0]!, node())).toEqual({ ok: false, message: ADJUSTMENT_AREA_LIMIT_MESSAGE });
    expect(addAdjustments(next, 'photo', [node()])).toMatchObject({ ok: false });
    // The adjustments already there are still shown, and one more under the same marquee costs nothing.
    expect(addAdjustments({ ...next, selection: null }, 'photo', [node()])).toMatchObject({ ok: true });
    // Moving the one large area somewhere else gives its memory back, so that is not refused.
    expect(moveAdjustmentArea(next, 'photo', effects(next)[0]!.id, 'selection')).toMatchObject({ ok: true });
  });

  it('outlives garbage collection while only an Undo or a Redo step uses it', async () => {
    setFlagsFromString('--expose_gc');
    const collect = runInNewContext('gc') as () => void;
    const collectAll = async () => { for (let round = 0; round < 5; round += 1) { await new Promise((resolve) => { setTimeout(resolve, 10); }); collect(); } };
    const store = () => useEditorStore.getState();
    store().setDocument(blank());
    store().setSelectionDirect(box(1, 1, 3, 3));
    store().addEffectToActiveLayer('exposure');
    const [{ id, area }] = effects(store().document!) as [ReturnType<typeof node>];
    const recordId = area!.id;
    const bounds = () => resolveAdjustmentArea(effects(store().document!)[0]!.area!)?.bounds;
    store().setAdjustmentArea('photo', id, 'whole');
    store().setSelectionDirect(null);
    await collectAll();
    expect(knownAdjustmentArea(recordId)).not.toBeNull();
    store().undo(); store().undo();
    expect(bounds()).toEqual({ x: 1, y: 1, w: 3, h: 3 });
    store().undo();
    await collectAll();
    store().redo();
    expect(bounds()).toEqual({ x: 1, y: 1, w: 3, h: 3 });
    store().setDocument(null);
  });

  it('keeps its own coverage when two stored documents use one id for different areas', () => {
    const record = (value: number) => ({ id: 'area-x', name: 'Area', width: 12, height: 10, feather: 0, bounds: { x: 0, y: 0, w: 2, h: 1 }, encoding: 'raw8' as const, data: new Uint8Array([value, value]) });
    const document = () => ({ layers: [{ ...blank().layers[0]!, effects: [{ ...node(), area: { id: 'area-x', map: [12, 0, 0, 0, 10, 0, 0, 0, 1] as const } }] }] });
    const opened = [100, 200].map((value) => adoptStoredAdjustmentAreas(document(), [record(value)]));
    expect(opened.map((each) => resolveAdjustmentArea(structuredClone(each).layers[0]!.effects[0]!.area!)!.data[0])).toEqual([100, 200]);
  });
});

describe('moving an adjustment to another area', () => {
  afterEach(() => useEditorStore.getState().setDocument(null));

  it('is one Undo step each way, and changing its settings leaves the area alone', () => {
    const store = () => useEditorStore.getState();
    store().setDocument(blank());
    store().setSelectionDirect(box(1, 1, 3, 3));
    store().addEffectToActiveLayer('exposure');
    const id = effects(store().document!)[0]!.id;
    const area = () => effects(store().document!)[0]!.area;
    const made = area();
    store().setSelectionDirect(box(6, 6, 2, 2));
    store().setEffectParam('photo', id, 'exposure', 0.7);
    store().setEffectOpacity('photo', id, 0.5);
    expect(area()).toBe(made);

    const steps = store().history.undoStack.length;
    store().setAdjustmentArea('photo', id, 'selection');
    expect(resolveAdjustmentArea(area()!)!.bounds).toEqual({ x: 6, y: 6, w: 2, h: 2 });
    store().setAdjustmentArea('photo', id, 'whole');
    expect(area()).toBeUndefined();
    expect(store().history.undoStack.length).toBe(steps + 2);
    store().undo();
    store().undo();
    expect(area()).toBe(made);
  });
});

const stored = (document: Document) => structuredClone({ ...document, ...storedAdjustmentAreas(document) });

describe('a stored copy', () => {
  it('brings its areas back, and holds only those still in use', () => {
    const used = add(blank(box(1, 1, 3, 3)));
    const both = add({ ...used, selection: box(6, 6, 2, 2) });
    const only = { ...both, layers: both.layers.map((layer) => ({ ...layer, effects: layer.effects.slice(1) })) };
    expect(storedAdjustmentAreas(both).adjustmentAreas).toHaveLength(2);
    expect(storedAdjustmentAreas(only).adjustmentAreas!.map((record) => record.bounds)).toEqual([{ x: 6, y: 6, w: 2, h: 2 }]);
    const copy = restoreStoredAdjustmentAreas(stored(both));
    expect(copy).not.toHaveProperty('adjustmentAreas');
    expect(documentAdjustmentAreaRecords(copy).map((record) => record.bounds)).toEqual([{ x: 1, y: 1, w: 3, h: 3 }, { x: 6, y: 6, w: 2, h: 2 }]);
    expect(missingAreaMessage(copy)).toBeNull();
  });

  it.each<[string, (copy: ReturnType<typeof stored>) => void]>([
    ['is missing', (copy) => { (copy as { adjustmentAreas: unknown }).adjustmentAreas = []; }],
    ['is cut short', (copy) => { const [record] = copy.adjustmentAreas!; (record as { data: Uint8Array }).data = record!.data.slice(1); }],
    ['has no place', (copy) => { (copy.layers[0]!.effects[0]!.area as { map: unknown }).map = [1, 2]; }],
  ])('keeps the adjustment switched off and says so when its area %s', (_name, damage) => {
    const copy = stored(add(blank(box(1, 1, 3, 3))));
    damage(copy);
    const back = restoreStoredAdjustmentAreas(copy);
    expect(effects(back)[0]).toMatchObject({ enabled: false, disabledReason: 'missing-area', params: effects(copy)[0]!.params });
    expect(missingAreaMessage(back)).toContain('switched off');

    useEditorStore.getState().setDocument(back);
    const id = effects(back)[0]!.id;
    useEditorStore.getState().toggleEffect('photo', id);
    useEditorStore.getState().setEffectStackEnabled('photo', true);
    expect(effects(useEditorStore.getState().document!)[0]!.enabled).toBe(false);
    const whole = moveAdjustmentArea(back, 'photo', id, 'whole');
    expect(whole.ok && effects(whole.document)[0]).toMatchObject({ enabled: true });
    expect(whole.ok && effects(whole.document)[0]).not.toHaveProperty('area');
    useEditorStore.getState().setDocument(null);
  });

  it('from an older version keeps what the saved selection clipped, and is untouched when nothing was selected', () => {
    const plain = { ...blank(), layers: [{ ...blank().layers[0]!, effects: [node(), { ...node(), selection: 'ignore' as const }] },
      createAdjustmentLayer({ id: 'ask', name: 'Ask', ...SIZE, adjustmentSelection: 'ignore', effects: [node()] })] };
    expect(adoptLegacySelectionAreas(plain)).toBe(plain);
    const selected = { ...plain, selection: box(1, 1, 3, 3) };
    const opened = restoreStoredAdjustmentAreas(structuredClone(selected));
    expect(recordOf(opened)!.bounds).toEqual({ x: 1, y: 1, w: 3, h: 3 });
    expect(effects(opened)[1]).not.toHaveProperty('area');
    expect(opened.layers[1]!.effects[0]).not.toHaveProperty('area');
    // Saved again by this version, a whole-layer adjustment beside a live selection stays whole.
    const whole = { ...blank(box(2, 2, 2, 2)), layers: [{ ...blank().layers[0]!, effects: [node()] }] };
    expect(effects(restoreStoredAdjustmentAreas(stored(whole)))[0]).not.toHaveProperty('area');
  });
});
