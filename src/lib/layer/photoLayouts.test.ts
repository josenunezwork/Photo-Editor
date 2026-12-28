import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument, replaceLayers } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { beginPlacedSet, frameForPlacedImage, notePlaced, placedSetStep } from '@/ui/canvas/hooks/placedSet';

import { coveringPlacement, photoFramesInOrder, photoInFrame } from './photoFrame';
import { LAYOUT_LEAST, LAYOUT_MOST, layoutsForCount, PHOTO_LAYOUTS, photoLayoutCells, photoLayoutIn } from './photoLayouts';

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a) =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('collage layouts', () => {
  it('offers four or more layouts for every count from two to twenty', () => {
    for (let count = LAYOUT_LEAST; count <= LAYOUT_MOST; count += 1) expect(layoutsForCount(count).length).toBeGreaterThanOrEqual(4);
  });

  it('gives each layout one frame per photo, inside the margin, none over another, on any shape', () => {
    for (const canvas of [{ w: 4000, h: 4000 }, { w: 1080, h: 1920 }, { w: 3000, h: 2000 }]) {
      for (const layout of PHOTO_LAYOUTS) {
        const cells = photoLayoutCells(layout.id, canvas, { gap: 40, margin: 60 });
        expect(cells, layout.id).toHaveLength(layout.count);
        for (const [index, cell] of cells.entries()) {
          expect(cell.x >= 60 && cell.y >= 60 && cell.x + cell.w <= canvas.w - 60 && cell.y + cell.h <= canvas.h - 60, layout.id).toBe(true);
          expect(cells.slice(index + 1).some((other) => overlaps(cell, other)), layout.id).toBe(false);
          const next = cells[index + 1];
          if (next) expect(cell.y < next.y || (cell.y === next.y && cell.x <= next.x), layout.id).toBe(true);
        }
      }
    }
  });

  it('frames portrait A4 with One over 2×2 while keeping One over four balanced on landscape canvases and recognizable', () => {
    const portraitCells = photoLayoutCells('five-grid', { w: 2440, h: 3452 }, { gap: 49, margin: 49 });
    expect(portraitCells).toHaveLength(5);
    for (const cell of portraitCells.slice(1)) {
      expect(cell.w / cell.h).toBeGreaterThan(1.1);
    }
    const landscapeCells = photoLayoutCells('five-top', { w: 3000, h: 2000 }, { gap: 40, margin: 40 });
    expect(landscapeCells).toHaveLength(5);
    for (const cell of landscapeCells.slice(1)) {
      expect(cell.w / cell.h).toBeLessThan(1.5);
    }

    for (const [layoutId, canvas] of [['five-top', { w: 3000, h: 2000 }], ['five-grid', { w: 2440, h: 3452 }]] as const) {
      const blank = createBlankDocument(canvas.w, canvas.h, 'Collage');
      useEditorStore.getState().setDocument(blank, { dirty: false, startContext: 'blank-canvas' });
      const cells = photoLayoutCells(layoutId, canvas, { gap: 40, margin: 40 });
      expect(useEditorStore.getState().applyPhotoLayout({ background: '#ffffff', cells, line: null, radius: 0 }, blank.layers[0]!.id, `rec-${layoutId}`)).toBe(true);
      expect(photoLayoutIn(useEditorStore.getState().document!)?.id).toBe(layoutId);
      useEditorStore.getState().setDocument(null);
    }
  });
});

describe('a photo placed in a frame at a chosen part', () => {
  it('still covers the whole frame at either end, and is centred without one', () => {
    const box = { x: 100, y: 50, w: 400, h: 400 }, image = { w: 3000, h: 2000 };
    const left = coveringPlacement(image, box, { x: 0, y: 0.5 }), right = coveringPlacement(image, box, { x: 1, y: 0.5 });
    expect(left.offset.x).toBe(box.x);
    expect(right.offset.x + right.size.w).toBe(box.x + box.w);
    expect(coveringPlacement(image, box).offset).toEqual(coveringPlacement(image, box, { x: 0.5, y: 0.5 }).offset);
    expect(left.offset.y).toBe(box.y);
  });
});

describe('collage creation history', () => {
  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  it('merges frames and placed photos into one Undo step, restoring frame resources on Undo and Redo', () => {
    const blank = createBlankDocument(200, 200, 'Collage');
    const blankId = blank.layers[0]!.id;
    const resident = new Set<string>([blankId]);
    useEditorStore.getState().setResourceBridge({
      createLayer: (layer: { readonly id: string }) => { resident.add(layer.id); },
      disposeLayer: (id: string) => { resident.delete(id); },
      replaceLayerPixelsChecked: () => true,
    } as unknown as LayerResourceBridge);
    useEditorStore.getState().setDocument(blank, { dirty: false, startContext: 'blank-canvas' });
    const start = useEditorStore.getState().document!;
    const cells = photoLayoutCells('five-mosaic', { w: 200, h: 200 }, { gap: 4, margin: 4 });
    const key = 'collage-test';
    expect(useEditorStore.getState().applyPhotoLayout({ background: '#ffffff', cells, line: null, radius: 0 }, blankId, key)).toBe(true);
    const frameIds = photoFramesInOrder(useEditorStore.getState().document!).map(({ id }) => id);
    expect(frameIds).toHaveLength(5);
    expect(resident.has(blankId)).toBe(false);
    for (const id of frameIds) expect(resident.has(id)).toBe(true);

    const set = beginPlacedSet(useEditorStore.getState().document!, 5, { coalesceKey: key, undoDocument: start, label: 'Create collage' });
    for (const name of ['p1', 'p2', 'p3', 'p4', 'p5']) {
      const before = useEditorStore.getState().document!;
      const photo = createRasterLayer({ name, width: 100, height: 100 });
      resident.add(photo.id);
      const target = frameForPlacedImage(before, photo.size, { intoFrame: 'next', placedSet: set })!;
      const placed = { ...photo, clipToBelow: true, parentId: target.frame.parentId, size: target.size, offset: target.offset };
      const layers = [...before.layers];
      layers.splice(layers.indexOf(target.frame) + 1, 0, placed);
      const step = placedSetStep(set);
      useEditorStore.getState().commitDocumentChange(step.label, before, replaceLayers(before, layers, placed.id), { consumesFreshCanvas: true, ...step.history });
      notePlaced(set, placed.id, target.frame);
    }

    const after = useEditorStore.getState();
    expect(after.history.undoStack).toHaveLength(1);
    expect(after.history.undoStack[0]!.label).toBe('Create collage');
    expect(photoFramesInOrder(after.document!).map((frame) => photoInFrame(after.document!.layers, frame)?.name)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);

    // One Undo removes every photo and frame, disposes frame resources, restores the blank layer and clean state.
    useEditorStore.getState().undo();
    const undone = useEditorStore.getState();
    expect(undone.document!.layers.map(({ id }) => id)).toEqual([blankId]);
    expect(undone.dirty).toBe(false);
    expect(undone.documentStartContext).toBe('blank-canvas');
    expect(resident.has(blankId)).toBe(true);
    for (const id of frameIds) expect(resident.has(id)).toBe(false);

    // One Redo brings back both the frames (with GPU resources recreated) and all five photos in order.
    useEditorStore.getState().redo();
    const redone = useEditorStore.getState();
    expect(resident.has(blankId)).toBe(false);
    for (const id of frameIds) expect(resident.has(id)).toBe(true);
    expect(photoFramesInOrder(redone.document!).map((frame) => photoInFrame(redone.document!.layers, frame)?.name)).toEqual(['p1', 'p2', 'p3', 'p4', 'p5']);
    expect(redone.documentStartContext).toBeNull();
  });
});
