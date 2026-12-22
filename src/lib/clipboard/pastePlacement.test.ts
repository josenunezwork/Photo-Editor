import { describe, expect, it } from 'vitest';

import { centredPlacement, copiedRegionOf, pastePlacement } from './pastePlacement';

const photo = { id: 'a', width: 1000, height: 800, selection: null };
const other = { id: 'b', width: 400, height: 300, selection: null };
const canvasSize = { width: 500, height: 400, dpr: 1 };
/** Shows document x 500–1000, y 400–800 at 100%. */
const zoomedIn = { zoom: 1, panX: -500, panY: -400 };
/** The whole photo is on screen. */
const fitted = { zoom: 0.4, panX: 50, panY: 40 };
const region = { x: 30, y: 40, w: 200, h: 100 };
const image = { w: 200, h: 100 };
const selected = (bounds: { x: number; y: number; w: number; h: number }) => ({ ...photo, selection: { bounds } });

describe('pastePlacement', () => {
  it('returns a copy to where it came from, even when that is off screen', () => {
    expect(pastePlacement({ document: photo, image, viewport: zoomedIn, canvasSize, copied: copiedRegionOf(photo, region) }))
      .toEqual({ size: image, offset: { x: 30, y: 40 }, scale: 1 });
  });

  it('returns a layer larger than the photo at full size with its overhang', () => {
    const large = { x: -100, y: -50, w: 1400, h: 900 };
    expect(pastePlacement({ document: photo, image: large, viewport: fitted, canvasSize, copied: copiedRegionOf(photo, large) }))
      .toEqual({ size: { w: 1400, h: 900 }, offset: { x: -100, y: -50 }, scale: 1 });
  });

  it('keeps the place while the copied selection stays, and after Deselect', () => {
    const source = selected(region);
    const copied = copiedRegionOf(source, region);
    for (const document of [source, photo]) {
      expect(pastePlacement({ document, image, viewport: zoomedIn, canvasSize, copied }).offset).toEqual({ x: 30, y: 40 });
    }
  });

  it('centres on a selection made since the copy, and on a selection for an image from elsewhere', () => {
    const document = selected({ x: 600, y: 500, w: 300, h: 200 });
    for (const copied of [copiedRegionOf(selected(region), region), null]) {
      expect(pastePlacement({ document, image, viewport: fitted, canvasSize, copied }).offset).toEqual({ x: 650, y: 550 });
    }
  });

  it('centres an image from elsewhere in the part of the photo on screen', () => {
    expect(pastePlacement({ document: photo, image, viewport: zoomedIn, canvasSize, copied: null }).offset).toEqual({ x: 650, y: 550 });
    expect(pastePlacement({ document: photo, image, viewport: fitted, canvasSize, copied: null }).offset).toEqual({ x: 400, y: 350 });
  });

  it('uses the middle of the photo when none of it is on screen or the canvas is unmeasured', () => {
    const away = { zoom: 1, panX: 5000, panY: 5000 };
    expect(pastePlacement({ document: photo, image, viewport: away, canvasSize, copied: null }).offset).toEqual({ x: 400, y: 350 });
    const unmeasured = { width: 0, height: 0, dpr: 1 };
    expect(pastePlacement({ document: photo, image, viewport: { zoom: 1, panX: 0, panY: 0 }, canvasSize: unmeasured, copied: null }).offset)
      .toEqual({ x: 400, y: 350 });
  });

  it.each([
    ['another document', { ...copiedRegionOf(photo, region), documentId: 'b' }],
    ['a photo cropped since the copy', { ...copiedRegionOf(photo, region), documentWidth: 1200 }],
    ['an image of another size', { ...copiedRegionOf(photo, region), w: 201 }],
    ['a place outside the photo', copiedRegionOf(photo, { ...region, x: 1000 })],
  ])('does not paste in place for %s', (_name, copied) => {
    expect(pastePlacement({ document: photo, image, viewport: fitted, canvasSize, copied }).offset).toEqual({ x: 400, y: 350 });
  });

  it('fits a copy from a larger document inside a smaller one', () => {
    expect(pastePlacement({
      document: other, image: { w: 1000, h: 800 }, viewport: { zoom: 1, panX: 0, panY: 0 }, canvasSize,
      copied: copiedRegionOf(photo, { x: 0, y: 0, w: 1000, h: 800 }),
    })).toEqual({ size: { w: 375, h: 300 }, offset: { x: 13, y: 0 }, scale: 0.375 });
  });

  it('keeps an image inside the photo when the view or selection is at an edge', () => {
    const corner = selected({ x: 980, y: 0, w: 20, h: 20 });
    expect(pastePlacement({ document: corner, image, viewport: fitted, canvasSize, copied: null }).offset).toEqual({ x: 800, y: 0 });
  });
});

it('centredPlacement keeps a Place in the middle of the photo', () => {
  expect(centredPlacement(photo, { w: 4000, h: 800 })).toEqual({ size: { w: 1000, h: 200 }, offset: { x: 0, y: 300 }, scale: 0.25 });
  // A logo takes its share of the photo, and a small one is never blown up to it.
  expect(centredPlacement(photo, { w: 4000, h: 800 }, undefined, 0.4)).toMatchObject({ size: { w: 400, h: 80 }, offset: { x: 300, y: 360 } });
  expect(centredPlacement(photo, { w: 100, h: 20 }, undefined, 0.4)).toMatchObject({ size: { w: 100, h: 20 }, scale: 1 });
});
