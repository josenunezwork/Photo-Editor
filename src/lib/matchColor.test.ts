import { describe, expect, it } from 'vitest';

import { createColorTransfer, createMatchColorCube, labStats, type ColorImage } from './matchColor';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { sampleLut3d } from '@/lib/pixelOps/lut3d';
import type { LutAsset } from '@/model/LutAsset';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): ColorImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) data.set(fill(x, y), (y * width + x) * 4);
  }
  return { width, height, data };
}

/** `target` as the adjustment shows it. */
function matched(target: ColorImage, reference: ColorImage): ColorImage {
  const cube = createMatchColorCube(target, reference, 'Matched') as unknown as LutAsset;
  const data = new Uint8ClampedArray(target.data);
  for (let at = 0; at < data.length; at += 4) {
    const seen = sampleLut3d(cube, [data[at]!, data[at + 1]!, data[at + 2]!].map(value => srgbToLinearChannel(value / 255)) as [number, number, number]);
    seen.forEach((value, channel) => { data[at + channel] = Math.round(linearToSrgbChannel(value) * 255); });
  }
  return { ...target, data };
}

function mean({ data }: ColorImage, channel: number): number {
  let sum = 0;
  for (let at = channel; at < data.length; at += 4) sum += data[at]!;
  return sum / (data.length / 4);
}

/** The largest step of a channel between the two pictures. */
const furthest = (a: ColorImage, b: ColorImage) => a.data.reduce((most, value, at) => Math.max(most, Math.abs(value - b.data[at]!)), 0);

describe('Match Color', () => {
  it('leaves a photo matched to itself as it is', () => {
    const photo = makeImage(24, 24, (x, y) => [(x * 9 + 40) % 256, (y * 7 + 30) % 256, ((x + y) * 5 + 20) % 256, 255]);
    expect(furthest(matched(photo, photo), photo)).toBeLessThanOrEqual(4);
  });

  it('shifts a neutral scene gently toward a warm reference mood without extreme clipping', () => {
    const target = makeImage(24, 24, (x, y) => {
      const v = 90 + ((x + y) % 60);
      return [v, v, v, 255];
    });
    const warm = makeImage(24, 24, (x, y) => [170 + (x % 40), 120 + (y % 30), 70 + (x % 20), 255]);
    const seen = matched(target, warm);
    // Warm shift: red rises above blue, while staying bounded (no channel clipping).
    expect(mean(seen, 0) - mean(seen, 2)).toBeGreaterThan(8);
    expect(mean(seen, 0) - mean(seen, 2)).toBeLessThan(60);
  });

  it('harmonizes strongly tinted rooms with opposite lighting toward the reference', () => {
    const coolRoom = makeImage(24, 24, (x, y) => [104 + (x % 20), 136 + (y % 20), 188 + (x % 20), 255]);
    const warmRoom = makeImage(24, 24, (x, y) => [186 + (x % 20), 138 + (y % 20), 74 + (x % 20), 255]);
    const beforeDiff = mean(coolRoom, 0) - mean(coolRoom, 2);
    const seen = matched(coolRoom, warmRoom);
    const afterDiff = mean(seen, 0) - mean(seen, 2);
    expect(afterDiff - beforeDiff).toBeGreaterThan(50);
  });

  it('keeps colorful scenes bounded, avoids over-shifting same-direction pairs, and preserves portrait skin warmth', () => {
    const sample = (transfer: ReturnType<typeof createColorTransfer>, [r, g, b]: readonly [number, number, number]) => {
      const out = new Float32Array(3);
      transfer(r / 255, g / 255, b / 255, out, 0);
      return [0, 1, 2].map(c => Math.round(linearToSrgbChannel(out[c]!) * 255)) as [number, number, number];
    };

    // Coastal scene (70% blue sea/sky, 20% neutral gray boat, 10% skin) matched to warm sunset keeps blue sky and neutral boat.
    const coastal = makeImage(100, 10, (x) => (x < 70 ? [70, 130, 210, 255] : x < 90 ? [160, 160, 160, 255] : [205, 155, 130, 255]));
    const sunset = makeImage(10, 10, () => [215, 125, 60, 255]);
    const coastalTransfer = createColorTransfer(labStats(coastal.data, coastal.width, coastal.height), labStats(sunset.data, sunset.width, sunset.height));
    const sea = sample(coastalTransfer, [70, 130, 210]);
    const boat = sample(coastalTransfer, [160, 160, 160]);
    expect(sea[2] - sea[0]).toBeGreaterThan(60);
    expect(Math.abs(boat[0] - boat[2])).toBeLessThan(15);

    // Same-direction pair (terracotta -> vivid orange) stays within the standard mood shift rather than dyeing grays.
    const terracotta = makeImage(10, 10, () => [185, 125, 85, 255]);
    const orange = makeImage(10, 10, () => [245, 95, 25, 255]);
    const sameDir = createColorTransfer(labStats(terracotta.data, 10, 10), labStats(orange.data, 10, 10));
    const gray = sample(sameDir, [140, 140, 140]);
    expect(gray[0] - gray[2]).toBeLessThanOrEqual(25);

    // Warm-room portrait matched to a cool room keeps skin warm (G - B > 10).
    const warmPortrait = makeImage(100, 10, (x, y) => (x < 80 ? [186 + (x % 20), 138 + (y % 20), 74 + (x % 20), 255] : [205, 155, 130, 255]));
    const coolRoom = makeImage(24, 24, (x, y) => [104 + (x % 20), 136 + (y % 20), 188 + (x % 20), 255]);
    const portraitTransfer = createColorTransfer(labStats(warmPortrait.data, 100, 10), labStats(coolRoom.data, 24, 24));
    const skin = sample(portraitTransfer, [205, 155, 130]);
    expect(skin[0]).toBeGreaterThan(skin[1] + 25);
    expect(skin[1]).toBeGreaterThan(skin[2] + 10);
  });

  it('keeps a white studio ground white and skin warm even against a dark or cool reference', () => {
    // Upper half is pure white ground; lower half has warm skin pixels.
    const target = makeImage(32, 32, (x, y) => (y < 16 ? [255, 255, 255, 255] : [204 + (x % 9), 152 + (y % 7), 126 + (x % 5), 255]));
    const darkCool = makeImage(32, 32, (x, y) => [18 + (x % 20), 28 + (y % 25), 58 + (x % 35), 255]);
    const seen = matched(target, darkCool);
    // White ground pixel at (4, 4) stays white.
    expect(seen.data[(4 * 32 + 4) * 4]).toBeGreaterThanOrEqual(252);
    expect(seen.data[(4 * 32 + 4) * 4 + 1]).toBeGreaterThanOrEqual(252);
    expect(seen.data[(4 * 32 + 4) * 4 + 2]).toBeGreaterThanOrEqual(252);
    // Skin pixel at (16, 24) stays warm (R > G > B), never turning blue-grey.
    const s = (24 * 32 + 16) * 4;
    expect(seen.data[s]!).toBeGreaterThan(seen.data[s + 1]! + 25);
    expect(seen.data[s + 1]!).toBeGreaterThan(seen.data[s + 2]! + 10);
  });

  it('does not count what is see-through', () => {
    // The lower half is hidden cyan; counted, it would push the red away from itself.
    const target = makeImage(16, 16, (_, y) => (y < 8 ? [210, 40, 40, 255] : [0, 255, 255, 0]));
    const seen = matched(target, makeImage(8, 8, () => [210, 40, 40, 255]));
    expect(seen.data[0]).toBeGreaterThan(150);
    expect(seen.data[2]).toBeLessThan(110);
    const hidden = makeImage(4, 4, () => [0, 255, 255, 0]);
    expect(() => createMatchColorCube(hidden, target, 'Matched')).toThrow('visible pixels');
  });

  it('keeps dark hair and dark leaves the color the transfer gives them', () => {
    // The table is coarse in the dark: read from its corners alone, both turn red here.
    const target = makeImage(64, 64, (x, y) => {
      const step = (x * 7 + y * 3) % 17;
      if (y < 24) return [34 + step, 24 + step, 17 + step, 255];
      return y < 44 ? [26 + step, 38 + step, 20 + step, 255] : [176 + step, 110 + step, 84 + step, 255];
    });
    const reference = makeImage(64, 64, (x, y) => y < 40 ? [214 + x % 9, 216 + x % 9, 214 + x % 9, 255] : [120 + x, 100 + x, 90 + x, 255]);
    const wanted = { ...target, data: new Uint8ClampedArray(target.data) };
    const transfer = createColorTransfer(labStats(target.data, 64, 64), labStats(reference.data, 64, 64));
    const color = new Float32Array(3);
    for (let at = 0; at < wanted.data.length; at += 4) {
      transfer(wanted.data[at]! / 255, wanted.data[at + 1]! / 255, wanted.data[at + 2]! / 255, color, 0);
      color.forEach((value, channel) => { wanted.data[at + channel] = Math.round(linearToSrgbChannel(value) * 255); });
    }
    expect(furthest(matched(target, reference), wanted)).toBeLessThanOrEqual(9);
  });
});
