import { describe, expect, it } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import {
  coveringPlacement, newLayoutPartShapeId, newPhotoFrameShapeId, photoFrameBox, photoFrameRadius, photoFramesInOrder, photoInFrame,
} from '@/lib/layer/photoFrame';
import { mostSpacing, PHOTO_LAYOUTS, photoLayoutCells, photoLayoutIn, photoLayoutLine, type PhotoLayoutId } from '@/lib/layer/photoLayouts';
import { rectPathWithRadius, roundedRectOf } from '@/lib/vector/rectCorners';
import { createBlankDocument, type Document } from '@/model/Document';
import { createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { createVectorFill, createVectorStroke, shapePathFromRect, validateVectorContent } from '@/model/VectorContent';
import { lookAtPicture, redrawn } from '@/ui/canvas/another-size-lazy/anotherSize';
import { sizeWithNews } from '@/ui/canvas/another-size-lazy/sizeWithNews';

import { planCollage } from './collageInSize';
import { documentInAnotherSize, planAnotherSize } from './sameInAnotherSize';
import { agreedInAll, linkHavingGiven, linkToGive, linkWithNews, newsFor, type SizeInHand } from './sizeNews';

function makeFrame(id: string, box: RectShape, radius = 0): Layer {
  const path = rectPathWithRadius({ x: 0, y: 0, w: box.w, h: box.h, radius }, radius);
  return {
    ...createRasterLayer({ id, name: id, width: box.w, height: box.h, offset: { x: box.x, y: box.y } }),
    vector: validateVectorContent({ shapes: [{ id: newPhotoFrameShapeId(), path, fill: createVectorFill({ color: '#ffffff' }), stroke: createVectorStroke() }] })!,
  };
}

function makePart(id: string, kind: 'background' | 'line', box: RectShape, opacity = 1): Layer {
  const path = shapePathFromRect('rect', { x: 0, y: 0, w: box.w, h: box.h });
  return {
    ...createRasterLayer({ id, name: id, width: box.w, height: box.h, offset: { x: box.x, y: box.y }, opacity }),
    vector: validateVectorContent({ shapes: [{ id: newLayoutPartShapeId(kind), path, fill: createVectorFill({ color: '#ffffff' }), stroke: createVectorStroke() }] })!,
  };
}

function makePhoto(id: string, source: { w: number; h: number }, cell: RectShape): Layer {
  const { size, offset } = coveringPlacement(source, cell);
  return { ...createRasterLayer({ id, name: id, width: size.w, height: size.h, sourceSize: source, offset }), clipToBelow: true };
}

function collageDoc(
  id: PhotoLayoutId,
  canvas: { w: number; h: number },
  spacing: { gap: number; margin: number },
  options: { background?: boolean; bgOpacity?: number; radius?: number } = {},
): Document {
  const { background = true, bgOpacity = 1, radius = 0 } = options;
  const cells = photoLayoutCells(id, canvas, spacing);
  const line = photoLayoutLine(id, cells);
  const runs = cells.map((cell, index) => [
    makeFrame(`f${index + 1}`, cell, radius),
    makePhoto(`p${index + 1}`, index % 2 === 0 ? { w: 1600, h: 1200 } : { w: 1200, h: 1600 }, cell),
  ]);
  return {
    ...createBlankDocument(canvas.w, canvas.h, 'Collage'),
    layers: [
      ...(background ? [makePart('bg', 'background', { x: 0, y: 0, w: canvas.w, h: canvas.h }, bgOpacity)] : []),
      ...runs.reverse().flat(),
      ...(line ? [makePart('line', 'line', line)] : []),
    ],
  };
}

function twoUpCollage(options: { beforeAfter?: boolean; background?: boolean; bgOpacity?: number; radius?: number } = {}): Document {
  const { beforeAfter = false, ...rest } = options;
  const id = beforeAfter ? 'before-after' : 'two';
  const spacing = beforeAfter ? { gap: 10, margin: 0 } : { gap: 20, margin: 20 };
  return collageDoc(id, { w: 1000, h: 1000 }, spacing, rest);
}

function linkPair(source: Document, target: { width: number; height: number }) {
  const plan = planCollage(source, target)!;
  const made = documentInAnotherSize(source, target, plan);
  const cornerScale = Math.min(target.width, target.height) / Math.min(source.width, source.height);
  const orig = new Map(source.layers.map((layer) => [layer.id, layer]));
  const postcard: Document = {
    ...made,
    layers: made.layers.map((layer) => {
      const before = orig.get(layer.id), map = plan.maps.get(layer.id);
      return (before && map && redrawn(before, layer, map, 8192, cornerScale)?.layer) || layer;
    }),
  };
  const prints = (layer: Layer) => ({ picture: layer.id, mask: '' });
  const sourceLink = linkToGive(source, prints, { family: 'fam', size: 'src' });
  const from: SizeInHand = { document: source, link: sourceLink, pixels: prints };
  const baseLink = { family: 'fam', size: 'post', fit: 'stretch' as const, keys: {}, layers: {} };
  const postHand: SizeInHand = { document: postcard, link: baseLink, pixels: prints };
  const agreed = Object.fromEntries(postcard.layers.map((layer, index) => [layer.id, agreedInAll(from, source.layers[index]!, postHand, layer)]));
  return {
    source: { ...source, sizeLink: sourceLink },
    sourceLink,
    receiver: { ...postHand, link: { ...baseLink, layers: agreed } } as SizeInHand,
    prints,
  };
}

describe('a photo collage in another size', () => {
  it('refits a 1:1 side-by-side collage into 3:2 with exact target cells and unstretched photos', () => {
    const source = twoUpCollage();
    const target = { width: 1500, height: 1000 };
    const plan = planCollage(source, target);
    expect(plan).not.toBeNull();
    expect(plan!.ground).toEqual(new Set(['bg']));
    expect(plan!.front.size).toBe(0);
    expect(plan!.bare).toBe(false);
    expect(plan!.needsFill).toBe(false);

    const next = documentInAnotherSize(source, target, plan!);
    const expected = photoLayoutCells('two', { w: 1500, h: 1000 }, { gap: 20, margin: 20 });
    expect(photoFrameBox(next.layers.find((l) => l.id === 'f1')!)).toEqual(expected[0]);
    expect(photoFrameBox(next.layers.find((l) => l.id === 'f2')!)).toEqual(expected[1]);
    expect(photoLayoutIn(next)?.id).toBe('two');

    for (const id of ['p1', 'p2']) {
      const map = plan!.maps.get(id)!;
      expect(map.a).toBeCloseTo(map.d, 8);
      const photo = next.layers.find((l) => l.id === id)!;
      expect(photo.size.w / photo.size.h).toBeCloseTo(photo.sourceSize.w / photo.sourceSize.h, 6);
    }
  });

  it('returns null when words sit on top or when frames are non-rectangular circles', () => {
    const base = twoUpCollage();
    const words = { ...createRasterLayer({ id: 'title', name: 'Title', width: 400, height: 80, offset: { x: 300, y: 80 } }), text: createTextContent(400, 80) };
    expect(planCollage({ ...base, layers: [...base.layers, words] }, { width: 1500, height: 1000 })).toBeNull();

    const cells = photoLayoutCells('two', { w: 1000, h: 1000 }, { gap: 20, margin: 20 });
    const circleFrame = (id: string, box: RectShape): Layer => ({
      ...createRasterLayer({ id, name: id, width: box.w, height: box.h, offset: { x: box.x, y: box.y } }),
      vector: validateVectorContent({ shapes: [{ id: newPhotoFrameShapeId(), path: shapePathFromRect('ellipse', { x: 0, y: 0, w: box.w, h: box.h }), fill: createVectorFill({ color: '#ffffff' }), stroke: createVectorStroke() }] })!,
    });
    const circles: Document = {
      ...createBlankDocument(1000, 1000, 'Circles'),
      layers: [circleFrame('f2', cells[1]!), makePhoto('p2', { w: 1200, h: 1600 }, cells[1]!), circleFrame('f1', cells[0]!), makePhoto('p1', { w: 1600, h: 1200 }, cells[0]!)],
    };
    expect(planCollage(circles, { width: 1600, height: 600 })).toBeNull();
  });

  it('maps Before / after with its divider line and keeps transparent background without fill', () => {
    const source = twoUpCollage({ beforeAfter: true, background: false });
    const target = { width: 1600, height: 600 };
    const plan = planCollage(source, target)!;
    expect(plan.ground.size).toBe(0);
    expect(plan.needsFill).toBe(false);
    const next = documentInAnotherSize(source, target, plan);
    const expectedCells = photoLayoutCells('before-after', { w: 1600, h: 600 }, { gap: 6, margin: 0 });
    expect(photoLayoutIn(next)?.id).toBe('before-after');
    expect(photoFrameBox(next.layers.find((l) => l.id === 'line')!)).toEqual(photoLayoutLine('before-after', expectedCells));
  });

  it('keeps every dense layout uncollapsed, non-overlapping, and recognizable at maximum spacing', () => {
    const oldCanvas = { w: 3576, h: 4472 };
    const wide = mostSpacing(oldCanvas);
    const targets = [{ width: 1600, height: 600 }, { width: 1800, height: 1200 }, { width: 1080, height: 1080 }, { width: 1080, height: 1920 }];
    for (const layout of PHOTO_LAYOUTS) {
      const spacing = layout.id === 'before-after' ? { gap: wide, margin: 0 } : { gap: wide, margin: wide };
      const source = collageDoc(layout.id, oldCanvas, spacing);
      if (photoLayoutIn(source)?.id !== layout.id) continue;
      for (const target of targets) {
        const plan = planCollage(source, target);
        expect(plan, `${layout.id} -> ${target.width}x${target.height}`).not.toBeNull();
        const next = documentInAnotherSize(source, target, plan!);
        const boxes = photoFramesInOrder(next).map(photoFrameBox);
        expect(boxes.every((box) => box.w >= 10 && box.h >= 10), `${layout.id} -> ${target.width}x${target.height}`).toBe(true);
        for (let i = 0; i < boxes.length; i += 1) {
          for (let j = i + 1; j < boxes.length; j += 1) {
            const a = boxes[i]!, b = boxes[j]!;
            expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${layout.id} overlap`).toBe(false);
          }
        }
        expect(photoLayoutIn(next)?.id, `${layout.id} -> ${target.width}x${target.height}`).toBe(layout.id);
      }
    }
  });

  it('redraws rounded photo frames with circular corners at the scaled radius, including pre-scaled fallback', () => {
    const source = twoUpCollage({ radius: 60 });
    const target = { width: 1800, height: 1200 };
    const plan = planCollage(source, target)!;
    const next = documentInAnotherSize(source, target, plan);
    const before = source.layers.find((l) => l.id === 'f1')!;
    const after = next.layers.find((l) => l.id === 'f1')!;
    const again = redrawn(before, after, plan.maps.get('f1')!, 8192, Math.min(target.width, target.height) / Math.min(source.width, source.height));
    expect(again).not.toBeNull();
    expect(roundedRectOf(again!.layer.vector!.shapes[0]!.path)).not.toBeNull();
    expect(photoFrameRadius(again!.layer)).toBeCloseTo(72, 4);
    expect(photoFrameBox(again!.layer)).toEqual(photoLayoutCells('two', { w: 1800, h: 1200 }, { gap: 24, margin: 24 })[0]);

    // Pre-scaled rounded frame without explicit cornerScale must not square its source-to-canvas scale factor.
    const prescaled: Layer = { ...before, size: { w: before.size.w * 2, h: before.size.h * 2 } };
    const stretched: Layer = { ...prescaled, size: { w: prescaled.size.w * 1.5, h: prescaled.size.h } };
    const fallback = redrawn(prescaled, stretched, { a: 1.5, b: 0, c: 0, d: 1, e: 0, f: 0 }, 8192);
    expect(photoFrameRadius(fallback!.layer)).toBeCloseTo(photoFrameRadius(prescaled)!, 4);
  });

  it('never marks a collage as a photo ground in lookAtPicture even with semi-transparent background', async () => {
    const source = twoUpCollage({ bgOpacity: 0.5 });
    const halfAlpha = { width: 8, height: 8, data: Uint8Array.from({ length: 8 * 8 * 4 }, (_, i) => (i % 4 === 3 ? 128 : 255)) };
    const compositor = { captureCompositeSampleAsync: async () => halfAlpha } as unknown as Compositor;
    const seen = await lookAtPicture(compositor, source, new AbortController().signal);
    expect(seen).not.toBeNull();
    expect(seen!.photoGround).toBe(false);
    expect(seen!.startFit).toBe('stretch');
  });

  it('keeps circular corners and layout recognition when updating rounded corners via Update Sizes', () => {
    const source = collageDoc('five', { w: 3576, h: 4472 }, { gap: 72, margin: 72 }, { radius: 180 });
    const target = { width: 1800, height: 1200 };
    const { source: linkedSource, sourceLink, receiver, prints } = linkPair(source, target);
    const ratio = Math.min(target.width, target.height) / Math.min(source.width, source.height);

    const withRadius = (doc: Document, radius: number): Document => ({
      ...doc,
      layers: doc.layers.map((layer) => {
        if (!layer.id.startsWith('f')) return layer;
        const box = photoFrameBox(layer);
        return { ...makeFrame(layer.id, box, radius), id: layer.id };
      }),
    });

    let currentSource = linkedSource;
    let currentReceiver = receiver;
    for (const nextRadius of [100, 0, 140]) {
      const edited = withRadius(currentSource, nextRadius);
      const giver: SizeInHand = { document: edited, link: currentSource.sizeLink!, pixels: prints };
      const news = newsFor(giver, currentReceiver);
      const { document: updated } = sizeWithNews(giver, currentReceiver, news, null, 8192);
      const frames = photoFramesInOrder(updated);
      expect(frames).toHaveLength(5);
      for (const frame of frames) {
        expect(roundedRectOf(frame.vector!.shapes[0]!.path), `radius=${nextRadius} ${frame.id}`).not.toBeNull();
        expect(photoFrameRadius(frame)).toBeCloseTo(nextRadius * ratio, 1);
      }
      expect(photoLayoutIn(updated)?.id).toBe('five');
      const nextReceiver: SizeInHand = { document: updated, link: updated.sizeLink!, pixels: prints };
      currentReceiver = { ...nextReceiver, link: linkWithNews(giver, currentReceiver, nextReceiver, news) };
      currentSource = { ...edited, sizeLink: linkHavingGiven(giver) };
      expect(sourceLink.family).toBe('fam');
    }
  });

  it('refits photos replaced via replaceFramedPhoto (new layer id) even across different layouts or with text added', () => {
    const source = collageDoc('five', { w: 3576, h: 4472 }, { gap: 72, margin: 72 });
    const target = { width: 1800, height: 1200 };
    const { source: linkedSource, sourceLink, receiver, prints } = linkPair(source, target);

    // Switch receiver Postcard to five-mosaic (moving Frame 2 to a tall narrow column {x:616, y:24, w:568, h:1152}).
    const mosaicCells = photoLayoutCells('five-mosaic', { w: 1800, h: 1200 }, { gap: 24, margin: 24 });
    const mosaicFrames = photoFramesInOrder(receiver.document);
    const remapped = new Map(mosaicFrames.map((frame, index) => [frame.id, { ...makeFrame(frame.id, mosaicCells[index]!), id: frame.id }]));
    const mosaicDoc: Document = { ...receiver.document, layers: receiver.document.layers.map((layer) => remapped.get(layer.id) ?? layer) };
    const mosaicReceiver: SizeInHand = { ...receiver, document: mosaicDoc };

    // Replace Frame 2's photo via replaceFramedPhoto (brand-new layer id -> gone + new) AND add a text layer on top of source.
    const fromFrame2 = linkedSource.layers.find((l) => l.id === 'f2')!;
    const newPhoto = makePhoto('p2-new', { w: 1200, h: 1500 }, photoFrameBox(fromFrame2));
    const title = { ...createRasterLayer({ id: 'title', name: 'Title', width: 600, height: 120, offset: { x: 200, y: 120 } }), text: createTextContent(600, 120) };
    const editedSource: Document = {
      ...linkedSource,
      layers: [...linkedSource.layers.map((l) => (l.id === 'p2' ? newPhoto : l)), title],
    };
    const giver: SizeInHand = { document: editedSource, link: sourceLink, pixels: prints };
    const news = newsFor(giver, mosaicReceiver);
    const plan = planAnotherSize(editedSource, target, 'stretch', photoFrameBox);
    const { document: updated } = sizeWithNews(giver, mosaicReceiver, news, { plan, boxOf: photoFrameBox }, 8192);

    const toFrame2 = updated.layers.find((l) => l.id === 'f2')!;
    const toBox = photoFrameBox(toFrame2);
    const placed = photoInFrame(updated.layers, toFrame2)!;
    expect(placed).not.toBeNull();
    expect(placed.sourceSize).toEqual({ w: 1200, h: 1500 });
    expect(placed.size.w / placed.size.h).toBeCloseTo(newPhoto.size.w / newPhoto.size.h, 8);
    expect(placed.size.w / placed.size.h).toBeCloseTo(1200 / 1500, 3);
    expect(placed.offset.x).toBeLessThanOrEqual(toBox.x + 1e-6);
    expect(placed.offset.y).toBeLessThanOrEqual(toBox.y + 1e-6);
    expect(placed.offset.x + placed.size.w).toBeGreaterThanOrEqual(toBox.x + toBox.w - 1e-6);
    expect(placed.offset.y + placed.size.h).toBeGreaterThanOrEqual(toBox.y + toBox.h - 1e-6);
  });

  it('refits a replaced-contents photo (same layer id) to cover its target collage frame when updating sizes', () => {
    const source = twoUpCollage();
    const target = { width: 1800, height: 1200 };
    const { source: linkedSource, sourceLink, receiver } = linkPair(source, target);
    const prints = (p1Print: string) => (layer: Layer) => ({ picture: layer.id === 'p1' ? p1Print : layer.id, mask: '' });

    const fromBox = photoFrameBox(linkedSource.layers.find((l) => l.id === 'f1')!);
    const replacedP1 = makePhoto('p1', { w: 900, h: 1200 }, fromBox);
    const editedSource = { ...linkedSource, layers: linkedSource.layers.map((l) => (l.id === 'p1' ? replacedP1 : l)) };
    const giver: SizeInHand = { document: editedSource, link: sourceLink, pixels: prints('new') };
    const news = newsFor(giver, receiver);
    const { document: updated } = sizeWithNews(giver, receiver, news, { plan: planCollage(editedSource, target)!, boxOf: photoFrameBox }, 8192);
    const toBox = photoFrameBox(updated.layers.find((l) => l.id === 'f1')!);
    const updatedP1 = photoInFrame(updated.layers, updated.layers.find((l) => l.id === 'f1')!)!;
    expect(updatedP1.sourceSize).toEqual({ w: 900, h: 1200 });
    expect(updatedP1.size.w / updatedP1.size.h).toBeCloseTo(900 / 1200, 6);
    expect(updatedP1.offset.x).toBeLessThanOrEqual(toBox.x + 1e-6);
    expect(updatedP1.offset.y).toBeLessThanOrEqual(toBox.y + 1e-6);
    expect(updatedP1.offset.x + updatedP1.size.w).toBeGreaterThanOrEqual(toBox.x + toBox.w - 1e-6);
    expect(updatedP1.offset.y + updatedP1.size.h).toBeGreaterThanOrEqual(toBox.y + toBox.h - 1e-6);
  });
});
