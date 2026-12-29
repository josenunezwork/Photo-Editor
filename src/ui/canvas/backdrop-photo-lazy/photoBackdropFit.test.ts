import { describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { PLACED_LIGHT_LUT_ID } from '@/lib/effect/effectName';
import { isPhotoBackdropRequest } from '@/lib/command/recentToolWords';
import { createDocument } from '@/model/Document';
import { createId, createRasterLayer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { backdropUnder, findCutOutPhoto } from '@/ui/canvas/photoMask';
import { partOf, type Picture } from '@/ui/dialogs/add-from-photo-lazy/fitToPlace';
import type { OtherPhoto } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto';

import {
  buildSpreadEdgeTilesAsync,
  clampBackdropPan,
  computeBackdropFitFromOtherPhoto,
  coverPlacement,
  DEFAULT_PHOTO_BACKDROP_OPTIONS,
  planPhotoBackdropDocument,
  spreadEdgeColors,
} from './photoBackdropFit';

function otherPhotoFromPicture(bgPhoto: Picture): OtherPhoto {
  const readPart: OtherPhoto['readPart'] = async (box, outW, outH) =>
    partOf(bgPhoto, box, Math.min(1, outW / Math.max(1, box.w), outH / Math.max(1, box.h)));
  return {
    fullWidth: bgPhoto.width,
    fullHeight: bgPhoto.height,
    look: bgPhoto,
    readPart,
  } as unknown as OtherPhoto;
}

function solidPicture(width: number, height: number, r: number, g: number, b: number, a = 255): Picture {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a;
  }
  return { width, height, data };
}

describe('photo backdrop geometry, fit, edge spread and layer plan', () => {
  it('fills the frame by cover scaling and clamps pan so the photo always covers the frame', () => {
    const cover = coverPlacement({ x: 0, y: 0, w: 1200, h: 800 }, { w: 1000, h: 1000 });
    expect(cover).toEqual({ x: 0, y: -200, w: 1200, h: 1200, scale: 1.2, maxPanX: 0, maxPanY: 200 });

    // Horizontal pan at 100% zoom clamps to 0 when width already equals frame width; vertical pan clamps to +/-200.
    const clampedAt100 = coverPlacement({ x: 0, y: 0, w: 1200, h: 800 }, { w: 1000, h: 1000 }, 999, -999, 1);
    expect(clampedAt100.x).toBe(0);
    expect(clampedAt100.y).toBe(-400);
    expect(clampedAt100.x + clampedAt100.w).toBeGreaterThanOrEqual(1200);
    expect(clampedAt100.y + clampedAt100.h).toBeGreaterThanOrEqual(800);

    // Zoomed 1.5x unlocks horizontal and vertical pan while still covering the frame.
    const moved = coverPlacement({ x: 0, y: 0, w: 1200, h: 800 }, { w: 1000, h: 1000 }, 50, -30, 1.5);
    expect(moved.w).toBe(1800);
    expect(moved.h).toBe(1800);
    expect(moved.x).toBe(-250);
    expect(moved.y).toBe(-530);
    expect(clampBackdropPan({ x: 0, y: 0, w: 1200, h: 800 }, { w: 1000, h: 1000 }, 500, -900, 1.5)).toEqual({
      panX: 300,
      panY: -500,
      maxPanX: 300,
      maxPanY: 500,
    });
  });

  it('produces a standing shadow without double-transforming offset/scaled/rotated layers and omits shadow at the lower edge', async () => {
    const canvas = { w: 400, h: 300 };
    const other = otherPhotoFromPicture(solidPicture(400, 300, 210, 190, 160));
    const signal = new AbortController().signal;

    // Subject standing at y=80..250 in document coordinates (above bottom edge -> casts shadow)
    const standing = solidPicture(200, 150, 220, 220, 220, 0);
    for (let y = 40; y < 125; y += 1) {
      for (let x = 70; x < 130; x += 1) {
        const o = (y * 200 + x) * 4;
        standing.data[o] = 60; standing.data[o + 1] = 80; standing.data[o + 2] = 120; standing.data[o + 3] = 255;
      }
    }
    const baseLayer = createRasterLayer({ name: 'Subject', width: 400, height: 300 });
    const grounded = await computeBackdropFitFromOtherPhoto({
      bgName: 'Table',
      bgRect: { x: 0, y: 0, w: 400, h: 300 },
      canvas,
      layer: baseLayer,
      thingBox: { x: 140, y: 80, w: 120, h: 170 },
      thingNear: solidPicture(128, 128, 60, 80, 120, 255),
      thingWhole: standing,
    }, other, signal);
    expect(grounded.shadow).not.toBeNull();
    expect(grounded.lightCube.size).toBe(2);

    // An offset, scaled, rotated subject layer whose `thingWhole` is already in document space gets the exact same shadow box.
    const transformedLayer = {
      ...baseLayer,
      offset: { x: 180, y: 120 },
      size: { w: 800, h: 600 },
      rotation: 0.4,
    };
    const transformed = await computeBackdropFitFromOtherPhoto({
      bgName: 'Table',
      bgRect: { x: 0, y: 0, w: 400, h: 300 },
      canvas,
      layer: transformedLayer,
      thingBox: { x: 140, y: 80, w: 120, h: 170 },
      thingNear: solidPicture(128, 128, 60, 80, 120, 255),
      thingWhole: standing,
    }, other, signal);
    expect(transformed.shadow?.at).toEqual(grounded.shadow?.at);

    // Subject cut off at the frame's lower edge (y=60..298 -> no shadow)
    const cutOff = solidPicture(200, 150, 220, 220, 220, 0);
    for (let y = 30; y < 150; y += 1) {
      for (let x = 70; x < 130; x += 1) {
        const o = (y * 200 + x) * 4;
        cutOff.data[o] = 60; cutOff.data[o + 1] = 80; cutOff.data[o + 2] = 120; cutOff.data[o + 3] = 255;
      }
    }
    const noShadow = await computeBackdropFitFromOtherPhoto({
      bgName: 'Lake',
      bgRect: { x: 0, y: 0, w: 400, h: 300 },
      canvas,
      layer: baseLayer,
      thingBox: { x: 140, y: 60, w: 120, h: 238 },
      thingNear: solidPicture(128, 128, 60, 80, 120, 255),
      thingWhole: cutOff,
    }, other, signal);
    expect(noShadow.shadow).toBeNull();
  });

  it('spreads foreground colors outward so softness blur pulls no old background rim', async () => {
    const w = 16, h = 16;
    const rgba = solidPicture(w, h, 250, 250, 250).data; // bright white old background
    const mask = new Uint8Array(w * h);
    for (let y = 5; y <= 10; y += 1) {
      for (let x = 5; x <= 10; x += 1) {
        const o = (y * w + x) * 4;
        rgba[o] = 20; rgba[o + 1] = 40; rgba[o + 2] = 90;
        mask[y * w + x] = 255;
      }
    }
    expect(rgba[(4 * w + 7) * 4]).toBe(250);

    const tiles = await buildSpreadEdgeTilesAsync(rgba.slice(), mask, w, h, [], 3, new AbortController().signal);
    expect(tiles.length).toBeGreaterThan(0);

    spreadEdgeColors(rgba, mask, w, h, 3);
    expect(rgba[(4 * w + 7) * 4]).toBe(20);
    expect(rgba[(3 * w + 7) * 4]).toBe(20);
    expect(rgba[(2 * w + 7) * 4]).toBe(20);
    expect(rgba[(0 * w + 0) * 4]).toBe(250);
  });

  it('plans layers in order [background, shadow, masked subject] and replaces prior photo backdrop and shadow cleanly', async () => {
    const subject = createRasterLayer({ name: 'Photo', width: 400, height: 300 });
    const source = createDocument({ name: 'Photo', width: 400, height: 300, layers: [subject], activeLayerId: subject.id });
    const bgLayer = createRasterLayer({ name: 'Table', width: 400, height: 300 });
    const shadowLayer = createRasterLayer({ name: 'Contact Shadow 1', width: 80, height: 30 });
    const light = await createLutAsset(createId(PLACED_LIGHT_LUT_ID), {
      title: 'Match Table', size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1],
      data: Float32Array.from({ length: 24 }, (_, at) => (Math.floor(at / 3) >> (at % 3)) & 1),
    });
    const fit = { light, blur: 1.2, grain: { strength: 0.04, size: 1.5, colored: false } };
    const target = { layer: subject, document: source, copiesBelow: [] };

    const allOn = planPhotoBackdropDocument(source, target, bgLayer, shadowLayer, fit, DEFAULT_PHOTO_BACKDROP_OPTIONS);
    expect(allOn.after.layers.map((l) => l.name)).toEqual(['Table', 'Contact Shadow 1', 'Photo']);
    expect(allOn.subjectLayer.hasMask).toBe(true);
    expect(allOn.subjectLayer.effects.map((e) => e.type)).toEqual(['gaussian-blur', '3d-lut', 'film-grain']);
    expect(allOn.subjectLayer.maskProperties?.feather).toBe(1.2);
    expect(allOn.after.lutAssets[light.id]).toBeDefined();

    // Second Replace Background while activeLayerId is the unmasked photo backdrop (`Table`):
    // `findCutOutPhoto` finds `Photo`, `backdropUnder` finds `Table` + `Contact Shadow 1`,
    // and planning a replacement photo removes both prior `Table` and `Contact Shadow 1`.
    const texturedBg = {
      width: 64,
      height: 64,
      data: Uint8Array.from({ length: 64 * 64 * 4 }, (_, i) => (i % 4 === 3 ? 255 : (i * 13) % 256)),
    };
    const fakeRenderer = { readLayerSampleSrgb: () => ({ pixels: texturedBg }) } as unknown as Compositor;
    const found = findCutOutPhoto(allOn.after, fakeRenderer, vi.fn());
    expect(found?.layer.id).toBe(subject.id);
    const prior = backdropUnder(allOn.after, found!.layer, fakeRenderer);
    expect(prior?.layer.id).toBe(bgLayer.id);
    expect(prior?.shadow?.id).toBe(shadowLayer.id);

    const bg2 = createRasterLayer({ name: 'Lake', width: 400, height: 300 });
    const shadow2 = createRasterLayer({ name: 'Contact Shadow 2', width: 80, height: 30 });
    const second = planPhotoBackdropDocument(
      allOn.after,
      { ...found!, ground: prior!.layer },
      bg2,
      shadow2,
      fit,
      DEFAULT_PHOTO_BACKDROP_OPTIONS,
    );
    expect(second.replacedShadow?.id).toBe(shadowLayer.id);
    expect(second.after.layers.map((l) => l.name)).toEqual(['Lake', 'Contact Shadow 2', 'Photo']);

    const noShadowNoGrain = planPhotoBackdropDocument(source, target, bgLayer, shadowLayer, fit, {
      ...DEFAULT_PHOTO_BACKDROP_OPTIONS, shadow: false, grain: false, softness: false,
    });
    expect(noShadowNoGrain.after.layers.map((l) => l.name)).toEqual(['Table', 'Photo']);
    expect(noShadowNoGrain.subjectLayer.effects.map((e) => e.type)).toEqual(['3d-lut']);
    expect(noShadowNoGrain.subjectLayer.maskProperties?.feather).toBeUndefined();

    const noneOn = planPhotoBackdropDocument(source, target, bgLayer, shadowLayer, fit, {
      ...DEFAULT_PHOTO_BACKDROP_OPTIONS, light: false, softness: false, grain: false, shadow: false,
    });
    expect(noneOn.subjectLayer.effects).toEqual([]);
    expect(noneOn.after.lutAssets).toEqual({});
  });

  it('recognizes own-photo background requests while rejecting compound wishes and invented scenes', () => {
    const ownPhotoWishes = [
      'use another photo as the background',
      'put me in front of this picture',
      'swap the background with my beach photo',
      'replace the background with another image I have',
      'put my wooden table photo behind this backpack',
      'change the backdrop to one of my other photos',
      'use my lake picture for the background',
      'set this other photo behind the subject',
      'stick my garden photo behind her',
      'trade the background for my sunset picture',
      'switch the backdrop to another photo from my computer',
      'place the dog in front of my mountain photo',
      'put that open photo behind this',
      'use a different picture of mine as the backdrop',
      'drop my studio photo behind the product',
    ];
    for (const sentence of ownPhotoWishes) {
      expect(isPhotoBackdropRequest(sentence), sentence).toBe(true);
    }

    const rejected = [
      'put us on the moon',
      'make the background a beach',
      'put the mug in a kitchen scene',
      'put it in space',
      'switch the background to a city street',
      'add person from another photo',
      'put object from another picture',
      'use another photo as the background and brighten her face',
      'put a framed picture behind the bed',
      'put a beach photo behind us',
    ];
    for (const sentence of rejected) {
      expect(isPhotoBackdropRequest(sentence), sentence).toBe(false);
    }
  });
});
