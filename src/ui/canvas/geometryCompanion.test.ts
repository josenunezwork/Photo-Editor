import { beforeEach, describe, expect, it, vi } from 'vitest';

import { materializeDocumentGeometryPlan, planDocumentGeometry, type DocumentGeometryOperation } from '@/lib/document/documentGeometry';
import { layerDocumentCorners } from '@/lib/layer/layerTransform';
import { createDocument } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

import { CANVAS_FILL_LAYER_NAME, canvasFillCompanion, type GeometryCompanion } from './geometryCompanion';
import { withGeometryCompanion } from './geometryCompanionCommit';

const store = useEditorStore.getState;
let pixels: Map<string, Uint8Array>;

/** Every byte the photo owns, by layer. */
const bytes = () => [...pixels].map(([id, data]) => [id, [...data]]);

function resize(operation: DocumentGeometryOperation, companion?: GeometryCompanion, label = 'Canvas size') {
  const before = store().document!;
  const plan = planDocumentGeometry(before, operation);
  if (plan.kind !== 'planned') throw new Error('expected a plan');
  const raw = materializeDocumentGeometryPlan(plan, before)!;
  const token = store().acquireDocumentIsolation(before.id, { mode: 'strict' });
  const after = companion ? companion.attach(raw) : raw;
  withGeometryCompanion(store(), companion).commitCompletedDocumentResourceCommand(label, before, after, () => {}, () => {}, undefined, 0, { isolationToken: token });
  const published = store().document;
  store().releaseDocumentIsolation(token, () => store().document === published);
  return before;
}

beforeEach(() => {
  pixels = new Map([['photo', Uint8Array.from({ length: 4 * 3 * 4 }, (_, index) => (index * 37) % 256)]]);
  store().setDocument(createDocument({
    activeLayerId: 'photo', height: 3, id: 'doc', layers: [createRasterLayer({ height: 3, id: 'photo', name: 'Photo', width: 4 })], name: 'Photo', width: 4,
  }));
  store().setResourceBridge({
    disposeLayer: (id: string) => { pixels.delete(id); },
    readLayerPixels: (layer: Layer) => ({ data: pixels.get(layer.id)!, height: layer.sourceSize.h, width: layer.sourceSize.w }),
    installLayerPixelsChecked: (layer: Layer, _width: number, _height: number, data: Uint8Array) => {
      if (pixels.has(layer.id)) return false;
      pixels.set(layer.id, data.slice());
      return true;
    },
  } as unknown as LayerResourceBridge);
});

describe('canvas fill', () => {
  it('puts the color under the photo in the same History step as the resize, keeping the active layer', () => {
    resize({ anchor: 'center', height: 7, kind: 'resize-canvas', width: 8 }, canvasFillCompanion([250, 251, 252]));
    const { document, history } = store();
    expect(history.undoStack.map((command) => command.label)).toEqual(['Canvas size']);
    expect(document).toMatchObject({ activeLayerId: 'photo', height: 7, width: 8 });
    expect(document!.layers[0]).toMatchObject({ locked: true, name: CANVAS_FILL_LAYER_NAME, sourceSize: { h: 1, w: 1 } });
    expect(layerDocumentCorners(document!.layers[0]!)).toEqual([{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 7 }, { x: 0, y: 7 }]);
    expect(document!.layers[1]).toMatchObject({ id: 'photo', offset: { x: 2, y: 2 } });
    expect([...pixels.get(document!.layers[0]!.id)!]).toEqual([250, 251, 252, 255]);
  });

  it('gives back every byte on one Undo, and the same color on Redo, twice over', () => {
    const start = bytes();
    const before = resize({ anchor: 'center', height: 7, kind: 'resize-canvas', width: 8 }, canvasFillCompanion([9, 8, 7]));
    const grown = store().document;
    const filled = bytes();
    for (let cycle = 0; cycle < 2; cycle += 1) {
      store().undo();
      expect(store().document).toBe(before);
      expect(bytes()).toEqual(start);
      store().redo();
      expect(store().document).toStrictEqual(grown);
      expect(bytes()).toEqual(filled);
    }
  });

  it('stretches the fill that is there when the color is the same, and adds one for another color', () => {
    resize({ anchor: 'center', height: 7, kind: 'resize-canvas', width: 8 }, canvasFillCompanion([9, 8, 7]));
    const first = store().document!.layers[0]!.id;
    const before = resize({ anchor: 'center', height: 20, kind: 'resize-canvas', width: 8 }, canvasFillCompanion([9, 8, 7]));
    expect(store().document!.layers.map((layer) => layer.id)).toEqual([first, 'photo']);
    expect(layerDocumentCorners(store().document!.layers[0]!)).toEqual([{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 20 }, { x: 0, y: 20 }]);
    store().undo();
    expect(store().document).toBe(before);
    expect(pixels.has(first)).toBe(true);
    resize({ anchor: 'center', height: 20, kind: 'resize-canvas', width: 8 }, canvasFillCompanion([1, 1, 1]));
    expect(store().document!.layers).toHaveLength(3);
  });

  it('leaves no pixels behind when the step does not finish, and keeps them when it did', () => {
    const start = bytes();
    const companion = canvasFillCompanion([1, 2, 3]);
    companion.attach(store().document!);
    companion.discard();
    expect(bytes()).toEqual(start);

    const used = canvasFillCompanion([1, 2, 3]);
    resize({ anchor: 'center', height: 7, kind: 'resize-canvas', width: 8 }, used);
    used.discard();
    expect(pixels.size).toBe(2);
  });

  it('refuses a fill the device could not hold, before anything is published', () => {
    store().setResourceBridge({ disposeLayer: vi.fn(), installLayerPixelsChecked: () => false } as unknown as LayerResourceBridge);
    expect(() => canvasFillCompanion([1, 2, 3]).attach(store().document!)).toThrow();
  });

  it('mirrors itself in the compensation of a failed Undo or Redo', () => {
    const calls: string[] = [];
    const companion = { attach: vi.fn(), discard: vi.fn(), install: () => calls.push('install'), remove: () => calls.push('remove') } as unknown as GeometryCompanion;
    const commit = vi.fn();
    withGeometryCompanion({ ...store(), commitCompletedDocumentResourceCommand: commit }, companion)
      .commitCompletedDocumentResourceCommand('x', store().document!, store().document!, () => calls.push('redo'), () => calls.push('undo'), undefined, 0, {
        resourceReplayRecovery: { compensateRedo: () => calls.push('compensateRedo'), compensateUndo: () => calls.push('compensateUndo') },
      } as never);
    const [, , , redo, undo, , , options] = commit.mock.calls[0]!;
    redo(); undo(); options.resourceReplayRecovery.compensateRedo(); options.resourceReplayRecovery.compensateUndo();
    expect(calls).toEqual(['redo', 'install', 'undo', 'remove', 'remove', 'compensateRedo', 'compensateUndo', 'install']);
  });
});

it('Trim is one step that Undo gives back byte for byte', () => {
  const start = bytes();
  const before = resize({ height: 1, kind: 'crop', width: 2, x: 1, y: 1 }, undefined, 'Trim');
  expect(store().document).toMatchObject({ height: 1, width: 2 });
  expect(store().document!.layers[0]).toMatchObject({ offset: { x: -1, y: -1 } });
  expect(store().history.undoStack.map((command) => command.label)).toEqual(['Trim']);
  expect(bytes()).toEqual(start);
  store().undo();
  expect(store().document).toBe(before);
  expect(bytes()).toEqual(start);
});
