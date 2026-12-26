import { describe, expect, it } from 'vitest';

import { MATCH_COLOR_LUT_ID, PLACED_LIGHT_LUT_ID, madeByMatchColor, madeByPlacedLight } from '@/lib/effect/effectName';
import { createId, createRasterLayer } from '@/model/Layer';

import { applyDecontaminationTiles, findLocalThingAtClick, subtractLocalRegionAtClick, unionMasksU8 } from '@/ui/dialogs/add-from-photo-lazy/placedPhotoCutout';
import { buildPlacedGroundShadow, placedLayerSampleRect, planPlacedThingGeometry } from './placedPhotoGeometry';
import { createPlacedLightCube, hasUsableDestinationLight, type RgbPixels } from './placedPhotoLight';
import { matchPlacedPhotoOptics } from './placedPhotoOptics';

function solidImage(width: number, height: number, r: number, g: number, b: number): RgbPixels {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

function evalLutCenter(data: Float32Array, size: number, rIdx: number, gIdx: number, bIdx: number): [number, number, number] {
  const at = ((bIdx * size + gIdx) * size + rIdx) * 3;
  return [data[at]!, data[at + 1]!, data[at + 2]!];
}

function makePatternedImage(width: number, height: number, blurPasses: number, noiseAmp: number): RgbPixels {
  const lum = new Float32Array(width * height);
  // Crisp checkerboard of large squares so strong step edges exist everywhere.
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const check = ((x >> 4) + (y >> 4)) & 1;
      lum[y * width + x] = check ? 0.8 : 0.2;
    }
  }
  for (let pass = 0; pass < blurPasses; pass += 1) {
    const next = new Float32Array(lum.length);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let sum = 0;
        let n = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          for (let dx = -1; dx <= 1; dx += 1) {
            const sx = Math.min(width - 1, Math.max(0, x + dx));
            const sy = Math.min(height - 1, Math.max(0, y + dy));
            sum += lum[sy * width + sx]!;
            n += 1;
          }
        }
        next[y * width + x] = sum / n;
      }
    }
    lum.set(next);
  }
  const data = new Uint8Array(width * height * 4);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0xffffffff - 0.5;
  };
  for (let i = 0; i < width * height; i += 1) {
    const v = Math.min(1, Math.max(0, lum[i]! + rand() * noiseAmp));
    const byte = Math.round(v * 255);
    data[i * 4] = byte;
    data[i * 4 + 1] = byte;
    data[i * 4 + 2] = byte;
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

describe('placedPhotoLight', () => {
  it('darkens an object placed into a dark room and warms it in warm evening light', () => {
    const brightDay = solidImage(64, 64, 210, 212, 215);
    const darkRoom = solidImage(64, 64, 72, 74, 78);
    const warmEvening = solidImage(64, 64, 185, 148, 108);
    const placeRect = { x: 16, y: 20, w: 32, h: 32 };

    const inDark = createPlacedLightCube({ destination: darkRoom, placeRect, source: brightDay }, 'Match Color · Dark');
    expect(inDark.gains[0]).toBeLessThan(0.75);
    expect(inDark.gains[1]).toBeLessThan(0.75);
    expect(inDark.gains[2]).toBeLessThan(0.75);

    const inWarm = createPlacedLightCube({ destination: warmEvening, placeRect, source: brightDay }, 'Match Color · Evening');
    expect(inWarm.gains[0]).toBeGreaterThan(inWarm.gains[2] * 1.06);
  });

  it('keeps white, gray, and skin believable on a strongly colored green sofa', () => {
    const brightDay = solidImage(64, 64, 200, 200, 200);
    const greenSofa = solidImage(64, 64, 34, 145, 72);
    const placeRect = { x: 16, y: 20, w: 32, h: 32 };

    const result = createPlacedLightCube({ destination: greenSofa, placeRect, source: brightDay }, 'Match Color · Sofa');
    // Mid-gray entry (index 4 of 9) must stay nearly neutral instead of turning neon green.
    const [gr, gg, gb] = evalLutCenter(result.cube.data, result.cube.size, 4, 4, 4);
    const greenExcess = gg / Math.max(1e-4, Math.sqrt(gr * gb));
    expect(greenExcess).toBeLessThan(1.08);
  });

  it('rejects transparent backgrounds and distinguishes placed scene-light LUTs from Image > Match Color', () => {
    const transparent: RgbPixels = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    const opaque = solidImage(64, 64, 140, 140, 140);
    const rect = { x: 16, y: 16, w: 24, h: 24 };
    expect(hasUsableDestinationLight(transparent, rect)).toBe(false);
    expect(hasUsableDestinationLight(opaque, rect)).toBe(true);

    const imageMatchNode = { type: '3d-lut' as const, params: { assetId: createId(MATCH_COLOR_LUT_ID) } };
    const placedLightNode = { type: '3d-lut' as const, params: { assetId: createId(PLACED_LIGHT_LUT_ID) } };
    expect(madeByMatchColor(imageMatchNode)).toBe(true);
    expect(madeByPlacedLight(imageMatchNode)).toBe(false);
    expect(madeByMatchColor(placedLightNode)).toBe(true);
    expect(madeByPlacedLight(placedLightNode)).toBe(true);
  });

  it('samples the moved masked object box (with canvas overhang clamping) rather than the uncropped source frame', () => {
    // Split room: left half dark (40,42,48), right half bright warm (235,205,165).
    const splitRoom: RgbPixels = { width: 200, height: 100, data: new Uint8Array(200 * 100 * 4) };
    for (let y = 0; y < 100; y += 1) {
      for (let x = 0; x < 200; x += 1) {
        const p = (y * 200 + x) * 4;
        const dark = x < 100;
        splitRoom.data[p] = dark ? 40 : 235;
        splitRoom.data[p + 1] = dark ? 42 : 205;
        splitRoom.data[p + 2] = dark ? 48 : 165;
        splitRoom.data[p + 3] = 255;
      }
    }
    // Placed layer spans 200x100 full frame shifted left by -60 (overhanging canvas left edge),
    // with its masked subject occupying only x=[80..120] in source -> x=[20..60] in the dark left half!
    const layer = {
      ...createRasterLayer({ name: 'Dog', width: 200, height: 100 }),
      offset: { x: -60, y: 10 },
      size: { w: 200, h: 100 },
      sourceSize: { w: 200, h: 100 },
      hasMask: true,
      maskEnabled: true,
    };
    const sampleRect = placedLayerSampleRect(
      layer,
      { x: 40, y: 10, w: 20, h: 30 },
      { width: 100, height: 50 },
      { w: 200, h: 100 },
      { width: 200, height: 100 },
    );
    expect(sampleRect).toEqual({ x: 20, y: 30, w: 40, h: 60 });

    const brightSource = solidImage(64, 64, 190, 190, 190);
    const light = createPlacedLightCube({ destination: splitRoom, placeRect: sampleRect!, source: brightSource }, 'Match Color · Room');
    expect(light.gains[0]).toBeLessThan(0.75);
    expect(light.gains[1]).toBeLessThan(0.75);
    expect(light.gains[2]).toBeLessThan(0.75);

    // Overhang clamping on negative coordinates shrinks width instead of shifting right.
    const overhanging = { ...layer, offset: { x: -95, y: 0 } };
    const clamped = placedLayerSampleRect(
      overhanging,
      { x: 40, y: 0, w: 20, h: 50 },
      { width: 100, height: 50 },
      { w: 200, h: 100 },
      { width: 200, height: 100 },
    );
    expect(clamped).toEqual({ x: 0, y: 0, w: 25, h: 100 });
  });
});

describe('placedPhotoOptics', () => {
  it('softens a sharp cutout placed into a softer photo and never sharpens a soft cutout', () => {
    const sharp = makePatternedImage(128, 128, 0, 0);
    const soft = makePatternedImage(128, 128, 5, 0);
    const fullMask = new Uint8Array(128 * 128).fill(255);
    const rect = { x: 0, y: 0, w: 128, h: 128 };

    const sharpIntoSoft = matchPlacedPhotoOptics({
      destination: soft,
      placeRect: rect,
      source: sharp,
      sourceMask: fullMask,
      sourceMaskBounds: rect,
      layerScale: 1,
    });
    expect(sharpIntoSoft.blurDestPx).toBeGreaterThan(0.3);
    expect(sharpIntoSoft.blurSourcePx).toBeGreaterThan(0.3);

    const softIntoSharp = matchPlacedPhotoOptics({
      destination: sharp,
      placeRect: rect,
      source: soft,
      sourceMask: fullMask,
      sourceMaskBounds: rect,
      layerScale: 1,
    });
    expect(softIntoSharp.blurDestPx).toBe(0);
    expect(softIntoSharp.blurSourcePx).toBe(0);
  });

  it('adds matching grain in a grainy photo and none in a clean photo', () => {
    const clean = makePatternedImage(128, 128, 0, 0);
    const grainy = makePatternedImage(128, 128, 0, 0.16);
    const fullMask = new Uint8Array(128 * 128).fill(255);
    const rect = { x: 0, y: 0, w: 128, h: 128 };

    const intoGrainy = matchPlacedPhotoOptics({
      destination: grainy,
      placeRect: rect,
      source: clean,
      sourceMask: fullMask,
      sourceMaskBounds: rect,
      layerScale: 1,
    });
    expect(intoGrainy.grainIntensity).toBeGreaterThan(0.05);

    const intoClean = matchPlacedPhotoOptics({
      destination: clean,
      placeRect: rect,
      source: clean,
      sourceMask: fullMask,
      sourceMaskBounds: rect,
      layerScale: 1,
    });
    expect(intoClean.grainIntensity).toBe(0);
  });
});

describe('placedPhotoGeometry and cutout helpers', () => {
  it('places the visible cutout at a sensible size inside the destination and builds a grounded shadow', () => {
    const geom = planPlacedThingGeometry(
      { w: 2000, h: 1500 },
      { x: 400, y: 300, w: 800, h: 600 },
      { w: 1600, h: 1200 },
    );
    expect(geom.visibleRect.w).toBeGreaterThan(200);
    expect(geom.visibleRect.w).toBeLessThan(700);
    expect(geom.visibleRect.y + geom.visibleRect.h).toBeLessThan(1200);

    const layer = {
      ...createRasterLayer({ name: 'Dog', width: 2000, height: 1500 }),
      offset: { ...geom.offset },
      size: { ...geom.size },
      sourceSize: { w: 2000, h: 1500 },
    };
    const mask = new Uint8Array(100 * 75);
    for (let y = 15; y < 45; y += 1) {
      for (let x = 20; x < 60; x += 1) mask[y * 100 + x] = 255;
    }
    const shadow = buildPlacedGroundShadow(layer, { width: 100, height: 75, data: mask }, { w: 1600, h: 1200 }, 0.5);
    expect(shadow).not.toBeNull();
    expect(shadow!.content.shapes.length).toBe(2);
    expect(shadow!.blur).toBeGreaterThan(0);
  });

  it('unions and Option-subtracts mask regions and preserves pixels outside decontamination tiles', () => {
    const a = new Uint8Array(40 * 40);
    const b = new Uint8Array(40 * 40);
    for (let y = 5; y < 25; y += 1) for (let x = 5; x < 20; x += 1) a[y * 40 + x] = 255;
    for (let y = 5; y < 25; y += 1) for (let x = 20; x < 35; x += 1) b[y * 40 + x] = 255;
    const merged = unionMasksU8(a, b);
    expect(merged[15 * 40 + 10]).toBe(255);
    expect(merged[15 * 40 + 28]).toBe(255);

    // Distinct colored halves so Option-clicking the right half removes it cleanly.
    const photo = solidImage(40, 40, 40, 40, 40);
    for (let y = 5; y < 25; y += 1) {
      for (let x = 20; x < 35; x += 1) {
        const p = (y * 40 + x) * 4;
        photo.data[p] = 220;
        photo.data[p + 1] = 220;
        photo.data[p + 2] = 220;
      }
    }
    const afterSub = subtractLocalRegionAtClick(photo, merged, 28 / 40, 15 / 40);
    expect(afterSub[15 * 40 + 10]).toBe(255);
    expect(afterSub[15 * 40 + 28]).toBe(0);

    const decontaminated = applyDecontaminationTiles(photo.data, 40, 40, []);
    expect(decontaminated[0]).toBe(40);
    expect(decontaminated[(15 * 40 + 28) * 4]).toBe(220);

    // Clicking beside with an existing mask prefers a focused local additive patch over re-selecting existing pixels.
    const adding = findLocalThingAtClick(photo, 28 / 40, 15 / 40, a);
    expect(adding).not.toBeNull();
    expect(adding![15 * 40 + 28]).toBeGreaterThanOrEqual(128);
  });
});
