import { beforeEach, describe, expect, it } from 'vitest';

import { madeByPlacedLight, matchColorLutTitle, PLACED_LIGHT_LUT_ID } from '@/lib/effect/effectName';
import { firstMoveOfLifted, liftedStep } from '@/lib/history/liftedStep';
import { createDocument, updateLayer } from '@/model/Document';
import { createId, createRasterLayer, type Layer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

import type { PlaceFit } from './addFromAnotherPhoto';

const editor = () => useEditorStore.getState();
const layers = () => editor().document!.layers;

/** Holds the pixels of layers and of the copies kept for Undo, by their first byte. */
function canvas() {
  const held = new Map<string, number>(), copy = (from: string, to: string) => { held.set(to, held.get(from)!); };
  const lay = (layer: Layer, _width: number, _height: number, data: Uint8Array) => { held.set(layer.id, data[0]!); return true; };
  const bridge = {
    installLayerPixelsChecked: lay, replaceLayerPixelsChecked: lay, copyLayer: copy, restoreLayer: copy,
    disposeLayer: (id: string) => { held.delete(id); }, disposeBackup: (id: string) => { held.delete(id); },
    createMask: () => undefined, uploadMask: () => undefined, invalidateEffectCache: () => undefined, invalidateEffectCaches: () => undefined,
  } as unknown as LayerResourceBridge;
  return { bridge, held };
}

async function place(gain: number, shadowX: number, ink: number): Promise<PlaceFit> {
  return {
    light: await createLutAsset(createId(PLACED_LIGHT_LUT_ID), {
      title: matchColorLutTitle('Room'), size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1],
      data: Float32Array.from({ length: 24 }, (_, at) => ((Math.floor(at / 3) >> (at % 3)) & 1) * gain),
    }),
    blur: 1.5, grain: null,
    shadow: { at: { x: shadowX, y: 200, w: 60, h: 20 }, data: new Uint8Array(6 * 2 * 4).fill(ink), width: 6, height: 2 },
  };
}

describe('a thing from another photo', () => {
  let held: Map<string, number>, dog: Layer;
  beforeEach(async () => {
    const stand = canvas();
    held = stand.held;
    editor().setDocument(createDocument({ name: 'Room', width: 400, height: 300, layers: [createRasterLayer({ name: 'Room', width: 400, height: 300 })] }));
    editor().setResourceBridge(stand.bridge);
    dog = { ...createRasterLayer({ name: 'Dog', width: 4, height: 4, hasMask: true }), offset: { x: 100, y: 100 }, size: { w: 80, h: 110 } };
    expect(editor().addFromAnotherPhoto(editor().document!, dog, { data: new Uint8Array(64).fill(1), mask: new Float32Array(16).fill(1) }, await place(0.8, 110, 2))).toBe(true);
  });

  it('comes with its shadow and its light in one step, and goes with one Undo', () => {
    const [, shadow, thing] = layers();
    expect(thing).toMatchObject({ id: dog.id, name: 'Dog', maskProperties: { feather: 1.5 } });
    expect(thing!.effects.map(({ type }) => type)).toEqual(['gaussian-blur', '3d-lut']);
    expect(shadow).toMatchObject({ offset: { x: 110, y: 200 }, size: { w: 60, h: 20 }, opacity: 1 });
    // Both are chosen, so they move as one, and equally strong, so the Layers panel shows one opacity for them.
    expect(editor().selectedLayerIds).toEqual([shadow!.id, thing!.id]);

    editor().undo();
    expect(layers()).toHaveLength(1);
    expect(editor().document!.lutAssets).toEqual({});
    expect(held.size).toBe(0);
    editor().redo();
    expect([held.get(shadow!.id), held.get(thing!.id)]).toEqual([2, 1]);
    expect(layers()).toHaveLength(3);
  });

  it('is matched again in one step that keeps the strength of its light, and a shadow that was taken away', async () => {
    const shadowId = layers()[1]!.id, light = () => layers()[2]!.effects.find(madeByPlacedLight)!, first = light().params.digest;
    editor().setEffectOpacity(dog.id, light().id, 0.4);
    expect(editor().matchPlaceAgain(editor().document!, dog.id, await place(0.5, 30, 3))).toBe(true);
    expect(light().opacity).toBe(0.4);
    expect(light().params.digest).not.toBe(first);
    expect(layers()[1]).toMatchObject({ id: shadowId, offset: { x: 30, y: 200 }, visible: true });
    expect(held.get(shadowId)).toBe(3);

    editor().undo();
    expect(light().params.digest).toBe(first);
    expect(layers()[1]!.offset.x).toBe(110);
    expect(held.get(shadowId)).toBe(2);

    // Hung on the wall it casts none, but the layer stays for when it stands again.
    editor().matchPlaceAgain(editor().document!, dog.id, { ...await place(0.5, 30, 3), shadow: null });
    expect([held.get(shadowId), layers()[1]!.visible]).toEqual([0, true]);

    editor().setLayerVisibility(shadowId, false, false);
    editor().matchPlaceAgain(editor().document!, dog.id, await place(0.5, 30, 3));
    expect(layers()[1]!.visible).toBe(false);
  });

  it('lets a thing be taken off the photo in one step, which Undo gives back with the selection', () => {
    editor().selectAll();
    const before = editor().document!, drawn = ['Filled Place', 'Moved Thing'].map((name, at) => ({ layer: createRasterLayer({ name, width: 4, height: 4 }), data: new Uint8Array(64).fill(7 + at) }));
    expect(editor().addDrawnLayers(before, liftedStep(drawn[1]!.layer.id), drawn, 1)).toBe(true);
    const names = ['Room', 'Filled Place', 'Moved Thing', 'Contact Shadow 1', 'Dog'], pixels = () => drawn.map(({ layer }) => held.get(layer.id));
    expect(layers().map(({ name }) => name)).toEqual(names);
    expect([editor().document!.activeLayerId, editor().document!.selection]).toEqual([drawn[1]!.layer.id, null]);

    editor().undo();
    expect(editor().document).toMatchObject({ layers: before.layers, selection: before.selection });
    expect(pixels()).toEqual([undefined, undefined]);
    editor().redo();
    expect(layers().map(({ name }) => name)).toEqual(names);
    expect(pixels()).toEqual([7, 8]);
    // Its first move is part of that step, the next one is not.
    const top = () => editor().history.undoStack.at(-1), moveTo = (x: number) => {
      const from = editor().document!, id = drawn[1]!.layer.id, first = firstMoveOfLifted(top(), [id]);
      editor().commitDocumentChange(first?.label ?? 'Move layer', from, updateLayer(from, id, (layer) => ({ ...layer, offset: { x, y: 0 } })),
        first ? { coalesceKey: first.coalesceKey, undoDocument: from } : undefined);
    };
    const steps = editor().history.undoStack.length, bytes = top()!.memoryBytes;
    moveTo(30);
    expect([editor().history.undoStack.length, top()!.memoryBytes]).toEqual([steps, bytes]);
    moveTo(50);
    expect(editor().history.undoStack).toHaveLength(steps + 1);
    editor().undo();
    expect(layers()[2]!.offset.x).toBe(30);
    editor().undo();
    expect([editor().document!.layers, ...pixels()]).toEqual([before.layers, undefined, undefined]);
    editor().redo();
    expect([layers()[2]!.offset.x, ...pixels()]).toEqual([30, 7, 8]);
    // A photo that has changed since is left alone.
    expect(editor().addDrawnLayers(before, liftedStep(drawn[1]!.layer.id), drawn, 1)).toBe(false);
  });

  it('refuses to add a cut-out whose pixels are all transparent', async () => {
    const before = editor().document!, countBefore = layers().length;
    const ghost = { ...createRasterLayer({ name: 'Ghost', width: 4, height: 4, hasMask: true }), offset: { x: 10, y: 10 }, size: { w: 40, h: 40 } };
    expect(editor().addFromAnotherPhoto(before, ghost, { data: new Uint8Array(64), mask: new Float32Array(16).fill(1) }, await place(0.8, 10, 2))).toBe(false);
    expect(layers()).toHaveLength(countBefore);
    expect(editor().document).toBe(before);
  });
});
