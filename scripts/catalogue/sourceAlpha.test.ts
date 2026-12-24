import { expect, it, vi } from 'vitest';
import { srgbToLinearChannel } from '@/lib/color/color';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { readReleasePerson } from './releasePersonCheck';
import { cutoutDoubt, flattenStraightAlphaOverColor, hasTransparency, hasUnsureOutline, isCutoutPhoto, preparePixels } from './sourceAlpha';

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
  expect(hasTransparency(cutout([0, 0, 0]))).toBe(true);
  expect(hasTransparency(flat)).toBe(false);
});

it('takes alpha as the outline only when a real share of the frame is clear, and otherwise shows the photo on white', () => {
  const photo = (alphaAt: (i: number) => number, side = 40) => {
    const rgba = new Uint8Array(side * side * 4);
    for (let i = 0; i < side * side; i++) rgba.set([200, 40, 90, alphaAt(i)], i * 4);
    return rgba;
  };
  const cut = cutout([0, 0, 0]), opaque = photo(() => 255);
  expect(isCutoutPhoto(cut)).toBe(true);
  for (const photo of [{ width: W, height: H, data: cut }, { width: 40, height: 40, data: opaque }]) expect(preparePixels(photo)).toBe(photo);
  // One faint pixel, one clear pixel, noise, a half-clear edge line, 15 clear pixels (under 1%), and a frame with nothing visible.
  for (const alphaAt of [(i: number) => i ? 255 : 254, (i: number) => i ? 255 : 0, (i: number) => 252 + i % 4,
    (i: number) => i < 40 ? 128 : 255, (i: number) => i < 15 ? 0 : 255, () => 0]) {
    const rgba = photo(alphaAt), { data: shown, unsureOutline } = preparePixels({ width: 40, height: 40, data: rgba });
    expect(unsureOutline).toBeUndefined();
    expect(isCutoutPhoto(rgba)).toBe(false);
    expect(hasTransparency(shown)).toBe(false);
    if (alphaAt(0) === 0) expect([...shown.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  }
  expect(isCutoutPhoto(photo(i => i < 16 ? 0 : 255))).toBe(true);
});

it('is unsure of a photo whose few clear pixels turn round the corners, and not of a clear line or one clear corner', () => {
  const S = 400, unsure = (clearAt: (x: number, y: number) => boolean) => {
    const data = new Uint8Array(S * S * 4).fill(255);
    for (let i = 0; i < S * S; i++) if (clearAt(i % S, Math.floor(i / S))) data[i * 4 + 3] = 0;
    return hasUnsureOutline(data, S, S);
  };
  const L = S - 1, corner = (x: number, y: number) => Math.min(x, L - x) + Math.min(y, L - y) < 5;
  expect(unsure(corner)).toBe(true);
  expect(unsure((x, y) => corner(x, y) && y < 200)).toBe(true);
  expect(unsure((x, y) => x === 0 || y === 0 || x === L || y === L)).toBe(true);
  expect(unsure((_x, y) => y === 0)).toBe(false);
  expect(unsure((x, y) => corner(x, y) && x < 200 && y < 200)).toBe(false);
  expect(unsure(() => false)).toBe(false);
  // A real share is clear: that is `cutoutDoubt`'s question, not this one.
  expect(unsure((_x, y) => y < 40)).toBe(false);
});

it('doubts a photo whose own backdrop runs along the frame beside clear bars, a strip or an erased patch, and not a cutout', () => {
  const S = 400, doubt = (visible: (x: number, y: number) => boolean) => {
    const data = new Uint8Array(S * S * 4);
    for (let i = 0; i < S * S; i++) data.set([200, 40, 90, visible(i % S, Math.floor(i / S)) ? 255 : 0], i * 4);
    const photo = { width: S, height: S, data };
    expect(isCutoutPhoto(data)).toBe(true);
    return [cutoutDoubt(photo), cutoutDoubt({ ...photo, bitmapOnly: true })];
  };
  for (const visible of [(_x: number, y: number) => y >= 24 && y < 376, (_x: number, y: number) => y >= 40,
    (x: number, y: number) => x < 330 || y < 340 || x > 390 || y > 390]) {
    for (const reason of doubt(visible)) expect(reason).toMatch(/^mask touches/);
  }
  const box = (x0: number, y0: number, x1: number, y1: number) => (x: number, y: number) => x >= x0 && x < x1 && y >= y0 && y < y1;
  expect(doubt(box(80, 60, 320, 340))).toEqual([null, null]);
  // Trimmed to its own outline: it touches all four sides, and the frame's corners are clear.
  expect(doubt((x, y) => Math.hypot(x - 199.5, y - 199.5) <= 200)).toEqual([null, null]);
  // A tall product padded to a square, and a pair: a plain PNG of either is a cutout; a bitmap-only one was always held.
  expect(doubt(box(150, 0, 250, S))).toEqual([null, 'cropped-at-source-frame']);
  expect(doubt((x, y) => box(40, 60, 180, 340)(x, y) || box(220, 60, 360, 340)(x, y))).toEqual([null, 'more-than-one-product']);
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

it('draws nearly solid alpha as solid, so a dark product shows no grid of the backdrop', () => {
  const size = 40, data = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set(i < 80 ? [255, 255, 255, 0] : [8, 9, 10, 251 + (i % 5)], i * 4);
  expect(isCutoutPhoto(data)).toBe(true);
  const noisy = data.slice();
  for (let i = 0; i < 80; i++) noisy[i * 4 + 3] = 252;
  for (const shown of [flattenStraightAlphaOverColor(data, [255, 255, 255]), preparePixels({ width: size, height: size, data: noisy }).data]) {
    for (let i = 80; i < size * size; i++) expect([...shown.subarray(i * 4, i * 4 + 4)]).toEqual([8, 9, 10, 255]);
  }
});

it('takes a person speck on a shop\'s own cutout for print, and still asks about one in a photo with its room', async () => {
  const size = 100, speck = new Uint8Array(size * size).fill(255, 0, 50), hand = new Uint8Array(size * size).fill(255, 0, 300);
  const frame = (clear: number) => {
    const rgba = new Uint8Array(size * size * 4).fill(255);
    for (let i = 0; i < clear; i++) rgba[i * 4 + 3] = 0;
    return { width: size, height: size, rgba };
  };
  const read = (clear: number, people: Uint8Array) => readReleasePerson(frame(clear), { segmentPeople: async () => people, samSeesPerson: async () => true,
    segmentObject: async () => ({ width: size, height: size, alpha: people }) });
  expect((await read(2000, speck)).verdict).toBe('set-aside');
  for (const [clear, people] of [[2000, hand], [0, speck], [5, speck]] as const) expect((await read(clear, people)).verdict).toBe('person');
});
