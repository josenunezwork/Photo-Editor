import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { createRasterLayer, createTextContent, findLayerById, type Layer } from '@/model/Layer';
import type { TransformCorners } from '@/ui/canvas/geometry/rectTransform';

import type { TransformInteraction } from './interactionTypes';
import { layerCarriedTo, transformSnapScene, transformStep, type TransformDragKeys } from './transformDrag';

const layer = (id: string, x: number, y: number, w: number, h: number): Layer => createRasterLayer({ id, name: id, width: w, height: h, offset: { x, y } });
const box = (x: number, y: number, w: number, h: number): TransformCorners => [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }];
const moving = layer('moving', 100, 100, 80, 40);
const photo = createDocument({ id: 'd', name: 'd', width: 400, height: 300, layers: [moving, layer('still', 300, 20, 50, 50)], activeLayerId: 'moving' });
const scene = transformSnapScene(photo, ['moving'], [{ id: 'g', orientation: 'horizontal', position: 222 }]);
const none: TransformDragKeys = { shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };

function step(more: Partial<TransformInteraction>, to: [number, number], keys: Partial<TransformDragKeys> = {}, snaps = true) {
  const startCorners = more.startCorners ?? box(100, 100, 80, 40);
  const draft: TransformInteraction = {
    type: 'transform', mode: 'quad-move', lockAspect: true, layerId: 'moving', before: photo, start: { x: 0, y: 0 }, current: { x: 0, y: 0 },
    startRotation: 0, rotation: 0, corners: startCorners, handleIndex: 0, ...more, startCorners,
  };
  const point = { x: draft.start.x + to[0], y: draft.start.y + to[1] };
  return transformStep(draft, point, { ...none, ...keys }, findLayerById(draft.before.layers, draft.layerId) ?? null, snaps ? scene : null, 1);
}

describe('moving with Free Transform', () => {
  it('lands on the middle of the photo and says so', () => {
    const { corners, marks } = step({}, [57, 33]);
    expect(corners).toEqual(box(160, 130, 80, 40));
    expect(marks.lines.filter(({ canvasCenter }) => canvasCenter)).toHaveLength(2);
    expect(marks.text).toBe('→ 60 px · ↓ 30 px · Centered');
  });

  it('lands on another layer’s edge and on a guide', () => {
    expect(step({}, [117, 0]).corners[1].x).toBe(300);
    expect(step({}, [0, 79]).corners[3].y).toBe(222);
  });

  it.each(['altKey', 'ctrlKey', 'metaKey'] as const)('lets go of every line while %s is held', (key) => {
    const { corners, marks } = step({}, [57, 33], { [key]: true });
    expect(corners).toEqual(box(157, 133, 80, 40));
    expect([marks.lines, marks.gaps]).toEqual([[], []]);
  });

  it('lands words by their letters, not by the wider frame the Text tool draws round them', () => {
    const words = { ...layer('words', 0, 0, 400, 300), text: { ...createTextContent(400, 300), content: 'Sale', fontSize: 40, x: 60, y: 90 } };
    const { x, y, w, h } = layerContentBounds(words);
    const frame = { layerId: 'words', before: { ...photo, layers: [...photo.layers, words] }, startCorners: box(x - 6, y - 9, w + 14, h + 20) };
    expect(step(frame, [302 - x - w, 0]).corners[0]).toEqual({ x: 300 - w - 6, y: y - 9 });
    // Sized too, however far short of the frame's side the words end.
    for (const wide of [w + 14, 3 * w]) {
      const ends = (at: TransformCorners) => at[0].x + (at[1].x - at[0].x) * (w + 6) / wide;
      const pulled = { ...frame, startCorners: box(x - 6, y - 9, wide, h + 20), mode: 'edge', handleIndex: 1 } as const;
      const to = wide * (304 - x) / (w + 6) - wide;
      expect(ends(step(pulled, [to, 0], {}, false).corners)).toBeCloseTo(298);
      expect(ends(step(pulled, [to, 0]).corners)).toBeCloseTo(300);
    }
  });

  it('keeps to one axis with Shift, and to whole pixels', () => {
    expect(step({}, [31.4, 12], { shiftKey: true }, false).corners).toEqual(box(131, 100, 80, 40));
  });
});

describe('sizing with Free Transform', () => {
  const corner = { mode: 'corner', handleIndex: 2 } as const;

  it('pulls the dragged corner onto a line and keeps the proportions', () => {
    const { corners, marks } = step(corner, [117, 58]);
    expect(corners).toEqual(box(100, 100, 200, 100));
    // Only the side that landed: the others say nothing new.
    expect(marks.lines.map(({ axis, position }) => [axis, position])).toEqual([['x', 300]]);
  });

  it('leaves the lines alone with Command, and frees the proportions with Shift', () => {
    expect(step(corner, [118, 20], { shiftKey: true }).corners[2]).toEqual({ x: 300, y: 160 });
    expect(step(corner, [118, 20], { shiftKey: true, metaKey: true }).corners[2]).toEqual({ x: 298, y: 160 });
  });

  it('sizes from the middle with Option', () => {
    expect(step(corner, [20, 10], { altKey: true }, false).corners).toEqual(box(80, 90, 120, 60));
  });

  it('reads out the size, with a percentage while both sides share one', () => {
    expect(step(corner, [40, 20], {}, false).marks.text).toMatch(/^120 × 60 px · 150%$/);
    expect(step(corner, [40, 0], { shiftKey: true }, false).marks.text).toMatch(/^120 × 40 px$/);
  });
});

describe('turning with Free Transform', () => {
  const deg = Math.PI / 180;
  const turn = (startRotation: number, by: number, keys: Partial<TransformDragKeys> = {}) => {
    const start = { x: 240, y: 120 };
    const to = { x: 140 + 100 * Math.cos(by * deg) - start.x, y: 120 + 100 * Math.sin(by * deg) - start.y };
    return step({ mode: 'rotate', handleIndex: 2, startRotation: startRotation * deg, rotation: startRotation * deg, start }, [to.x, to.y], keys);
  };

  it('steps to whole multiples of 15° with Shift, from any starting angle', () => {
    expect(turn(7, 10, { shiftKey: true }).marks.text).toBe('15.0°');
    expect(turn(7, -9, { shiftKey: true }).marks.text).toBe('0.0°');
  });

  it('turns about the opposite corner with Option', () => {
    const { corners } = turn(0, 30, { altKey: true });
    expect(corners[0].x).toBeCloseTo(100);
    expect(corners[0].y).toBeCloseTo(100);
  });
});

describe('bending with Corners', () => {
  it('moves one corner alone, and one axis of it with Shift', () => {
    const bent = { mode: 'corner', distort: true, handleIndex: 1 } as const;
    expect(step(bent, [12, 7], {}, false).corners).toEqual([{ x: 100, y: 100 }, { x: 192, y: 107 }, { x: 180, y: 140 }, { x: 100, y: 140 }]);
    expect(step(bent, [12, 7], { shiftKey: true }, false).corners[1]).toEqual({ x: 192, y: 100 });
  });

  it('takes the corner beside it the other way in Perspective, with no keys held', () => {
    expect(step({ mode: 'corner', distort: true, perspective: true, handleIndex: 1 }, [12, 7], {}, false).corners)
      .toEqual([{ x: 88, y: 100 }, { x: 192, y: 100 }, { x: 180, y: 140 }, { x: 100, y: 140 }]);
  });

  it('pulls both ends of the side under the pointer on a turned layer, along that side', () => {
    const pull = (startCorners: TransformCorners, to: [number, number]) =>
      step({ mode: 'corner', distort: true, perspective: true, handleIndex: 0, startCorners }, to, {}, false).corners.map(({ x, y }) => [+x.toFixed(6), +y.toFixed(6)]);
    // A quarter turn: the layer's first corner is the top right one on the canvas.
    const [a, b, c, d] = box(100, 100, 80, 40);
    expect(pull([b, c, d, a], [12, 7])).toEqual([[192, 100], [180, 140], [100, 140], [88, 100]]);
    // An eighth of a turn: a square on its tip.
    expect(pull([{ x: 100, y: 0 }, { x: 200, y: 100 }, { x: 100, y: 200 }, { x: 0, y: 100 }], [10, 10])).toEqual([[110, 10], [190, 90], [100, 200], [0, 100]]);
  });

  it('leans the layer when a side is slid along itself', () => {
    expect(step({ mode: 'edge', distort: true, handleIndex: 0 }, [20, 6], { shiftKey: true }, false).corners)
      .toEqual([{ x: 120, y: 100 }, { x: 200, y: 100 }, { x: 180, y: 140 }, { x: 100, y: 140 }]);
  });
});

describe('what the layer stores', () => {
  const start = box(100, 100, 80, 40);

  it('stays a plain size and angle until its sides stop being square', () => {
    expect(layerCarriedTo(moving, start, box(100, 100, 160, 80))).toMatchObject({ offset: { x: 100, y: 100 }, size: { w: 160, h: 80 } });
    expect(layerCarriedTo(moving, start, box(100, 100, 160, 80))!.quad).toBeUndefined();
    expect(layerCarriedTo(moving, start, [{ x: 100, y: 100 }, { x: 190, y: 95 }, { x: 180, y: 140 }, { x: 100, y: 140 }])!.quad).toBeDefined();
  });
});
