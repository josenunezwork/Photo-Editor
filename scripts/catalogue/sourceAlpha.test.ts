import { expect, it, vi } from 'vitest';
import { srgbToLinearChannel } from '@/lib/color/color';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { readReleasePerson } from './releasePersonCheck';
import { detectAlphaInput, flattenStraightAlphaOverColor } from './sourceAlpha';

const W = 16, H = 12, PRODUCT = [60, 90, 150] as const;
/** A product with a half-transparent top row on clear pixels that hide `hidden`. */
function cutout(hidden: readonly number[]): Uint8Array {
  const rgba = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const inside = x >= 4 && x < 12 && y >= 3 && y < 9;
    rgba.set(inside ? [...PRODUCT, y === 3 ? 128 : 255] : [...hidden, 0], (y * W + x) * 4);
  }
  return rgba;
}
// The same cutout over hidden [20, 190, 60], as a lossless WebP that kept the hidden colour.
const WEBP = 'UklGRkIAAABXRUJQVlA4TDUAAAAvD8ACEBcgEEjyZ5hlToFAioMYYoFAigObZAFB0XOmx6UfgUDSZiVXckHPI0T0fwLYFeoxAwA=';

it('shows the same picture for transparent PNG and WebP originals, whatever their clear pixels hide', async () => {
  const png = (data: Uint8Array) => encodeRgba8Png({ width: W, height: H, data });
  const visible = Buffer.from(flattenStraightAlphaOverColor(cutout([0, 0, 0]), [255, 255, 255]));
  for (const bytes of [await png(cutout([0, 0, 0])), await png(cutout([255, 255, 255])), await png(cutout([20, 190, 60])), new Uint8Array(Buffer.from(WEBP, 'base64'))]) {
    const decoded = await decodeSourceSrgbOrRaw(bytes);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect(decoded.source.alphaInput).toBe(true);
    expect(visible.equals(flattenStraightAlphaOverColor(decoded.source.rgba, [255, 255, 255]))).toBe(true);
  }
});

it('flattens what is visible, in linear light, whatever the clear pixels hide', () => {
  const flat = flattenStraightAlphaOverColor(cutout([0, 0, 0]), [255, 255, 255]);
  for (const hidden of [[255, 255, 255], [20, 190, 60]]) expect(flattenStraightAlphaOverColor(cutout(hidden), [255, 255, 255])).toEqual(flat);
  expect([...flat.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  expect([...flat.subarray((6 * W + 6) * 4, (6 * W + 6) * 4 + 4)]).toEqual([...PRODUCT, 255]);
  const edge = (3 * W + 6) * 4, a = 128 / 255;
  PRODUCT.forEach((value, c) => expect(srgbToLinearChannel(flat[edge + c]! / 255)).toBeCloseTo(a * srgbToLinearChannel(value / 255) + 1 - a, 2));
  expect(detectAlphaInput(cutout([0, 0, 0]))).toBe(true);
  expect(detectAlphaInput(flat)).toBe(false);
});

it('shows the person check a transparent photo on white, not on the colours its clear pixels hide', async () => {
  const people = new Uint8Array(W * H).fill(255), segmentPeople = vi.fn(async () => people), samSeesPerson = vi.fn(async () => false);
  const segmentObject = vi.fn(async () => ({ width: W, height: H, alpha: people }));
  await readReleasePerson({ width: W, height: H, rgba: cutout([0, 0, 0]) }, { segmentPeople, segmentObject, samSeesPerson });
  for (const model of [segmentPeople, segmentObject, samSeesPerson]) {
    const [frame] = model.mock.calls[0] as unknown as [{ rgba: Uint8Array }];
    expect([...frame.rgba.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  }
});
