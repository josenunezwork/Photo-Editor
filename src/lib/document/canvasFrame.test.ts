import { describe, expect, it } from 'vitest';

import { planDocumentGeometry } from '@/lib/document/documentGeometry';
import { createDocument } from '@/model/Document';
import type { CanvasAnchor } from '@/model/EditorValueTypes';
import { createRasterLayer } from '@/model/Layer';

import { CANVAS_ANCHOR_FACTORS, edgeBand, edgeColor, extendToAspect, frameSideChanges, frameSideLines, layersReachInto, sizeWithMargins } from './canvasFrame';

const PHOTO = { height: 1000, width: 1600 };

function band(pixels: ReadonlyArray<readonly [number, number, number, number]>): Uint8Array {
  return Uint8Array.from(pixels.flat());
}

describe('sizeWithMargins', () => {
  it('adds the margin to both sides of a centered axis and to the far side of an anchored one', () => {
    expect(sizeWithMargins(PHOTO, { across: 200, down: 200 }, 'center')).toEqual({ height: 1400, width: 2000 });
    expect(sizeWithMargins(PHOTO, { across: 200, down: 100 }, 'top-left')).toEqual({ height: 1100, width: 1800 });
    expect(sizeWithMargins(PHOTO, { across: 200, down: 100 }, 'top')).toEqual({ height: 1100, width: 2000 });
  });

  it('is even on every open side, for every anchor', () => {
    for (const anchor of Object.keys(CANVAS_ANCHOR_FACTORS) as CanvasAnchor[]) {
      const changes = frameSideChanges(PHOTO, sizeWithMargins(PHOTO, { across: 33, down: 33 }, anchor), anchor);
      expect(Object.values(changes).every((px) => px === 0 || px === 33), anchor).toBe(true);
    }
  });
});

describe('extendToAspect', () => {
  it('extends the shorter side and never crops', () => {
    expect(extendToAspect(PHOTO, 1, 1)).toEqual({ height: 1600, width: 1600 });
    expect(extendToAspect(PHOTO, 4, 5)).toEqual({ height: 2000, width: 1600 });
    expect(extendToAspect(PHOTO, 16, 9)).toEqual({ height: 1000, width: 1778 });
    for (let width = 1; width < 60; width += 7) {
      for (let height = 1; height < 60; height += 5) {
        for (const [w, h] of [[1, 1], [4, 5], [16, 9]] as const) {
          const grown = extendToAspect({ height, width }, w, h);
          expect(grown.width >= width && grown.height >= height && (grown.width === width || grown.height === height)).toBe(true);
          expect(extendToAspect(grown, w, h)).toEqual(grown);
        }
      }
    }
  });
});

describe('frameSideChanges and frameSideLines', () => {
  it('moves the content exactly where the geometry plan does, odd pixels included', () => {
    const document = createDocument({ height: 7, id: 'd', layers: [createRasterLayer({ height: 7, id: 'a', name: 'A', width: 10 })], activeLayerId: 'a', name: 'D', width: 10 });
    for (const anchor of Object.keys(CANVAS_ANCHOR_FACTORS) as CanvasAnchor[]) {
      const plan = planDocumentGeometry(document, { anchor, height: 4, kind: 'resize-canvas', width: 15 });
      if (plan.kind !== 'planned') throw new Error('expected a plan');
      const changes = frameSideChanges({ height: 7, width: 10 }, { height: 4, width: 15 }, anchor);
      expect({ x: changes.left + 0, y: changes.top + 0 }, anchor).toEqual({ x: plan.after.layers[0]!.offset.x + 0, y: plan.after.layers[0]!.offset.y + 0 });
    }
  });

  it('says what each side gains and loses', () => {
    expect(frameSideLines({ bottom: 200, left: 200, right: 200, top: 200 })).toEqual([{ cuts: false, text: 'Adds 200 px on every side' }]);
    expect(frameSideLines({ bottom: -50, left: 1200, right: 1200, top: 0 })).toEqual([
      { cuts: false, text: 'Adds 1,200 px left and right' }, { cuts: true, text: 'Cuts 50 px bottom' },
    ]);
    expect(frameSideLines({ bottom: 0, left: 0, right: 0, top: 0 })).toEqual([]);
  });
});

describe('edgeColor', () => {
  it('takes the common edge color, not an average pulled by a product touching the edge', () => {
    const white = Array.from({ length: 7 }, () => [250, 251, 252, 255] as const);
    expect(edgeColor([band([...white, [0, 0, 0, 255], [10, 0, 0, 255]])])).toEqual([250, 251, 252]);
  });

  it('has no color for see-through edges', () => {
    expect(edgeColor([band([[9, 9, 9, 0], [9, 9, 9, 0], [200, 0, 0, 255]])])).toBeNull();
    expect(edgeColor([])).toBeNull();
  });

  it('reads thin bands that stay inside a tiny photo', () => {
    expect(edgeBand(PHOTO, 'right')).toEqual({ h: 1000, w: 4, x: 1596, y: 0 });
    expect(edgeBand({ height: 2, width: 3 }, 'bottom')).toEqual({ h: 2, w: 3, x: 0, y: 0 });
  });
});

describe('layersReachInto', () => {
  it('is true only for a growing side that a visible layer already crosses', () => {
    const layer = createRasterLayer({ height: 10, id: 'a', name: 'A', offset: { x: -5, y: 0 }, width: 15 });
    const document = { height: 10, layers: [layer], width: 10 };
    expect(layersReachInto(document, { bottom: 0, left: 3, right: 0, top: 0 })).toBe(true);
    expect(layersReachInto(document, { bottom: 3, left: 0, right: 3, top: 3 })).toBe(false);
    expect(layersReachInto({ ...document, layers: [{ ...layer, visible: false }] }, { bottom: 0, left: 3, right: 0, top: 0 })).toBe(false);
  });
});
