/**
 * Direct coverage for the gesture geometry helpers.
 *
 * ADR 0068 §2 recorded that this maths could not be covered because "jsdom
 * can't drive the gestures". That was true while the functions were private to
 * the 6,126-line coordinator; they are module scope in `gestureGeometry.ts`
 * now, and a guide radius, a hit-test order or a group's offset capture is a
 * total function of its arguments. These are the arguments.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import { passThroughGroupEligibility } from '@/engine/groupCompositing';
import { setLayerAlphaReader, setLayerPixelBoundsReader } from '@/lib/layer/layerContentBounds';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX } from '@/lib/shell/guides';
import { measureTextInkBounds, renderTextToPixels } from '@/lib/text/text';
import { createDocument } from '@/model/Document';
import type { Guide } from '@/model/Guide';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type TextContent } from '@/model/Layer';
import { canvasThingAt } from '@/ui/canvas/canvasThing';

import { layersAtDocumentPoint, lockedTextLayerAtDocumentPoint, moveHistoryLabel, movePressAt, moveTargetOffsets, moveTargetVisibleBounds, nearestGuideAtPoint, updateMovedLayerOffsets, normalizeWheelDeltaPx, snapAngleEndpoint, textLayerAtDocumentPoint, wheelLooksLikeMouseNotch } from './gestureGeometry';

vi.mock('@/lib/text/text', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/text/text')>(),
  measureTextInkBounds: vi.fn(() => null),
  renderTextToPixels: vi.fn((_text: unknown, width: number, height: number) => new Uint8Array(width * height * 4)),
}));

function guide(id: string, orientation: Guide['orientation'], position: number): Guide {
  return { id, orientation, position };
}

describe('nearestGuideAtPoint', () => {
  it('returns the nearest guide inside the snap radius, not merely the first', () => {
    const guides = [guide('far', 'vertical', 104), guide('near', 'vertical', 101)];

    expect(nearestGuideAtPoint(guides, { x: 100, y: 0 }, 1)?.id).toBe('near');
  });

  it('keeps the earlier guide when two are exactly as close', () => {
    // Strictly-less-than comparison: a later guide never displaces an equal one,
    // so a stack of coincident guides always grabs the same member.
    const guides = [guide('first', 'horizontal', 48), guide('second', 'horizontal', 52)];

    expect(nearestGuideAtPoint(guides, { x: 0, y: 50 }, 1)?.id).toBe('first');
  });

  it('measures each guide on its own axis', () => {
    const guides = [guide('vertical', 'vertical', 50), guide('horizontal', 'horizontal', 10)];

    expect(nearestGuideAtPoint(guides, { x: 200, y: 12 }, 1)?.id).toBe('horizontal');
  });

  it('returns null when nothing is within the radius', () => {
    const guides = [guide('only', 'vertical', 100)];
    const justOutside = 100 + DEFAULT_GUIDE_SNAP_THRESHOLD_PX + 1;

    expect(nearestGuideAtPoint(guides, { x: justOutside, y: 0 }, 1)).toBeNull();
    expect(nearestGuideAtPoint([], { x: 100, y: 0 }, 1)).toBeNull();
  });

  it('measures the radius in screen pixels, so zooming in narrows it in document space', () => {
    const guides = [guide('only', 'vertical', 100)];

    // 4 document px away: 4 screen px at 1x (inside 6), 16 screen px at 4x.
    expect(nearestGuideAtPoint(guides, { x: 104, y: 0 }, 1)?.id).toBe('only');
    expect(nearestGuideAtPoint(guides, { x: 104, y: 0 }, 4)).toBeNull();
  });
});

describe('layersAtDocumentPoint', () => {
  const hit = { x: 10, y: 10 };

  function documentOf(...layers: ReturnType<typeof createRasterLayer>[]) {
    return createDocument({ name: 'hit test', width: 64, height: 64, layers });
  }

  it('returns the layers under the point topmost first', () => {
    const bottom = createRasterLayer({ id: 'bottom', name: 'Bottom', width: 32, height: 32 });
    const top = createRasterLayer({ id: 'top', name: 'Top', width: 32, height: 32 });

    expect(layersAtDocumentPoint(documentOf(bottom, top), hit).map((layer) => layer.id))
      .toEqual(['top', 'bottom']);
  });

  it('skips a layer the point misses', () => {
    const away = createRasterLayer({
      id: 'away', name: 'Away', width: 8, height: 8, offset: { x: 40, y: 40 },
    });
    const under = createRasterLayer({ id: 'under', name: 'Under', width: 32, height: 32 });

    expect(layersAtDocumentPoint(documentOf(under, away), hit).map((layer) => layer.id))
      .toEqual(['under']);
  });

  it('skips a hidden layer and a layer inside a hidden group', () => {
    const hiddenGroup = createGroupLayer({ id: 'group', name: 'Group', width: 64, height: 64, visible: false });
    const inGroup = createRasterLayer({
      id: 'in-group', name: 'In group', width: 32, height: 32, parentId: 'group',
    });
    const hidden = createRasterLayer({
      id: 'hidden', name: 'Hidden', width: 32, height: 32, visible: false,
    });
    const shown = createRasterLayer({ id: 'shown', name: 'Shown', width: 32, height: 32 });

    expect(layersAtDocumentPoint(documentOf(hiddenGroup, inGroup, hidden, shown), hit).map((layer) => layer.id))
      .toEqual(['shown']);
  });

  it('keeps a locked layer, because the refusal belongs to the caller', () => {
    // movePressAt filters the locked ones; the text lookups want them, so
    // a locked headline over an editable caption can still be reported.
    const locked = createRasterLayer({ id: 'locked', name: 'Locked', width: 32, height: 32, locked: true });

    expect(layersAtDocumentPoint(documentOf(locked), hit).map((layer) => layer.id)).toEqual(['locked']);
  });

  it('returns only raster layers, so a group is never its own hit', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 64, height: 64 });
    const child = createRasterLayer({
      id: 'child', name: 'Child', width: 32, height: 32, parentId: 'group',
    });

    expect(layersAtDocumentPoint(documentOf(group, child), hit).map((layer) => layer.id)).toEqual(['child']);
  });
});

describe('moveTargetOffsets', () => {
  it('captures only the target layer for a raster target', () => {
    const one = createRasterLayer({ id: 'one', name: 'One', width: 8, height: 8, offset: { x: 3, y: 4 } });
    const two = createRasterLayer({ id: 'two', name: 'Two', width: 8, height: 8, offset: { x: 9, y: 9 } });
    const document = createDocument({ name: 'move', width: 32, height: 32, layers: [one, two] });

    expect(moveTargetOffsets(document, one)).toEqual({ one: { x: 3, y: 4 } });
  });

  it('captures the whole subtree for a group target', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 32, height: 32 });
    const nested = createGroupLayer({
      id: 'nested', name: 'Nested', width: 16, height: 16, parentId: 'group',
    });
    const child = createRasterLayer({
      id: 'child', name: 'Child', width: 8, height: 8, offset: { x: 1, y: 2 }, parentId: 'group',
    });
    const grandchild = createRasterLayer({
      id: 'grandchild', name: 'Grandchild', width: 8, height: 8, offset: { x: 5, y: 6 }, parentId: 'nested',
    });
    const outside = createRasterLayer({ id: 'outside', name: 'Outside', width: 8, height: 8 });
    const document = createDocument({
      name: 'move', width: 32, height: 32, layers: [group, nested, child, grandchild, outside],
    });

    expect(moveTargetOffsets(document, group)).toEqual({
      group: { x: 0, y: 0 },
      nested: { x: 0, y: 0 },
      child: { x: 1, y: 2 },
      grandchild: { x: 5, y: 6 },
    });
  });

  it('copies the offsets, so the drag-start capture cannot alias live layer state', () => {
    const layer = createRasterLayer({ id: 'one', name: 'One', width: 8, height: 8, offset: { x: 3, y: 4 } });
    const document = createDocument({ name: 'move', width: 32, height: 32, layers: [layer] });

    const captured = moveTargetOffsets(document, layer);
    captured.one!.x = 999;

    expect(layer.offset).toEqual({ x: 3, y: 4 });
  });
});

describe('moveTargetOffsets with several layers selected', () => {
  const group = createGroupLayer({ id: 'group', name: 'Group', width: 32, height: 32 });
  const child = createRasterLayer({ id: 'child', name: 'Child', width: 8, height: 8, offset: { x: 1, y: 2 }, parentId: 'group' });
  const one = createRasterLayer({ id: 'one', name: 'One', width: 8, height: 8, offset: { x: 3, y: 4 } });
  const two = createRasterLayer({ id: 'two', name: 'Two', width: 8, height: 8, offset: { x: 9, y: 9 }, locked: true });
  const three = createRasterLayer({ id: 'three', name: 'Three', width: 8, height: 8, offset: { x: 5, y: 5 } });
  const document = createDocument({ name: 'move', width: 32, height: 32, layers: [group, child, one, two, three] });

  it('captures every selected layer when the target is one of them', () => {
    expect(moveTargetOffsets(document, one, undefined, ['one', 'three'])).toEqual({ one: { x: 3, y: 4 }, three: { x: 5, y: 5 } });
    expect(moveHistoryLabel(document, one, moveTargetOffsets(document, one, undefined, ['one', 'three']), 'Move')).toBe('Move layers');
  });

  it('captures a layer inside a selected group once', () => {
    const offsets = moveTargetOffsets(document, one, undefined, ['group', 'child', 'one']);
    expect(Object.keys(offsets)).toEqual(['group', 'child', 'one']);
  });

  it('moves only the target when it is outside the selection or the selection is one layer', () => {
    expect(moveTargetOffsets(document, three, undefined, ['one', 'group'])).toEqual({ three: { x: 5, y: 5 } });
    expect(moveTargetOffsets(document, one, undefined, ['one'])).toEqual({ one: { x: 3, y: 4 } });
    expect(moveHistoryLabel(document, group, moveTargetOffsets(document, group, undefined, ['group']), 'Nudge')).toBe('Nudge group');
  });

});

describe('updateMovedLayerOffsets on a group', () => {
  function groupDocument(groupOptions: Partial<Parameters<typeof createGroupLayer>[0]> = {}) {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 32, height: 32, ...groupOptions });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 8, height: 8, offset: { x: 1, y: 2 }, parentId: 'group' });
    const adjust = createAdjustmentLayer({ id: 'adjust', name: 'Curves', width: 32, height: 32, effects: [], parentId: 'group' });
    return createDocument({ name: 'move', width: 32, height: 32, layers: [group, child, adjust], activeLayerId: 'group' });
  }
  const byId = (document: ReturnType<typeof groupDocument>, id: string) => document.layers.find((layer) => layer.id === id)!;

  it('moves a Pass-Through group\'s children and leaves the group at the origin, so it still blends as Pass-Through', () => {
    const document = groupDocument();
    const group = byId(document, 'group');
    const offsets = moveTargetOffsets(document, group);
    const moved = updateMovedLayerOffsets(document, offsets, 15, -10);

    expect(byId(moved, 'child').offset).toEqual({ x: 16, y: -8 });
    expect(byId(moved, 'group').offset).toEqual({ x: 0, y: 0 });
    expect(passThroughGroupEligibility(byId(moved, 'group')).eligible).toBe(true);
    expect(moveHistoryLabel(document, group, offsets, 'Move')).toBe('Move group');
    expect(moveHistoryLabel(document, group, offsets, 'Nudge')).toBe('Nudge group');
  });

  it('still carries a group with a linked mask, so the mask travels with its children', () => {
    const document = groupDocument({ hasMask: true, maskLinked: true });
    const moved = updateMovedLayerOffsets(document, moveTargetOffsets(document, byId(document, 'group')), 15, -10);

    expect(byId(moved, 'group').offset).toEqual({ x: 15, y: -10 });
    expect(byId(moved, 'child').offset).toEqual({ x: 16, y: -8 });
  });

  it('returns the same document for an empty unmasked group, so no empty History step is made', () => {
    const group = createGroupLayer({ id: 'empty', name: 'Empty', width: 32, height: 32 });
    const document = createDocument({ name: 'move', width: 32, height: 32, layers: [group] });

    expect(updateMovedLayerOffsets(document, moveTargetOffsets(document, group), 4, 4)).toBe(document);
  });
});

describe('Move and a locked group', () => {
  function lockDocument(options: { groupLocked?: boolean; childLocked?: boolean } = {}) {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 32, height: 32, locked: options.groupLocked ?? false });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 32, height: 32, parentId: 'group', locked: options.childLocked ?? false });
    const sibling = createRasterLayer({ id: 'sibling', name: 'Sibling', width: 32, height: 32, offset: { x: 0, y: 0 }, parentId: 'group' });
    const loose = createRasterLayer({ id: 'loose', name: 'Loose', width: 8, height: 8, offset: { x: 20, y: 20 } });
    return createDocument({ name: 'lock', width: 32, height: 32, layers: [group, child, sibling, loose], activeLayerId: 'child' });
  }
  const byId = (document: ReturnType<typeof lockDocument>, id: string) => document.layers.find((layer) => layer.id === id)!;

  it('auto-select skips the layers inside a locked group', () => {
    const document = lockDocument({ groupLocked: true });
    expect(movePressAt(document, { x: 5, y: 5 }, 'layer', []).target).toBeNull();
    expect(movePressAt(document, { x: 5, y: 5 }, 'group', []).target).toBeNull();
    expect(movePressAt(document, { x: 22, y: 22 }, 'layer', []).target?.id).toBe('loose');
  });

  it('carries nothing for a child of a locked group or a group holding a locked layer, so nothing moves', () => {
    const lockedGroup = lockDocument({ groupLocked: true });
    expect(moveTargetOffsets(lockedGroup, byId(lockedGroup, 'child'))).toEqual({});
    // Nor its unlinked mask on its own.
    const masked = { ...byId(lockedGroup, 'child'), hasMask: true, maskLinked: false };
    expect(moveTargetOffsets(lockedGroup, masked, 'child')).toEqual({});
    const lockedChild = lockDocument({ childLocked: true });
    const offsets = moveTargetOffsets(lockedChild, byId(lockedChild, 'group'));
    expect(offsets).toEqual({});
    expect(updateMovedLayerOffsets(lockedChild, offsets, 5, 5)).toBe(lockedChild);
    // A selection that includes such a group is refused whole, never partly moved.
    expect(moveTargetOffsets(lockedChild, byId(lockedChild, 'loose'), undefined, ['group', 'loose'])).toEqual({});
    // Nothing locked: the group's layers are carried as before.
    const free = lockDocument();
    expect(Object.keys(moveTargetOffsets(free, byId(free, 'group')))).toEqual(['group', 'child', 'sibling']);
  });
});

describe('moveTargetVisibleBounds', () => {
  it('is the union of a group’s pixel layers, not the group’s own frame', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 300, height: 300 });
    const a = createRasterLayer({ id: 'a', name: 'A', width: 40, height: 40, offset: { x: 10, y: 20 }, parentId: 'group' });
    const b = createRasterLayer({ id: 'b', name: 'B', width: 40, height: 40, offset: { x: 100, y: 100 }, parentId: 'group' });
    const document = createDocument({ name: 'move', width: 300, height: 300, layers: [group, a, b] });

    expect(moveTargetVisibleBounds(document, moveTargetOffsets(document, group))).toEqual({ x: 10, y: 20, w: 130, h: 120 });
  });

  it('uses a free-transformed layer’s quad corners, not its stale offset box', () => {
    const layer = {
      ...createRasterLayer({ id: 'q', name: 'Q', width: 40, height: 40 }),
      quad: { corners: [{ x: 202, y: 10 }, { x: 302, y: 10 }, { x: 302, y: 60 }, { x: 202, y: 60 }] as const },
    };
    const document = createDocument({ name: 'move', width: 400, height: 100, layers: [layer] });

    expect(moveTargetVisibleBounds(document, moveTargetOffsets(document, layer))).toEqual({ x: 202, y: 10, w: 100, h: 50 });
  });

  it('is null when the drag carries no pixel layer', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 30, height: 30 });
    const document = createDocument({ name: 'move', width: 30, height: 30, layers: [group] });

    expect(moveTargetVisibleBounds(document, moveTargetOffsets(document, group))).toBeNull();
  });
});

describe('normalizeWheelDeltaPx', () => {
  const page = { width: 1200, height: 700 };

  it('returns pixel-mode deltas exactly as the browser sent them', () => {
    for (const [deltaX, deltaY] of [[0, 0], [3.25, -17.5], [-0.1, 100], [1e-7, -1e7]]) {
      const out = normalizeWheelDeltaPx({ deltaX, deltaY, deltaMode: 0 }, page);
      expect(Object.is(out.deltaX, deltaX) && Object.is(out.deltaY, deltaY)).toBe(true);
    }
    expect(normalizeWheelDeltaPx({ deltaX: 4, deltaY: -9 })).toEqual({ deltaX: 4, deltaY: -9 });
  });

  it('turns a three-line notch into about the 100 px a pixel-mode notch moves', () => {
    expect(normalizeWheelDeltaPx({ deltaX: -1, deltaY: 3, deltaMode: 1 }, page)).toEqual({ deltaX: -32, deltaY: 96 });
  });

  it('turns a page notch into one page of the given size, or 800 px when the size is unknown', () => {
    expect(normalizeWheelDeltaPx({ deltaX: 1, deltaY: -1, deltaMode: 2 }, page)).toEqual({ deltaX: 1200, deltaY: -700 });
    expect(normalizeWheelDeltaPx({ deltaX: 1, deltaY: 1, deltaMode: 2 }, { width: 0, height: 0 })).toEqual({ deltaX: 800, deltaY: 800 });
    expect(normalizeWheelDeltaPx({ deltaX: 0, deltaY: 1, deltaMode: 2 })).toEqual({ deltaX: 0, deltaY: 800 });
  });
});

describe('snapAngleEndpoint', () => {
  const start = { x: 10, y: 20 };

  it('turns the end to the nearest 45° step in every octant at the same length', () => {
    const cases: Array<[number, { x: number; y: number }]> = [
      [5, { x: 1, y: 0 }], [40, { x: Math.SQRT1_2, y: Math.SQRT1_2 }], [95, { x: 0, y: 1 }], [130, { x: -Math.SQRT1_2, y: Math.SQRT1_2 }],
      [175, { x: -1, y: 0 }], [-140, { x: -Math.SQRT1_2, y: -Math.SQRT1_2 }], [-85, { x: 0, y: -1 }], [-50, { x: Math.SQRT1_2, y: -Math.SQRT1_2 }],
    ];
    for (const [degrees, direction] of cases) {
      const radians = degrees * Math.PI / 180;
      const end = { x: start.x + Math.cos(radians) * 50, y: start.y + Math.sin(radians) * 50 };
      const snapped = snapAngleEndpoint(start, end, true);
      expect(snapped.x, String(degrees)).toBeCloseTo(start.x + direction.x * 50, 9);
      expect(snapped.y, String(degrees)).toBeCloseTo(start.y + direction.y * 50, 9);
    }
  });

  it('lands axis snaps exactly on the axis', () => {
    const snapped = snapAngleEndpoint(start, { x: 60, y: 23 }, true);
    expect(snapped.y).toBe(20);
    expect(snapped.x).toBeCloseTo(10 + Math.hypot(50, 3), 9);
    expect(snapAngleEndpoint(start, { x: 12, y: -30 }, true).x).toBe(10);
  });

  it('leaves the end alone without Shift or on a zero-length drag', () => {
    const end = { x: 33, y: 47 };
    expect(snapAngleEndpoint(start, end, false)).toBe(end);
    expect(snapAngleEndpoint(start, start, true)).toBe(start);
  });
});

describe('wheelLooksLikeMouseNotch', () => {
  it('treats line/page deltas and whole notches as a mouse wheel, small pinch deltas as a pinch', () => {
    expect(wheelLooksLikeMouseNotch({ deltaY: 100, deltaMode: 0 })).toBe(true);
    expect(wheelLooksLikeMouseNotch({ deltaY: -120 })).toBe(true);
    expect(wheelLooksLikeMouseNotch({ deltaY: 3, deltaMode: 1 })).toBe(true);
    expect(wheelLooksLikeMouseNotch({ deltaY: 1, deltaMode: 2 })).toBe(true);
    expect(wheelLooksLikeMouseNotch({ deltaY: -17.33, deltaMode: 0 })).toBe(false);
    expect(wheelLooksLikeMouseNotch({ deltaY: 2.5 })).toBe(false);
  });
});

describe('text layers under a press', () => {
  const caption: TextContent = {
    content: 'Caption', x: 100, y: 100, align: 'left', bold: false, color: '#000000', fontFamily: 'Inter',
    fontSize: 20, italic: false, letterSpacing: 0, lineHeight: 1.2,
  };
  const documentWith = (text: TextContent, size = { width: 4000, height: 3000 }) => {
    const layer = { ...createRasterLayer({ id: 'caption', name: 'Caption', ...size }), text };
    return { ...createDocument({ name: 'Photo', ...size }), layers: [layer] };
  };
  const hit = (document: ReturnType<typeof documentWith>, x: number, y: number) => textLayerAtDocumentPoint(document, { x, y })?.id ?? null;

  afterEach(() => {
    vi.mocked(measureTextInkBounds).mockReset().mockReturnValue(null);
    vi.mocked(renderTextToPixels).mockClear();
  });

  it('hits the padded ink of point text without painting a photo-sized buffer', () => {
    vi.mocked(measureTextInkBounds).mockReturnValue({ left: 100, top: 100, right: 180, bottom: 120 });
    const document = documentWith(caption);

    expect(hit(document, 140, 110)).toBe('caption');
    expect(hit(document, 183, 110)).toBe('caption');
    expect(hit(document, 190, 110)).toBeNull();
    expect(hit(document, 3000, 2000)).toBeNull();
    expect(measureTextInkBounds).toHaveBeenCalledTimes(4);
    expect(renderTextToPixels).not.toHaveBeenCalled();
  });

  it('hits the whole declared box, and clipped ink past the box is not a target', () => {
    vi.mocked(measureTextInkBounds).mockReturnValue({ left: 100, top: 100, right: 180, bottom: 900 });
    const box = { ...caption, boxWidth: 300, boxHeight: 200 };

    expect(hit(documentWith({ ...box, overflow: 'clip' }), 390, 290)).toBe('caption');
    expect(hit(documentWith({ ...box, overflow: 'clip' }), 140, 600)).toBeNull();
    expect(hit(documentWith({ ...box, overflow: 'visible' }), 140, 600)).toBe('caption');
    expect(renderTextToPixels).not.toHaveBeenCalled();
  });

  it('gives blank text and text painted off the layer no target', () => {
    vi.mocked(measureTextInkBounds).mockReturnValue({ left: 0, top: 0, right: 0, bottom: 0 });
    expect(hit(documentWith({ ...caption, content: ' ' }), 1, 1)).toBeNull();
    vi.mocked(measureTextInkBounds).mockReturnValue({ left: -90, top: 10, right: -2, bottom: 30 });
    expect(hit(documentWith(caption), 1, 20)).toBeNull();
  });

  it('treats text inside a locked group as locked, at any depth', () => {
    vi.mocked(measureTextInkBounds).mockReturnValue({ left: 100, top: 100, right: 180, bottom: 120 });
    const document = documentWith(caption);
    const outer = { ...createGroupLayer({ id: 'outer', name: 'Lockup', width: 4000, height: 3000 }), locked: true };
    const inner = { ...createGroupLayer({ id: 'inner', name: 'Words', width: 4000, height: 3000 }), parentId: 'outer' };
    const child = { ...document.layers[0]!, parentId: 'inner' };
    const grouped = { ...document, layers: [child, inner, outer] };
    const point = { x: 140, y: 110 };

    expect(textLayerAtDocumentPoint(grouped, point)).toBeNull();
    expect(lockedTextLayerAtDocumentPoint(grouped, point)?.id).toBe('caption');
    const unlocked = { ...grouped, layers: [child, inner, { ...outer, locked: false }] };
    expect(textLayerAtDocumentPoint(unlocked, point)?.id).toBe('caption');
    expect(lockedTextLayerAtDocumentPoint(unlocked, point)).toBeNull();
  });

  it('leaves the empty middle of a ring of words to what is put there', () => {
    // Without a canvas the letters' widths are estimated.
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
    vi.mocked(measureTextInkBounds).mockReturnValue({ left: 0, top: 0, right: 2000, bottom: 2000 });
    const document = documentWith({ ...caption, content: 'THIS WEEKEND ONLY', fontSize: 100, x: 1000, y: 1000, bend: { style: 'path', start: 0,
      path: { subpaths: [{ closed: true, anchors: [{ x: 0, y: -600 }, { x: 600, y: 0 }, { x: 0, y: 600 }, { x: -600, y: 0 }] }] } } });
    expect(hit(document, 1000, 380)).toBe('caption');
    expect(hit(document, 1000, 1000)).toBeNull();
    vi.unstubAllGlobals();
  });

  it('reads painted pixels only when the browser has no ink metrics', () => {
    vi.mocked(renderTextToPixels).mockImplementationOnce((_text, width, height) => {
      const pixels = new Uint8Array(width * height * 4);
      pixels[(20 * width + 20) * 4 + 3] = 255;
      return pixels;
    });
    expect(hit(documentWith(caption, { width: 64, height: 64 }), 22, 22)).toBe('caption');
    expect(renderTextToPixels).toHaveBeenCalledTimes(1);
  });
});

describe('picking a painted layer', () => {
  it('takes a press on the painted box and lets one beside it reach the photo below', () => {
    const photo = createRasterLayer({ id: 'photo', name: 'photo', width: 400, height: 300 });
    const paint = createRasterLayer({ id: 'paint', name: 'paint', width: 400, height: 300, offset: { x: 10, y: 0 } });
    const document = createDocument({ name: 'd', width: 400, height: 300, layers: [photo, paint], activeLayerId: 'paint' });
    setLayerPixelBoundsReader((layer) => (layer.id === 'paint' ? { x: 50, y: 60, w: 40, h: 30 } : null));
    try {
      expect(movePressAt(document, { x: 80, y: 75 }, 'layer', []).target?.id).toBe('paint');
      expect(movePressAt(document, { x: 57, y: 57 }, 'layer', []).target?.id).toBe('paint');
      expect(movePressAt(document, { x: 300, y: 200 }, 'layer', []).target?.id).toBe('photo');
      expect(layersAtDocumentPoint(document, { x: 80, y: 75 }).map(({ id }) => id)).toEqual(['paint', 'photo']);
    } finally {
      setLayerPixelBoundsReader(null);
    }
  });
});

it('looks through clear pixels, and over nothing at all keeps the picked layer', () => {
  const photo = createRasterLayer({ id: 'photo', name: 'photo', width: 400, height: 300 });
  const cutout = createRasterLayer({ id: 'cutout', name: 'cutout', width: 400, height: 300 });
  const document = createDocument({ name: 'd', width: 400, height: 300, layers: [photo, cutout], activeLayerId: 'cutout' });
  // The cut-out covers the left half, the photo all but the bottom.
  setLayerAlphaReader((layer, { x, y }) => Number(layer.id === 'cutout' ? x < 200 : y < 250));
  try {
    expect(movePressAt(document, { x: 100, y: 100 }, 'layer', []).target?.id).toBe('cutout');
    expect(movePressAt(document, { x: 300, y: 100 }, 'layer', []).target?.id).toBe('photo');
    expect(movePressAt(document, { x: 300, y: 280 }, 'layer', []).target?.id).toBe('cutout');
  } finally {
    setLayerAlphaReader(null);
  }
});

describe('canvasThingAt', () => {
  const below = createRasterLayer({ id: 'below', name: 'Below', width: 32, height: 32 });
  const above = createRasterLayer({ id: 'above', name: 'Above', width: 32, height: 32 });
  const document = { ...createDocument({ name: 'Doc', width: 32, height: 32 }), layers: [below, above], activeLayerId: 'below' };
  const ask = { document, point: { x: 5, y: 5 }, autoSelect: 'layer', selectedLayerIds: ['below'], keepLayer: false, guidesLive: false, zoom: 1 } as const;

  it('makes the layer under the pointer current for Move, so Delete Layer deletes the one the menu names', () => {
    expect(canvasThingAt({ ...ask, tool: 'move' })).toMatchObject({ thing: { kind: 'layer', layerId: 'above' }, activate: 'above' });
  });

  it('leaves the current layer alone with a brush in hand or a mask being edited', () => {
    expect(canvasThingAt({ ...ask, tool: 'brush' })).toMatchObject({ thing: { kind: 'layer', layerId: 'below' }, activate: null });
    expect(canvasThingAt({ ...ask, tool: 'move', keepLayer: true })).toMatchObject({ thing: { layerId: 'below' }, activate: null });
  });

  it('is about the framed layer in Free Transform, also beside the photo', () => {
    expect(canvasThingAt({ ...ask, tool: 'transform' })).toMatchObject({ thing: { kind: 'layer', layerId: 'below' }, activate: null });
    expect(canvasThingAt({ ...ask, tool: 'transform', point: { x: -9, y: 5 } })).toEqual({ thing: { kind: 'layer', layerId: 'below' }, layerIds: [], activate: null });
  });
});
